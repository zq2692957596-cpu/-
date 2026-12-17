"""原文证据核验：逐条比对解析文本、定位 PDF 页码与坐标，并保留人工复核。"""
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


def verify_report(report_id: str) -> Dict[str, Any]:
    report = literature_report_service.get_report(report_id)
    if not report:
        raise ValueError("报告不存在")
    doc_id = str(report.get("doc_id") or report.get("document_id") or "")
    document = store.get_document(doc_id)
    if not document:
        raise ValueError("报告对应的文献不可用")
    parsed_record = pdf_db.get_parsed(doc_id)
    if not parsed_record:
        raise ValueError("请先解析该文献的 PDF 后再核验证据")
    pages = _load_parsed_pages(doc_id, str(parsed_record["file_hash"]))
    checked: List[Dict[str, Any]] = []
    for item in report.get("evidence") or []:
        page_number = int(item.get("page") or 0)
        quote = str(item.get("quote") or "")
        page = pages.get(page_number, {})
        source = f"{page.get('raw_text') or ''}\n{page.get('markdown_text') or ''}"
        if page_number not in pages:
            status, score = "not_found", 0.0
        else:
            status, score = _similarity(quote, source)
        checked.append({
            **item,
            "auto_status": status,
            "score": score,
            "locator": f"p.{page_number}",
            "boxes": _page_boxes(doc_id, page_number, quote),
            "manual_status": "pending",
            "manual_note": "",
        })
    report["verification"] = {
        "algorithm": ALGORITHM,
        "checked_at": _now(),
        "items": checked,
    }
    return literature_report_service.save_report(
        doc_id, str(parsed_record["file_hash"]), str(report.get("model") or ""), report
    )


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
