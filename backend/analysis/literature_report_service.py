"""报告读写薄封装：只操作 analysis.db，不读取第三位队员历史数据库。"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from .database import literature_report_db as db


def save_report(document_id: str, file_hash: str, model: str,
                report: Dict[str, Any]) -> Dict[str, Any]:
    return db.save_report(document_id, file_hash, model, report)


def get_cached_report(document_id: str, file_hash: str = "") -> Optional[Dict[str, Any]]:
    return db.get_by_document(document_id, file_hash or None)


def get_report(report_id: str) -> Optional[Dict[str, Any]]:
    return db.get_by_id(report_id)


def list_reports() -> List[Dict[str, Any]]:
    return db.list_reports()
