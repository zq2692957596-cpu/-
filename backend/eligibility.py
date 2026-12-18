"""来源准入与分析资格（Spec A-4）。

文献解读、文献对比、研究空白分析与关键词图谱共用同一套规则；
前端对应实现见 frontend/src/utils/eligibility.ts，两边的字段与原因代码保持一致。

判定一篇文献「可分析」需同时满足：
1. 题名可识别：不是「学校代码：10255」「Special Feature」这类题录字段、版式文字，
   也不是空题名、只有编号符号或以标点结尾的截断题名（此时标记「题名待核验」）；
2. 有可追溯到原文的分析内容（满足其一）：
   - 精读成功：有精读报告，至少一个分析字段非空，且有原文证据（摘录 + 页码）；
   - 解析成功：parse_status 为「成功 / 部分成功」且保留 PDF 附件。

仅题录、解析失败、尚未解析、精读结果为空的文献标为「待补全」，不进入对比矩阵、
研究空白与关键词图谱；分析请求不足最少篇数时提示「还差几篇」。
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from .analysis import config, literature_report_service

# 与文献对比 / 研究空白 / 关键词图谱共用的精读字段
REPORT_FIELDS: Tuple[str, ...] = (
    "overview", "objective", "materials", "methods",
    "results", "limitations", "future_work", "conclusion",
)
PARSED_STATUSES: Tuple[str, ...] = ("成功", "部分成功")
FAILED_STATUSES: Tuple[str, ...] = ("失败", "未提取到文本")

# 文献状态
STATUS_ELIGIBLE = "eligible"
STATUS_TITLE = "title_unverified"
STATUS_INCOMPLETE = "incomplete"
STATUS_DUPLICATE = "duplicate"

STATUS_LABELS: Dict[str, str] = {
    STATUS_ELIGIBLE: "可分析",
    STATUS_TITLE: "题名待核验",
    STATUS_INCOMPLETE: "待补全",
    STATUS_DUPLICATE: "重复文献",
}

# 问题代码（前端按代码决定展示方式，例如 title_unverified 给出修正题名入口）
ISSUE_TITLE = "title_unverified"
ISSUE_BIBLIOGRAPHIC = "bibliographic_only"
ISSUE_PARSE_FAILED = "parse_failed"
ISSUE_PARSE_PENDING = "parse_pending"
ISSUE_REPORT_EMPTY = "report_empty"
ISSUE_REPORT_UNTRACEABLE = "report_untraceable"
ISSUE_DUPLICATE_DOI = "duplicate_doi"

# 异常题名：题录字段 / 版式文字 / 章节标题被误当成题名
_TITLE_FIELD = re.compile(
    r"^(学校代码|单位代码|院校代码|分类号|中图分类号|文献标识码|文章编号|密级|学号|"
    r"收稿日期|修回日期|基金项目|作者简介|通信作者|通讯作者|DOI|ISSN|ISBN|UDC)"
    r"\s*[:：]?\s*[0-9A-Za-z\-—./]*$",
    re.IGNORECASE,
)
_TITLE_GENERIC = re.compile(
    r"^(special feature|research article|review article|original article|case report|"
    r"short communication|brief communication|article|review|letter|editorial|foreword|"
    r"preface|introduction|conclusion|contents|table of contents|abstract|highlights|"
    r"keywords|references|acknowledgements?|acknowledgments?|"
    r"研究论文|综述|研究简报|卷首语|编者按|目录|摘要|关键词|参考文献)$",
    re.IGNORECASE,
)
_TITLE_SYMBOLS = re.compile(r"^[\s\d\W_]+$")
_TITLE_TRUNCATED = re.compile(r"[：:，,、；;—\-/]\s*$")

# 原文证据最少可回查信息：摘录 + 页码
_UNSET = object()


def _value(document: Any, name: str, default: Any = "") -> Any:
    if isinstance(document, dict):
        value = document.get(name, default)
    else:
        value = getattr(document, name, default)
    return default if value is None else value


def title_problem(title: str) -> str:
    """题名不可识别时返回原因；空串表示题名正常。"""
    text = " ".join(str(title or "").split())
    if not text:
        return "题名为空"
    if len(text) < 2:
        return "题名过短"
    if _TITLE_SYMBOLS.fullmatch(text):
        return "题名只有编号或符号"
    if _TITLE_FIELD.match(text) or _TITLE_GENERIC.match(text):
        return "题名疑似题录字段或版式文字"
    if _TITLE_TRUNCATED.search(text):
        return "题名疑似截断（以标点结尾）"
    return ""


def _load_report(doc_id: str) -> Optional[Dict[str, Any]]:
    """读取精读报告；报告库不可用时按没有报告处理，不影响文献列表。"""
    if not doc_id:
        return None
    try:
        if not Path(config.DB_PATH).exists():
            return None
        return literature_report_service.get_cached_report(doc_id)
    except Exception:  # pragma: no cover - 报告库异常时降级为无报告
        return None


def _report_facts(report: Optional[Dict[str, Any]]) -> Tuple[bool, bool]:
    """返回（是否有非空分析字段, 是否有可回查的原文证据）。"""
    if not isinstance(report, dict):
        return False, False
    fields = report.get("fields") or {}
    has_fields = isinstance(fields, dict) and any(
        str(value or "").strip() for value in fields.values())
    traceable = False
    for item in report.get("evidence") or []:
        if not isinstance(item, dict):
            continue
        quote = str(item.get("quote") or "").strip()
        try:
            page = int(item.get("page") or 0)
        except (TypeError, ValueError):
            page = 0
        if quote and page >= 1:
            traceable = True
            break
    return has_fields, traceable


def assess(document: Any, report: Any = _UNSET) -> Dict[str, Any]:
    """评估单篇文献的分析资格。

    report 不传时自动从报告库读取；显式传 None 表示按「没有报告」评估。
    """
    doc_id = str(_value(document, "id", ""))
    title = str(_value(document, "title", ""))
    parse_status = str(_value(document, "parse_status", "")).strip() or "未上传"
    pdf_path = str(_value(document, "pdf_path", "")).strip()
    if report is _UNSET:
        report = _load_report(doc_id)
    has_fields, traceable = _report_facts(report)
    report_ok = has_fields and traceable
    parsed_ok = parse_status in PARSED_STATUSES and bool(pdf_path)
    problem = title_problem(title)
    title_ok = not problem
    eligible = title_ok and (report_ok or parsed_ok)

    issues: List[str] = []
    reasons: List[str] = []
    actions: List[str] = []
    if not title_ok:
        issues.append(ISSUE_TITLE)
        reasons.append(f"题名待核验：{problem}")
        actions.append("核对原文后修正题名")
    if not (report_ok or parsed_ok):
        if has_fields and not traceable:
            issues.append(ISSUE_REPORT_UNTRACEABLE)
            reasons.append("精读结果缺少可回查的原文证据")
            actions.append("重新运行 AI 精读补全原文证据")
        elif isinstance(report, dict):
            issues.append(ISSUE_REPORT_EMPTY)
            reasons.append("精读结果为空")
            actions.append("重新运行 AI 精读")
        if not parsed_ok:
            if parse_status in FAILED_STATUSES:
                issues.append(ISSUE_PARSE_FAILED)
                reasons.append(f"PDF 解析失败（{parse_status}）")
                actions.append("重新上传可检索文本的 PDF 并重新解析")
            elif parse_status == "仅题录" or (not pdf_path and parse_status in ("未上传", "")):
                issues.append(ISSUE_BIBLIOGRAPHIC)
                reasons.append("仅题录，未获取全文")
                actions.append("上传 PDF 全文并完成解析或 AI 精读")
            elif parse_status in ("待解析", "未上传", ""):
                issues.append(ISSUE_PARSE_PENDING)
                reasons.append("尚未完成 PDF 解析")
                actions.append("上传或解析 PDF 后再试")
            else:
                issues.append(ISSUE_PARSE_PENDING)
                reasons.append(f"PDF 解析结果需复核（{parse_status}）")
                actions.append("重新解析 PDF 或完成 AI 精读")

    if eligible:
        status = STATUS_ELIGIBLE
    elif not title_ok:
        status = STATUS_TITLE
    else:
        status = STATUS_INCOMPLETE
    source = "report" if report_ok else ("parsed" if parsed_ok else "")
    return {
        "status": status,
        "eligible": eligible,
        "label": STATUS_LABELS[status],
        "title_ok": title_ok,
        "title_detail": problem,
        "report_ok": report_ok,
        "report_has_fields": has_fields,
        "report_traceable": traceable,
        "parsed_ok": parsed_ok,
        "parse_status": parse_status,
        "source": source,
        "issues": list(dict.fromkeys(issues)),
        "reasons": list(dict.fromkeys(reasons)),
        "next_actions": list(dict.fromkeys(actions)),
        "report_id": str(report.get("report_id") or "") if isinstance(report, dict) else "",
    }


def annotate(payload: Dict[str, Any], document: Any, report: Any = _UNSET) -> Dict[str, Any]:
    """给文献返回体附加资格信息（保留原有字段）。"""
    payload["eligibility"] = assess(document, report)
    return payload


def _author_year(document: Any) -> str:
    authors = _value(document, "authors", [])
    year = _value(document, "year", None)
    author_text = "、".join(str(name) for name in authors[:2] if str(name).strip()) if isinstance(authors, list) else ""
    if isinstance(authors, list) and len(authors) > 2:
        author_text += " 等"
    return " · ".join(part for part in (author_text, str(year) if year else "") if part)


def _excluded_entry(document: Any, info: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "doc_id": str(_value(document, "id", "")),
        "title": str(_value(document, "title", "")),
        "authors": list(_value(document, "authors", [])),
        "year": _value(document, "year", None),
        "doi": str(_value(document, "doi", "")),
        "author_year": _author_year(document),
        "eligible": False,
        "status": info["status"],
        "label": info["label"],
        "issues": list(info["issues"]),
        "reasons": list(info["reasons"]),
        "next_actions": list(info["next_actions"]),
    }


def admit(documents: Iterable[Any], *, minimum: int = 1) -> Dict[str, Any]:
    """按资格筛选一批文献：按库内 ID 与 DOI 去重、排除待补全，并计算还差几篇。"""
    admitted: List[Any] = []
    excluded: List[Dict[str, Any]] = []
    seen_ids: set = set()
    seen_dois: Dict[str, str] = {}
    total = 0
    for document in documents:
        total += 1
        doc_id = str(_value(document, "id", ""))
        if doc_id in seen_ids:
            continue
        seen_ids.add(doc_id)
        info = assess(document)
        doi = str(_value(document, "doi", "")).strip().lower()
        if doi and doi in seen_dois:
            entry = _excluded_entry(document, info)
            entry.update({
                "status": STATUS_DUPLICATE,
                "label": STATUS_LABELS[STATUS_DUPLICATE],
                "issues": list(dict.fromkeys([*entry["issues"], ISSUE_DUPLICATE_DOI])),
                "reasons": [*entry["reasons"], f"与已选文献 DOI 相同（{_value(document, 'doi', '')}），已按 DOI 去重"],
            })
            excluded.append(entry)
            continue
        if doi:
            seen_dois[doi] = doc_id
        if info["eligible"]:
            admitted.append(document)
        else:
            excluded.append(_excluded_entry(document, info))
    return {
        "admitted": admitted,
        "eligible_ids": [str(_value(document, "id", "")) for document in admitted],
        "excluded": excluded,
        "shortage": max(0, minimum - len(admitted)),
        "requested_count": total,
    }


def shortage_message(kind: str, minimum: int, requested: int, admitted: int,
                     excluded: List[Dict[str, Any]]) -> str:
    """生成「还差几篇」的统一提示。"""
    shortage = max(0, minimum - admitted)
    if kind == "compare":
        head = f"文献对比需要 2 至 10 篇可分析文献，还差 {shortage} 篇"
    elif kind == "gaps":
        head = f"研究空白分析至少需要 2 篇可分析文献，还差 {shortage} 篇"
    elif kind == "graph":
        head = f"关键词图谱至少需要 {minimum} 篇可分析文献，还差 {shortage} 篇"
    else:
        head = f"可分析文献不足，还差 {shortage} 篇"
    if excluded:
        first = excluded[0]
        detail = "；".join(first.get("reasons") or [])
        head += f"（已选 {requested} 篇中 {len(excluded)} 篇待补全：{detail}）"
    return head


def scope_payload(admitted: List[Any], excluded: List[Dict[str, Any]],
                  requested_ids: List[str], *, limited: bool = True) -> Dict[str, Any]:
    """分析结果里的 scope：只列出真正进入结果的合格文献，并附被排除的文献与原因。"""
    return {
        "doc_ids": [str(_value(document, "id", "")) for document in admitted],
        "requested": list(requested_ids),
        "excluded": excluded,
        "limited": limited,
    }


def eligible_documents(documents: Iterable[Any]) -> Tuple[List[Any], List[Dict[str, Any]]]:
    """全库视图（图谱 / 综述导出 / 全库空白分析）：只保留合格文献并说明排除了哪些。"""
    result = admit(documents, minimum=1)
    return result["admitted"], result["excluded"]
