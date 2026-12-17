"""AI 精读报告缓存：同一文献与文件哈希只保留一份报告。"""
from __future__ import annotations

import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Iterator, List, Optional

from .. import config


def now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(config.DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def init() -> None:
    with connect() as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS analysis_reports (
                   report_id TEXT PRIMARY KEY,
                   document_id TEXT NOT NULL,
                   file_hash TEXT NOT NULL DEFAULT '',
                   model TEXT NOT NULL DEFAULT '',
                   payload TEXT NOT NULL,
                   created_at TEXT NOT NULL,
                   UNIQUE(document_id, file_hash)
               )"""
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_analysis_reports_doc ON analysis_reports(document_id)"
        )


def save_report(document_id: str, file_hash: str, model: str,
                payload: Dict[str, Any]) -> Dict[str, Any]:
    init()
    record = dict(payload)
    report_id = str(record.get("report_id") or f"r_{uuid.uuid4().hex[:12]}")
    record["report_id"] = report_id
    record.setdefault("document_id", document_id)
    record.setdefault("file_hash", file_hash)
    record.setdefault("created_at", now())
    with connect() as connection:
        connection.execute(
            """INSERT INTO analysis_reports
                   (report_id, document_id, file_hash, model, payload, created_at)
               VALUES (?,?,?,?,?,?)
               ON CONFLICT(document_id, file_hash) DO UPDATE SET
                   report_id=excluded.report_id, model=excluded.model,
                   payload=excluded.payload, created_at=excluded.created_at""",
            (report_id, document_id, file_hash, model,
             json.dumps(record, ensure_ascii=False), record["created_at"]),
        )
    return record


def get_by_document(document_id: str, file_hash: Optional[str] = None) -> Optional[Dict[str, Any]]:
    init()
    with connect() as connection:
        if file_hash:
            row = connection.execute(
                "SELECT payload FROM analysis_reports WHERE document_id=? AND file_hash=?",
                (document_id, file_hash),
            ).fetchone()
        else:
            row = connection.execute(
                "SELECT payload FROM analysis_reports WHERE document_id=? "
                "ORDER BY created_at DESC LIMIT 1",
                (document_id,),
            ).fetchone()
    return json.loads(row["payload"]) if row else None


def get_by_id(report_id: str) -> Optional[Dict[str, Any]]:
    init()
    with connect() as connection:
        row = connection.execute(
            "SELECT payload FROM analysis_reports WHERE report_id=?", (report_id,)
        ).fetchone()
    return json.loads(row["payload"]) if row else None


def list_reports() -> List[Dict[str, Any]]:
    init()
    with connect() as connection:
        rows = connection.execute(
            "SELECT report_id, document_id, file_hash, model, created_at "
            "FROM analysis_reports ORDER BY created_at DESC"
        ).fetchall()
    return [dict(row) for row in rows]
