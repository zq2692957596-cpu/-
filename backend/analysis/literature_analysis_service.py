"""单篇全文精读：把 PDF 解析结果交给 DeepSeek，并只保留可回查的原文证据。"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from .deepseek_service import call_deepseek

VERSION = "fulltext-read-v1"
FIELDS = ("overview", "objective", "materials", "methods", "results",
          "limitations", "future_work", "conclusion")
MAX_PROMPT_CHARS = 36000

SYSTEM_PROMPT = """你是纺织材料文献精读助手。只使用用户给出的 PDF 全文，不联网、不补充外部知识。
输出合法 JSON，不要 Markdown 代码围栏。字段：overview、objective、materials、methods、results、
limitations、future_work、conclusion、evidence。每个字段填写原文明确写出的内容；未提及写“未提及”。
evidence 是数组，每项包含 field、quote、page；quote 必须逐字来自对应页原文，page 为整数页码。
不得编造数据、结论或证据。"""


class LiteratureAnalysisError(RuntimeError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def _normalize(text: str) -> str:
    return re.sub(r"\s+", "", str(text or ""))


def _parse_json(content: str) -> Dict[str, Any]:
    text = (content or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE)
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise LiteratureAnalysisError("模型未返回合法 JSON，精读结果未保存") from exc
    if not isinstance(data, dict):
        raise LiteratureAnalysisError("模型返回的精读结果不是对象")
    return data


def build_prompt(parsed: Dict[str, Any], focus: str = "") -> str:
    pages: List[Dict[str, Any]] = list(parsed.get("pages") or [])
    if not pages:
        raise LiteratureAnalysisError("PDF 没有可分析的页面文本")
    blocks: List[str] = []
    for page in pages:
        number = int(page.get("page_number") or 0)
        text = str(page.get("raw_text") or page.get("markdown_text") or "").strip()
        if not text:
            continue
        blocks.append(f"[第{number}页]\n{text}")
    if not blocks:
        raise LiteratureAnalysisError("PDF 没有可提取文字，无法进行 AI 精读")
    prompt = "\n\n".join(blocks)
    if len(prompt) > MAX_PROMPT_CHARS:
        prompt = prompt[:MAX_PROMPT_CHARS] + "\n\n[正文已截断，证据页码仍以标记为准]"
    if focus.strip():
        prompt += f"\n\n本次关注问题：{focus.strip()[:300]}"
    return prompt


def validate_evidence(items: Any, pages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not isinstance(items, list):
        return []
    by_page = {
        int(page.get("page_number") or 0):
            _normalize(page.get("raw_text")) + _normalize(page.get("markdown_text"))
        for page in pages
    }
    accepted: List[Dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        page = int(item.get("page") or 0)
        quote = str(item.get("quote") or "").strip()
        if page not in by_page or not quote or _normalize(quote) not in by_page[page]:
            continue
        accepted.append({
            "field": str(item.get("field") or "other"),
            "quote": quote,
            "page": page,
        })
    return accepted


def analyze_literature(parsed: Dict[str, Any], *, authorized: bool = False,
                       model: Optional[str] = None, focus: str = "",
                       task_budget_cny: float = 1.0,
                       progress_callback: Any = None) -> Dict[str, Any]:
    if authorized is not True:
        raise PermissionError("未获得论文内容发送授权")
    if not 0 < float(task_budget_cny) <= 50:
        raise ValueError("精读任务预算必须大于 0 且不超过 50 元")
    prompt = build_prompt(parsed, focus)
    if progress_callback:
        progress_callback("已整理全文，准备请求 DeepSeek")
    result = call_deepseek(
        SYSTEM_PROMPT,
        prompt,
        task_type="literature_fulltext",
        model=model,
        max_tokens=4096,
        json_mode=True,
        authorized=True,
    )
    data = _parse_json(result["content"])
    pages = list(parsed.get("pages") or [])
    fields = {key: str(data.get(key) or "未提及").strip() for key in FIELDS}
    report = {
        "version": VERSION,
        "file_id": str(parsed.get("file_id") or ""),
        "file_name": str(parsed.get("file_name") or ""),
        "page_count": int(parsed.get("page_count") or len(pages)),
        "focus": focus.strip(),
        "fields": fields,
        "evidence": validate_evidence(data.get("evidence"), pages),
        "model": result["model"],
        "usage": result["usage"],
        "usage_record_id": result["record_id"],
        "generated_at": _now(),
    }
    if progress_callback:
        progress_callback("精读完成，证据已逐条比对原文")
    return report
