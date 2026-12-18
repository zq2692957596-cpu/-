"""原文证据自动定位：报告生成后本地比对解析文本、标注 PDF 页码与坐标。

只做文本定位与状态提示，不判定科研结论是否成立；报告展示不依赖本模块，
定位失败时降级为「原文不可用」而不抛错。保留旧的人工复核字段与接口以兼容历史数据。
"""
from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timezone
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional, Tuple

import pymupdf

from .. import papers, store
from . import literature_report_service
from .database import pdf_db

ALGORITHM = "quote-match-v1"
MANUAL_STATUSES = ("pending", "confirmed", "rejected", "uncertain")
MIN_SIMILARITY = 0.86

# 面向用户的定位状态：只表示文本匹配情况，不表示科研结论已被验证。
DISPLAY_LABELS = {
    "exact": "已定位原文",
    "normalized": "已定位原文",
    "similar": "可能匹配",
    "not_found": "未定位原文",
    "unavailable": "原文不可用",
}


def display_label(item: Dict[str, Any]) -> str:
    """把自动匹配状态翻译成中文提示；缺失或未知一律落到「未定位原文」。"""
    if item.get("source_available") is False:
        return DISPLAY_LABELS["unavailable"]
    return DISPLAY_LABELS.get(str(item.get("auto_status") or ""), DISPLAY_LABELS["not_found"])
GLYPHS = {
    "\u00b5": "μ", "\u2010": "-", "\u2011": "-", "\u2212": "-",
    "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl",
}


def _now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def normalize(text: str) -> str:
    normalized = "".join(GLYPHS.get(char, char) for char in str(text or ""))
    normalized = unicodedata.normalize("NFKC", normalized).casefold()
    return re.sub(r"\s+", " ", normalized).strip()


def compact(text: str) -> str:
    return re.sub(r"\s+", "", normalize(text))


def _similarity(quote: str, page_text: str) -> Tuple[str, float]:
    needle = compact(quote)
    haystack = compact(page_text)
    if not needle:
        return "not_found", 0.0
    if needle in haystack:
        return "exact", 1.0
    if needle.casefold() in haystack.casefold():
        return "normalized", 1.0
    matcher = SequenceMatcher(None, needle, haystack, autojunk=False)
    match = matcher.find_longest_match(0, len(needle), 0, len(haystack))
    score = match.size / len(needle) if needle else 0.0
    return ("similar" if score >= MIN_SIMILARITY else "not_found"), round(score, 4)


def _page_boxes(doc_id: str, page_number: int, quote: str) -> List[List[float]]:
    document = store.get_document(doc_id)
    if not document:
        return []
    path = papers.pdf_abs_path(document)
    if not path or not path.is_file():
        return []
    try:
        with pymupdf.open(path) as pdf:
            if not 1 <= page_number <= len(pdf):
                return []
            return [[float(value) for value in rect] for rect in pdf[page_number - 1].search_for(quote)]
    except (OSError, ValueError):
        return []


def _load_parsed_pages(doc_id: str, file_hash: str) -> Dict[int, Dict[str, Any]]:
    record = pdf_db.get_parsed(doc_id)
    if not record:
        raise ValueError("请先解析该文献的 PDF 后再核验证据")
    import json
    from pathlib import Path

    try:
        parsed = json.loads(Path(record["result_path"]).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError("解析结果不可用，请重新解析 PDF") from exc
    return {int(page.get("page_number") or 0): page for page in parsed.get("pages") or []}


def _locate(report: Dict[str, Any], *, allow_raise: bool) -> Dict[str, Any]:
    """对报告的每条证据做本地文本定位。

    allow_raise=False（报告生成后自动调用）：缺 PDF/解析结果时降级为「原文不可用」，
    不抛错、不阻塞报告展示；allow_raise=True（显式接口）沿用旧的报错语义。
    """
    doc_id = str(report.get("doc_id") or report.get("document_id") or "")
    document = store.get_document(doc_id)
    parsed_record = pdf_db.get_parsed(doc_id) if document else None
    pages: Dict[int, Dict[str, Any]] = {}
    source_available = bool(document and parsed_record)
    if source_available:
        try:
            pages = _load_parsed_pages(doc_id, str(parsed_record["file_hash"]))
        except (ValueError, OSError, KeyError):
            source_available = False
            if allow_raise:
                raise

    checked: List[Dict[str, Any]] = []
    for item in report.get("evidence") or []:
        page_number = int(item.get("page") or 0)
        quote = str(item.get("quote") or "")
        if not source_available:
            status, score = "unavailable", 0.0
            boxes: List[List[float]] = []
        else:
            page = pages.get(page_number, {})
            source = f"{page.get('raw_text') or ''}\n{page.get('markdown_text') or ''}"
            if page_number not in pages:
                status, score = "not_found", 0.0
            else:
                status, score = _similarity(quote, source)
            boxes = _page_boxes(doc_id, page_number, quote)
        checked.append({
            **item,
            "auto_status": status,
            "display_status": display_label({"auto_status": status}),
            "source_available": source_available,
            "score": score,
            "locator": f"p.{page_number}" if page_number else "—",
            "boxes": boxes,
            # 旧字段保留：历史数据与接口兼容，前端不再据此展示人工复核状态
            "manual_status": item.get("manual_status", "pending"),
            "manual_note": item.get("manual_note", ""),
        })
    report["verification"] = {
        "algorithm": ALGORITHM,
        "checked_at": _now(),
        "automatic": True,
        "source_available": source_available,
        "items": checked,
    }
    return report


def verify_report(report_id: str) -> Dict[str, Any]:
    """显式证据定位接口（兼容旧调用）：缺 PDF/解析结果时报错。"""
    report = literature_report_service.get_report(report_id)
    if not report:
        raise ValueError("报告不存在")
    doc_id = str(report.get("doc_id") or report.get("document_id") or "")
    parsed_record = pdf_db.get_parsed(doc_id)
    if not parsed_record:
        raise ValueError("请先解析该文献的 PDF 后再核验证据")
    _locate(report, allow_raise=True)
    return literature_report_service.save_report(
        doc_id, str(parsed_record["file_hash"]), str(report.get("model") or ""), report
    )


def autolocate_report(report: Dict[str, Any]) -> Dict[str, Any]:
    """报告生成后自动定位：任何时候都不抛错，不阻塞报告展示。

    直接作用于报告字典（尚未落库），由调用方随报告一起保存；已有有效定位结果时复用。
    """
    existing = report.get("verification") or {}
    if existing.get("items") and existing.get("algorithm") == ALGORITHM:
        return report
    try:
        _locate(report, allow_raise=False)
    except Exception:  # 兜底：任何异常都降级，不影响报告
        report["verification"] = {
            "algorithm": ALGORITHM, "checked_at": _now(), "automatic": True,
            "source_available": False, "items": [],
        }
    return report


def get_verification_summary(report_id: str) -> Optional[Dict[str, Any]]:
    report = literature_report_service.get_report(report_id)
    if not report:
        return None
    verification = report.get("verification") or {}
    items = verification.get("items") or []
    summary: Dict[str, int] = {}
    for item in items:
        status = str(item.get("auto_status") or "unknown")
        summary[status] = summary.get(status, 0) + 1
    return {
        "report_id": report_id,
        "algorithm": verification.get("algorithm", ""),
        "checked_at": verification.get("checked_at", ""),
        "counts": summary,
        "total": len(items),
    }


def save_manual_review(report_id: str, index: int, status: str,
                       note: str = "") -> Dict[str, Any]:
    if status not in MANUAL_STATUSES:
        raise ValueError("人工核验状态不合法")
    report = literature_report_service.get_report(report_id)
    if not report:
        raise ValueError("报告不存在")
    verification = report.get("verification")
    if not verification or not (verification.get("items") or []):
        raise ValueError("请先执行自动证据核验")
    items = verification["items"]
    if not 0 <= index < len(items):
        raise ValueError("证据序号超出范围")
    items[index]["manual_status"] = status
    items[index]["manual_note"] = note[:500]
    items[index]["reviewed_at"] = _now()
    doc_id = str(report.get("doc_id") or report.get("document_id") or "")
    file_hash = str(report.get("file_hash") or "")
    return literature_report_service.save_report(
        doc_id, file_hash, str(report.get("model") or ""), report
    )
