"""SQLite 持久化：文献、主题、空白候选与核验状态。"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional

from .schemas import Document, GapCandidate, Topic

DATA_DIR = Path(__file__).resolve().parent / "data"
DB_PATH = DATA_DIR / "k04.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, abstract TEXT, year INTEGER,
    doi TEXT, authors TEXT, journal TEXT, keywords TEXT, source TEXT,
    topic_id TEXT, missing_fields TEXT
);
CREATE TABLE IF NOT EXISTS topics (
    id TEXT PRIMARY KEY, label TEXT, count INTEGER, keywords TEXT,
    representative_docs TEXT, outlier_docs TEXT, trend TEXT
);
CREATE TABLE IF NOT EXISTS gaps (
    id TEXT PRIMARY KEY, question TEXT, type TEXT, topic_id TEXT, status TEXT,
    evidence_sentence TEXT, source_doc_id TEXT, source_title TEXT, doi TEXT,
    match_count INTEGER, verification_note TEXT
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
"""


def connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


def init() -> None:
    with connect() as connection:
        connection.executescript(SCHEMA)


def _dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _load(value: Optional[str], default: Any) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return default


def clear_all() -> None:
    with connect() as connection:
        connection.execute("DELETE FROM documents")
        connection.execute("DELETE FROM topics")
        connection.execute("DELETE FROM gaps")


def save_documents(documents: List[Document]) -> None:
    with connect() as connection:
        for doc in documents:
            connection.execute(
                "INSERT OR REPLACE INTO documents VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (doc.id, doc.title, doc.abstract, doc.year, doc.doi, _dump(doc.authors),
                 doc.journal, _dump(doc.keywords), doc.source, doc.topic_id,
                 _dump(doc.missing_fields)),
            )


def list_documents() -> List[Document]:
    with connect() as connection:
        rows = connection.execute("SELECT * FROM documents ORDER BY year DESC").fetchall()
    result = []
    for row in rows:
        item = dict(row)
        for key in ("authors", "keywords", "missing_fields"):
            item[key] = _load(item[key], [])
        result.append(Document(**item))
    return result


def save_topics(topics: List[Topic]) -> None:
    with connect() as connection:
        connection.execute("DELETE FROM topics")
        for topic in topics:
            connection.execute(
                "INSERT INTO topics VALUES (?,?,?,?,?,?,?)",
                (topic.id, topic.label, topic.count, _dump(topic.keywords),
                 _dump(topic.representative_docs), _dump(topic.outlier_docs), _dump(topic.trend)),
            )


def list_topics() -> List[Topic]:
    with connect() as connection:
        rows = connection.execute("SELECT * FROM topics ORDER BY count DESC").fetchall()
    return [Topic(
        id=row["id"], label=row["label"], count=row["count"],
        keywords=_load(row["keywords"], []),
        representative_docs=_load(row["representative_docs"], []),
        outlier_docs=_load(row["outlier_docs"], []),
        trend=_load(row["trend"], []),
    ) for row in rows]


def save_gaps(gaps: List[GapCandidate]) -> None:
    with connect() as connection:
        for gap in gaps:
            connection.execute(
                "INSERT OR REPLACE INTO gaps VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (gap.id, gap.question, gap.type, gap.topic_id, gap.status,
                 gap.evidence_sentence, gap.source_doc_id, gap.source_title, gap.doi,
                 gap.match_count, gap.verification_note),
            )


def list_gaps() -> List[GapCandidate]:
    with connect() as connection:
        rows = connection.execute("SELECT * FROM gaps ORDER BY match_count DESC").fetchall()
    return [GapCandidate(**dict(row)) for row in rows]


def set_gap_status(gap_id: str, status: str, note: str = "") -> Optional[GapCandidate]:
    with connect() as connection:
        row = connection.execute("SELECT * FROM gaps WHERE id=?", (gap_id,)).fetchone()
        if not row:
            return None
        connection.execute(
            "UPDATE gaps SET status=?, verification_note=? WHERE id=?", (status, note, gap_id)
        )
        updated = connection.execute("SELECT * FROM gaps WHERE id=?", (gap_id,)).fetchone()
    return GapCandidate(**dict(updated)) if updated else None


def set_meta(key: str, value: str) -> None:
    with connect() as connection:
        connection.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, value))


def get_meta(key: str, default: str = "") -> str:
    with connect() as connection:
        row = connection.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default
