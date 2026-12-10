"""大模型接入：OpenAI 兼容接口（默认通义千问 Qwen Plus）。

密钥只从后端环境变量或 .env 读取，不经过前端；任何失败都抛出明确异常，
由接口层转换成可读错误，绝不返回伪造结果。
"""
from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

DEFAULT_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DEFAULT_MODEL = "qwen-plus"

REVIEW_SYSTEM = (
    "你是纺织与材料方向的科研写作助手。只使用用户给出的材料写作，"
    "材料未覆盖的内容必须写成“材料不足，待补充文献”。"
    "禁止编造文献、作者、年份、期刊、DOI、实验数据或结论。"
    "每个论断后面用 [n] 标注来源文献编号，编号只能取自给定材料。"
    "不得输出置信度百分比，也不得声称已核验；核验由人工完成。"
    "只输出 Markdown 正文，不要输出 JSON 或解释性开场白。"
)

INTERPRET_SYSTEM = (
    "你是严谨的文献解读助手。只依据给定摘要作答，摘要没有提到的信息一律写“摘要未提及”。"
    "禁止推测、补全或改写数据。输出 JSON 对象，字段为 question、methods、findings、"
    "limitations、quotable；quotable 必须是摘要中逐字出现的句子，没有则填空字符串。"
)


class AIConfigError(RuntimeError):
    """未配置模型接口。"""


class AICallError(RuntimeError):
    """模型接口调用失败。"""


@dataclass
class AIConfig:
    base_url: str
    model: str
    api_key: str
    timeout: int
    max_tokens: int
    temperature: float

    @property
    def configured(self) -> bool:
        return bool(self.api_key.strip())

    @property
    def endpoint_host(self) -> str:
        match = re.match(r"^https?://([^/]+)", self.base_url)
        return match.group(1) if match else self.base_url


@dataclass
class ChatResult:
    content: str
    model: str
    prompt_tokens: int
    completion_tokens: int


_ENV_CACHE: Optional[Dict[str, str]] = None


def _read_dotenv(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key:
            values[key] = value
    return values


def _env(name: str, fallback: str = "") -> str:
    """环境变量优先，其次读取仓库根目录或当前目录的 .env。"""
    global _ENV_CACHE
    if name in os.environ and os.environ[name] != "":
        return os.environ[name]
    if _ENV_CACHE is None:
        merged: Dict[str, str] = {}
        for candidate in (Path.cwd() / ".env", Path(__file__).resolve().parent.parent / ".env"):
            if candidate.is_file():
                merged.update(_read_dotenv(candidate))
        _ENV_CACHE = merged
    return _ENV_CACHE.get(name, fallback)


def reload_config() -> None:
    """清除 .env 缓存，配置修改后无需重启进程即可生效。"""
    global _ENV_CACHE
    _ENV_CACHE = None


def load_config() -> AIConfig:
    return AIConfig(
        base_url=_env("LLM_BASE_URL", DEFAULT_BASE_URL).rstrip("/"),
        model=_env("LLM_MODEL", DEFAULT_MODEL),
        api_key=_env("LLM_API_KEY", ""),
        timeout=int(_env("LLM_TIMEOUT", "120") or 120),
        max_tokens=int(_env("LLM_MAX_TOKENS", "4096") or 4096),
        temperature=float(_env("LLM_TEMPERATURE", "0.2") or 0.2),
    )


def status() -> Dict[str, Any]:
    config = load_config()
    return {
        "configured": config.configured,
        "model": config.model,
        "endpoint": config.endpoint_host,
        "note": "密钥仅保存在后端 .env" if config.configured else "未配置 LLM_API_KEY，AI 生成不可用",
    }


def _post(config: AIConfig, messages: List[Dict[str, str]], json_mode: bool) -> ChatResult:
    body: Dict[str, Any] = {
        "model": config.model,
        "messages": messages,
        "temperature": config.temperature,
        "max_tokens": config.max_tokens,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    headers = {
        "Authorization": f"Bearer {config.api_key}",
        "Content-Type": "application/json",
    }
    url = f"{config.base_url}/chat/completions"

    last_error: Optional[Exception] = None
    for attempt in range(3):
        try:
            response = requests.post(url, json=body, headers=headers, timeout=config.timeout)
        except requests.RequestException as exc:
            last_error = exc
            if attempt < 2:
                time.sleep(2 ** attempt)
                continue
            break
        if response.status_code in {429, 500, 502, 503, 504} and attempt < 2:
            last_error = AICallError(f"接口返回 {response.status_code}")
            time.sleep(2 ** attempt)
            continue
        if response.status_code >= 400:
            raise AICallError(f"接口返回 {response.status_code}：{response.text[:200]}")
        try:
            payload = response.json()
            content = payload["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise AICallError(f"接口响应格式不符：{exc}") from exc
        usage = payload.get("usage") or {}
        return ChatResult(
            content=content,
            model=payload.get("model", config.model),
            prompt_tokens=int(usage.get("prompt_tokens", 0) or 0),
            completion_tokens=int(usage.get("completion_tokens", 0) or 0),
        )

    raise AICallError(f"模型调用失败：{last_error}")


def chat(prompt: str, system: str, *, json_mode: bool = False) -> ChatResult:
    config = load_config()
    if not config.configured:
        raise AIConfigError("未配置 LLM_API_KEY：请在 .env 中填写密钥后重启后端")
    return _post(config, [{"role": "system", "content": system}, {"role": "user", "content": prompt}], json_mode)


def _parse_json(content: str) -> Dict[str, Any]:
    text = content.strip()
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S)
    if fenced:
        text = fenced.group(1)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            raise AICallError("模型输出不是合法 JSON")
        try:
            data = json.loads(text[start:end + 1])
        except json.JSONDecodeError as exc:
            raise AICallError(f"模型输出不是合法 JSON：{exc}") from exc
    if not isinstance(data, dict):
        raise AICallError("模型输出不是 JSON 对象")
    return data


def build_references(docs: List[Dict[str, Any]], limit: int = 20) -> List[Dict[str, Any]]:
    """按导入顺序编号，编号即正文中的 [n] 标记。"""
    references = []
    for index, doc in enumerate(docs[:limit], start=1):
        references.append({
            "index": index,
            "doc_id": doc.get("id", ""),
            "title": doc.get("title", ""),
            "year": doc.get("year"),
            "journal": doc.get("journal", ""),
            "doi": doc.get("doi", ""),
            "abstract": (doc.get("abstract") or "")[:700],
        })
    return references


def build_review_prompt(question: str, topics: List[Dict[str, Any]], gaps: List[Dict[str, Any]],
                        references: List[Dict[str, Any]]) -> str:
    lines: List[str] = [f"研究问题：{question}", ""]
    if topics:
        lines.append("已识别的主题：")
        for topic in topics[:8]:
            keywords = "、".join(topic.get("keywords", [])[:6])
            lines.append(f"- {topic.get('label', '')}（{topic.get('count', 0)} 篇；关键词：{keywords}）")
        lines.append("")
    if gaps:
        lines.append("候选研究线索（尚未核验，只能作为待验证方向引用）：")
        for gap in gaps[:10]:
            lines.append(f"- {gap.get('question', '')}（来源：{gap.get('source_title', '未标注')}）")
        lines.append("")
    lines.append("参考文献材料（编号即引用标记，只可使用这些编号）：")
    for ref in references:
        meta = "，".join(part for part in [
            f"[{ref['index']}] {ref['title']}",
            str(ref["year"]) if ref["year"] else "",
            ref["journal"],
            f"DOI {ref['doi']}" if ref["doi"] else "",
        ] if part)
        lines.append(meta)
        if ref["abstract"]:
            lines.append(f"摘要：{ref['abstract']}")
    lines += [
        "",
        "写作要求：",
        "1. 按“研究背景与问题、主题分述、研究空白、结论与下一步、参考文献”五节组织；",
        "2. 每个科学论断后用 [n] 标注来源，不得出现材料之外的编号；",
        "3. 研究空白一节只能复述上面的候选线索，并注明“候选，待人工核验”；",
        "4. 材料不足的地方直接写明材料不足，不要补写；",
        "5. 参考文献一节按编号列出标题、年份、DOI。",
    ]
    return "\n".join(lines)


def build_review(question: str, docs: List[Dict[str, Any]], topics: List[Dict[str, Any]],
                 gaps: List[Dict[str, Any]]) -> Dict[str, Any]:
    references = build_references(docs)
    if not references:
        raise AIConfigError("没有可用的文献材料，请先导入文献")
    prompt = build_review_prompt(question, topics, gaps, references)
    result = chat(prompt, REVIEW_SYSTEM, json_mode=False)
    return {
        "markdown": result.content.strip(),
        "model": result.model,
        "prompt_tokens": result.prompt_tokens,
        "completion_tokens": result.completion_tokens,
        "citations": [{key: ref[key] for key in ("index", "doc_id", "title", "year", "doi")} for ref in references],
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }


def interpret(doc: Dict[str, Any]) -> Dict[str, Any]:
    abstract = (doc.get("abstract") or "").strip()
    if not abstract:
        raise AIConfigError("该文献没有摘要文本，无法解读")
    prompt = "\n".join([
        f"标题：{doc.get('title', '')}",
        f"年份：{doc.get('year') or '未提供'}",
        f"期刊：{doc.get('journal') or '未提供'}",
        f"关键词：{'、'.join(doc.get('keywords', [])) or '未提供'}",
        f"摘要：{abstract}",
    ])
    result = chat(prompt, INTERPRET_SYSTEM, json_mode=True)
    data = _parse_json(result.content)
    fields = ("question", "methods", "findings", "limitations", "quotable")
    return {
        "doc_id": doc.get("id", ""),
        "fields": {key: str(data.get(key) or "摘要未提及") for key in fields},
        "model": result.model,
        "prompt_tokens": result.prompt_tokens,
        "completion_tokens": result.completion_tokens,
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }
