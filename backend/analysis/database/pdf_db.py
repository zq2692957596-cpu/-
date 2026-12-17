"""PDF 解析记录：保存解析结果与页码，供证据定位复用。"""
from __future__ import annotations

import sqlite3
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
            """CREATE TABLE IF NOT EXISTS parsed_pdfs (
                   document_id TEXT PRIMARY KEY,
                   file_id TEXT NOT NULL,
                   file_hash TEXT NOT NULL DEFAULT '',
                   page_count INTEGER NOT NULL,
                   result_path TEXT NOT NULL,
                   parsed_at TEXT NOT NULL
               )"""
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_parsed_pdfs_file ON parsed_pdfs(file_id)"
        )


def save_parsed(document_id: str, file_id: str, file_hash: str,
                 page_count: int, result_path: str) -> None:
    init()
    with connect() as connection:
        connection.execute(
            """INSERT INTO parsed_pdfs
                   (document_id, file_id, file_hash, page_count, result_path, parsed_at)
               VALUES (?,?,?,?,?,?)
               ON CONFLICT(document_id) DO UPDATE SET
                   file_id=excluded.file_id, file_hash=excluded.file_hash,
                   page_count=excluded.page_count, result_path=excluded.result_path,
                   parsed_at=excluded.parsed_at""",
            (document_id, file_id, file_hash, page_count, str(result_path), now()),
        )


def get_parsed(document_id: str) -> Optional[Dict[str, Any]]:
    init()
    with connect() as connection:
        row = connection.execute(
            "SELECT * FROM parsed_pdfs WHERE document_id=?", (document_id,)
        ).fetchone()
    return dict(row) if row else None


def list_parsed() -> List[Dict[str, Any]]:
    init()
    with connect() as connection:
        rows = connection.execute(
            "SELECT * FROM parsed_pdfs ORDER BY parsed_at DESC"
        ).fetchall()
    return [dict(row) for row in rows]
