"""SQLite 持久化：文献、主题、空白候选与核验状态。

文献库扩展字段通过增量迁移加入，不改动原有列与 id 规则：
- 旧接口（聚类、演示数据、文档列表）仍然只读写原有 11 个字段；
- 新增的 PDF、解析状态、AI 分析、编号、时间戳只在新接口中使用。
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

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

BASE_COLUMNS = (
    "id", "title", "abstract", "year", "doi", "authors", "journal", "keywords",
    "source", "topic_id", "missing_fields",
)

# 文献库扩展列：加列不会修改历史数据，旧数据取默认值
EXTRA_COLUMNS: Dict[str, str] = {
    "seq": "INTEGER",
    "pdf_name": "TEXT DEFAULT ''",
    "pdf_path": "TEXT DEFAULT ''",
    "pdf_size": "INTEGER DEFAULT 0",
    "pdf_sha1": "TEXT DEFAULT ''",
    "pdf_uploaded_at": "TEXT DEFAULT ''",
    "parse_status": "TEXT DEFAULT '未上传'",
    "parse_message": "TEXT DEFAULT ''",
    "ai_status": "TEXT DEFAULT '未分析'",
    "ai_result": "TEXT DEFAULT ''",
    "ai_analyzed_at": "TEXT DEFAULT ''",
    "published_at": "TEXT DEFAULT ''",
    "methods": "TEXT DEFAULT ''",
    "materials": "TEXT DEFAULT ''",
    "results": "TEXT DEFAULT ''",
    "created_at": "TEXT DEFAULT ''",
    "updated_at": "TEXT DEFAULT ''",
    "deleted_at": "TEXT DEFAULT ''",
    "source_url": "TEXT DEFAULT ''",
    "analysis_basis": "TEXT DEFAULT ''",
}

JSON_COLUMNS = ("authors", "keywords", "missing_fields")


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


def _migrate(connection: sqlite3.Connection) -> None:
    existing = {row["name"] for row in connection.execute("PRAGMA table_info(documents)")}
    for name, column_type in EXTRA_COLUMNS.items():
        if name not in existing:
            connection.execute(f"ALTER TABLE documents ADD COLUMN {name} {column_type}")


def init() -> None:
    with connect() as connection:
        connection.executescript(SCHEMA)
        _migrate(connection)


def _dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _load(value: Optional[str], default: Any) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return default


def _row_to_document(row: sqlite3.Row) -> Document:
    item = dict(row)
    for key in JSON_COLUMNS:
        item[key] = _load(item.get(key), [])
    item["ai_result"] = _load(item.get("ai_result"), {})
    allowed = set(Document.model_fields)
    return Document(**{key: value for key, value in item.items() if key in allowed})


def clear_all() -> None:
    with connect() as connection:
        connection.execute("DELETE FROM documents")
        connection.execute("DELETE FROM topics")
        connection.execute("DELETE FROM gaps")


def save_documents(documents: List[Document]) -> None:
    """只更新原有 11 个字段，避免覆盖 PDF、状态等文献库扩展字段。"""
    with connect() as connection:
        for doc in documents:
            connection.execute(
                """INSERT INTO documents (id, title, abstract, year, doi, authors, journal,
                        keywords, source, topic_id, missing_fields)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id) DO UPDATE SET
                        title=excluded.title, abstract=excluded.abstract, year=excluded.year,
                        doi=excluded.doi, authors=excluded.authors, journal=excluded.journal,
                        keywords=excluded.keywords, source=excluded.source,
                        topic_id=excluded.topic_id, missing_fields=excluded.missing_fields""",
                (doc.id, doc.title, doc.abstract, doc.year, doc.doi, _dump(doc.authors),
                 doc.journal, _dump(doc.keywords), doc.source, doc.topic_id,
                 _dump(doc.missing_fields)),
            )


def save_paper(document: Document) -> None:
    """完整写入一篇文献（含文献库扩展字段）。"""
    stamp = now_iso()
    document.updated_at = stamp
    if not document.created_at:
        document.created_at = stamp
    columns = BASE_COLUMNS + tuple(EXTRA_COLUMNS)
    values: List[Any] = [
        document.id, document.title, document.abstract, document.year, document.doi,
        _dump(document.authors), document.journal, _dump(document.keywords),
        document.source, document.topic_id, _dump(document.missing_fields),
    ]
    values += [
        document.seq, document.pdf_name, document.pdf_path, document.pdf_size,
        document.pdf_sha1, document.pdf_uploaded_at, document.parse_status,
        document.parse_message, document.ai_status, _dump(document.ai_result),
        document.ai_analyzed_at, document.published_at, document.methods,
        document.materials, document.results, document.created_at,
        document.updated_at, document.deleted_at, document.source_url,
        document.analysis_basis,
    ]
    placeholders = ",".join("?" * len(columns))
    updates = ",".join(f"{column}=excluded.{column}" for column in columns if column != "id")
    with connect() as connection:
        connection.execute(
            f"INSERT INTO documents ({','.join(columns)}) VALUES ({placeholders}) "
            f"ON CONFLICT(id) DO UPDATE SET {updates}",
            tuple(values),
        )


def list_documents(include_deleted: bool = False) -> List[Document]:
    query = "SELECT * FROM documents"
    if not include_deleted:
        query += " WHERE COALESCE(deleted_at,'')=''"
    query += " ORDER BY year DESC"
    with connect() as connection:
        rows = connection.execute(query).fetchall()
    return [_row_to_document(row) for row in rows]


def get_document(doc_id: str, include_deleted: bool = False) -> Optional[Document]:
    query = "SELECT * FROM documents WHERE id=?"
    params: List[Any] = [doc_id]
    if not include_deleted:
        query += " AND COALESCE(deleted_at,'')=''"
    with connect() as connection:
        row = connection.execute(query, params).fetchone()
    return _row_to_document(row) if row else None


def find_by_doi(doi: str) -> Optional[Document]:
    if not doi:
        return None
    with connect() as connection:
        row = connection.execute(
            "SELECT * FROM documents WHERE lower(doi)=? AND COALESCE(deleted_at,'')='' LIMIT 1",
            (doi.strip().lower(),),
        ).fetchone()
    return _row_to_document(row) if row else None


def find_by_sha1(sha1: str) -> Optional[Document]:
    """按 PDF 内容哈希查找已入库文献，用于无 DOI 时的同一文件去重。"""
    if not sha1:
        return None
    with connect() as connection:
        row = connection.execute(
            "SELECT * FROM documents WHERE pdf_sha1=? AND COALESCE(deleted_at,'')='' LIMIT 1",
            (sha1.strip().lower(),),
        ).fetchone()
    return _row_to_document(row) if row else None


def next_seq() -> int:
    with connect() as connection:
        row = connection.execute(
            "SELECT COALESCE(MAX(seq),0)+1 AS next FROM documents"
        ).fetchone()
    return int(row["next"] or 1)


def update_paper(doc_id: str, fields: Dict[str, Any]) -> Optional[Document]:
    """更新文献字段（白名单由调用方控制）。"""
    if not fields:
        return get_document(doc_id)
    fields = dict(fields)
    fields["updated_at"] = now_iso()
    assignments = ",".join(f"{column}=?" for column in fields)
    values = list(fields.values()) + [doc_id]
    with connect() as connection:
        connection.execute(f"UPDATE documents SET {assignments} WHERE id=?", tuple(values))
    return get_document(doc_id)


def delete_papers(ids: Iterable[str]) -> List[Document]:
    """硬删除文献行，返回被删除的记录（供调用方清理 PDF 与关联数据）。"""
    ids = [doc_id for doc_id in ids if doc_id]
    if not ids:
        return []
    marks = ",".join("?" * len(ids))
    with connect() as connection:
        rows = connection.execute(
            f"SELECT * FROM documents WHERE id IN ({marks})", tuple(ids)
        ).fetchall()
        connection.execute(f"DELETE FROM documents WHERE id IN ({marks})", tuple(ids))
    return [_row_to_document(row) for row in rows]


def detach_topic_refs(ids: Iterable[str]) -> None:
    """把已删除文献从主题的代表/离群列表中移除，避免统计出现悬空引用。"""
    removed = set(ids)
    if not removed:
        return
    with connect() as connection:
        rows = connection.execute("SELECT * FROM topics").fetchall()
        for row in rows:
            representative = _load(row["representative_docs"], [])
            outliers = _load(row["outlier_docs"], [])
            touched = sum(1 for item in representative + outliers if item in removed)
            remaining = [item for item in representative if item not in removed]
            remaining_outliers = [item for item in outliers if item not in removed]
            connection.execute(
                "UPDATE topics SET representative_docs=?, outlier_docs=?, count=? WHERE id=?",
                (_dump(remaining), _dump(remaining_outliers),
                 max(0, int(row["count"] or 0) - touched), row["id"]),
            )


def flag_gaps_for_deleted_docs(ids: Iterable[str], note: str) -> int:
    """来源文献被删除时给候选线索补备注，不删除核验记录。"""
    removed = set(ids)
    if not removed:
        return 0
    changed = 0
    with connect() as connection:
        rows = connection.execute("SELECT id, source_doc_id, verification_note FROM gaps").fetchall()
        for row in rows:
            if row["source_doc_id"] in removed:
                merged = "；".join(part for part in [row["verification_note"] or "", note] if part)
                connection.execute(
                    "UPDATE gaps SET verification_note=? WHERE id=?", (merged, row["id"])
                )
                changed += 1
    return changed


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
