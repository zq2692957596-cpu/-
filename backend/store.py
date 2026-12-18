"""SQLite 持久化：文献、主题、空白候选与核验状态。

文献库扩展字段通过增量迁移加入，不改动原有列与 id 规则：
- 旧接口（聚类、演示数据、文档列表）仍然只读写原有 11 个字段；
- 新增的 PDF、解析状态、AI 分析、编号、时间戳只在新接口中使用。
"""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, Iterable, Iterator, List, Optional
from uuid import uuid4

from .schemas import Document, GapCandidate, LibraryFolder, Topic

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
    match_count INTEGER, verification_note TEXT, created_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS research_entries (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_research_entries_kind ON research_entries(kind, updated_at);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL, doc_id TEXT NOT NULL, added_at TEXT DEFAULT '',
    PRIMARY KEY (group_id, doc_id)
);
CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS collection_members (
    collection_id TEXT NOT NULL, doc_id TEXT NOT NULL, added_at TEXT DEFAULT '',
    PRIMARY KEY (collection_id, doc_id)
);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, doc_id TEXT DEFAULT '',
    amount REAL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_kind_time ON events(kind, created_at);
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, memory_mode TEXT DEFAULT 'default',
    created_at TEXT DEFAULT ''
);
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
    "last_read_at": "TEXT DEFAULT ''",
    "deleted_at": "TEXT DEFAULT ''",
    "source_url": "TEXT DEFAULT ''",
    "analysis_basis": "TEXT DEFAULT ''",
    "starred": "INTEGER DEFAULT 0",
    "paper_id": "TEXT DEFAULT ''",
    "file_hash": "TEXT DEFAULT ''",
    "document_id": "TEXT DEFAULT ''",
    "report_id": "TEXT DEFAULT ''",
    "evidence_id": "TEXT DEFAULT ''",
    "fulltext_status": "TEXT DEFAULT ''",
    "fulltext_reason": "TEXT DEFAULT ''",
    "fulltext_cooldown_until": "TEXT DEFAULT ''",
    "fulltext_source": "TEXT DEFAULT ''",
    "fulltext_url": "TEXT DEFAULT ''",
    "fulltext_attempts": "INTEGER DEFAULT 0",
}

JSON_COLUMNS = ("authors", "keywords", "missing_fields")

# 项目扩展列：置顶标记、项目简介与图标/颜色，增量加列不影响历史数据
PROJECT_EXTRA_COLUMNS: Dict[str, str] = {
    "pinned": "INTEGER DEFAULT 0",
    "description": "TEXT DEFAULT ''",
    "icon": "TEXT DEFAULT 'folder'",
    "color": "TEXT DEFAULT ''",
}

# 项目可用的线性图标与颜色白名单：旧项目缺少配置时回落到默认值
PROJECT_ICONS = ("folder", "book", "graduation", "flask", "brush", "beaker", "sparkles", "leaf")
PROJECT_COLORS = ("", "#6366f1", "#8b5cf6", "#ec4899", "#ef4444", "#f59e0b", "#10b981", "#0ea5e9")


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """打开数据库连接并在退出时提交、回滚和关闭。

    Python 的 sqlite3.Connection 上下文管理器不会关闭文件句柄；Windows 下
    测试临时库清理会因此报 WinError 32，所以这里显式管理生命周期。
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def _migrate(connection: sqlite3.Connection) -> None:
    existing = {row["name"] for row in connection.execute("PRAGMA table_info(documents)")}
    for name, column_type in EXTRA_COLUMNS.items():
        if name not in existing:
            connection.execute(f"ALTER TABLE documents ADD COLUMN {name} {column_type}")
    # 新字段回填：不修改原有 id，只给新增列赋稳定值
    connection.execute("UPDATE documents SET paper_id=id WHERE COALESCE(paper_id,'')=''")
    connection.execute(
        "UPDATE documents SET file_hash=pdf_sha1 "
        "WHERE COALESCE(file_hash,'')='' AND COALESCE(pdf_sha1,'')<>''"
    )
    connection.execute(
        "UPDATE documents SET document_id='pdf-' || substr(file_hash,1,12) "
        "WHERE COALESCE(document_id,'')='' AND COALESCE(file_hash,'')<>''"
    )
    connection.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_paper_id "
        "ON documents(paper_id) WHERE paper_id<>''"
    )
    for column in ("file_hash", "document_id", "report_id", "evidence_id"):
        connection.execute(
            f"CREATE INDEX IF NOT EXISTS idx_documents_{column} ON documents({column})"
        )
    gap_columns = {row["name"] for row in connection.execute("PRAGMA table_info(gaps)")}
    for name, column_type in {"created_at": "TEXT DEFAULT ''", **GAP_EXTRA_COLUMNS}.items():
        if name not in gap_columns:
            connection.execute(f"ALTER TABLE gaps ADD COLUMN {name} {column_type}")
    # 智能分组规则列：手动分组该列为空字符串
    group_columns = {row["name"] for row in connection.execute("PRAGMA table_info(groups)")}
    if "rule" not in group_columns:
        connection.execute("ALTER TABLE groups ADD COLUMN rule TEXT DEFAULT ''")
    # 项目扩展列：置顶与简介，增量加列，不改动原有列与 id
    project_columns = {row["name"] for row in connection.execute("PRAGMA table_info(projects)")}
    for name, column_type in PROJECT_EXTRA_COLUMNS.items():
        if name not in project_columns:
            connection.execute(f"ALTER TABLE projects ADD COLUMN {name} {column_type}")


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
    """更新原有字段并补全统一 ID，不覆盖 PDF、状态等文献库扩展字段。"""
    with connect() as connection:
        for doc in documents:
            paper_id = doc.paper_id or doc.id
            file_hash = doc.file_hash or doc.pdf_sha1
            connection.execute(
                """INSERT INTO documents (id, title, abstract, year, doi, authors, journal,
                        keywords, source, topic_id, missing_fields, paper_id, file_hash)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id) DO UPDATE SET
                        title=excluded.title, abstract=excluded.abstract, year=excluded.year,
                        doi=excluded.doi, authors=excluded.authors, journal=excluded.journal,
                        keywords=excluded.keywords, source=excluded.source,
                        topic_id=excluded.topic_id, missing_fields=excluded.missing_fields,
                        paper_id=excluded.paper_id,
                        file_hash=COALESCE(NULLIF(excluded.file_hash,''), documents.file_hash)""",
                (doc.id, doc.title, doc.abstract, doc.year, doc.doi, _dump(doc.authors),
                 doc.journal, _dump(doc.keywords), doc.source, doc.topic_id,
                 _dump(doc.missing_fields), paper_id, file_hash),
            )


def save_paper(document: Document) -> None:
    """完整写入一篇文献（含文献库扩展字段）。"""
    stamp = now_iso()
    document.updated_at = stamp
    if not document.created_at:
        document.created_at = stamp
    document.paper_id = document.paper_id or document.id
    document.file_hash = document.file_hash or document.pdf_sha1
    if not document.document_id and document.file_hash:
        document.document_id = f"pdf-{document.file_hash[:12]}"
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
        document.updated_at, document.last_read_at, document.deleted_at, document.source_url,
        document.analysis_basis, int(bool(document.starred)),
        document.paper_id, document.file_hash, document.document_id,
        document.report_id, document.evidence_id,
        document.fulltext_status, document.fulltext_reason,
        document.fulltext_cooldown_until, document.fulltext_source,
        document.fulltext_url, document.fulltext_attempts,
    ]
    placeholders = ",".join("?" * len(columns))
    updates = ",".join(f"{column}=excluded.{column}" for column in columns if column != "id")
    with connect() as connection:
        connection.execute(
            f"INSERT INTO documents ({','.join(columns)}) VALUES ({placeholders}) "
            f"ON CONFLICT(id) DO UPDATE SET {updates}",
            tuple(values),
        )
    # 文献入库后同步刷新智能分组归属
    apply_smart_groups(document)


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


IDENTITY_COLUMNS = {"paper_id", "file_hash", "document_id", "report_id", "evidence_id"}


def find_by_identity(column: str, value: str, include_deleted: bool = False) -> Optional[Document]:
    """按统一身份字段反查文献；列名走白名单，避免拼接外部输入。"""
    if column not in IDENTITY_COLUMNS or not value:
        return None
    needle = str(value).strip()
    if column == "file_hash":
        needle = needle.lower()
    query = f"SELECT * FROM documents WHERE {column}=?"
    params: List[Any] = [needle]
    if not include_deleted:
        query += " AND COALESCE(deleted_at,'')=''"
    query += " LIMIT 1"
    with connect() as connection:
        row = connection.execute(query, tuple(params)).fetchone()
    return _row_to_document(row) if row else None


def find_by_paper_id(paper_id: str, include_deleted: bool = False) -> Optional[Document]:
    return find_by_identity("paper_id", paper_id, include_deleted)


def find_by_file_hash(file_hash: str, include_deleted: bool = False) -> Optional[Document]:
    return find_by_identity("file_hash", file_hash, include_deleted)


def find_by_document_id(document_id: str, include_deleted: bool = False) -> Optional[Document]:
    return find_by_identity("document_id", document_id, include_deleted)


def find_by_report_id(report_id: str, include_deleted: bool = False) -> Optional[Document]:
    return find_by_identity("report_id", report_id, include_deleted)


def find_by_evidence_id(evidence_id: str, include_deleted: bool = False) -> Optional[Document]:
    return find_by_identity("evidence_id", evidence_id, include_deleted)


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
    if "pdf_sha1" in fields and "file_hash" not in fields:
        fields["file_hash"] = fields["pdf_sha1"] or ""
    if "file_hash" in fields and "document_id" not in fields:
        file_hash = str(fields["file_hash"] or "")
        fields["document_id"] = f"pdf-{file_hash[:12]}" if file_hash else ""
    fields["updated_at"] = now_iso()
    assignments = ",".join(f"{column}=?" for column in fields)
    values = list(fields.values()) + [doc_id]
    with connect() as connection:
        connection.execute(f"UPDATE documents SET {assignments} WHERE id=?", tuple(values))
    updated = get_document(doc_id)
    if updated:
        apply_smart_groups(updated)
    return updated


def touch_last_read(doc_id: str) -> None:
    """打开论文正文或精读报告时更新最近阅读时间；只写该列，不影响导入/解析/编辑状态。"""
    with connect() as connection:
        connection.execute(
            "UPDATE documents SET last_read_at=? WHERE id=?", (now_iso(), doc_id))


def set_starred(ids: Iterable[str], starred: bool) -> int:
    """批量设置收藏星标，返回实际更新的文献数（不含回收站中的记录）。"""
    ids = [doc_id for doc_id in ids if doc_id]
    if not ids:
        return 0
    marks = ",".join("?" * len(ids))
    with connect() as connection:
        cursor = connection.execute(
            f"UPDATE documents SET starred=?, updated_at=? WHERE id IN ({marks}) "
            "AND COALESCE(deleted_at,'')=''",
            (1 if starred else 0, now_iso(), *ids),
        )
    return max(0, cursor.rowcount)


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
        connection.execute(f"DELETE FROM group_members WHERE doc_id IN ({marks})", tuple(ids))
        connection.execute(f"DELETE FROM collection_members WHERE doc_id IN ({marks})", tuple(ids))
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


GAP_EXTRA_COLUMNS: Dict[str, str] = {
    "name": "TEXT DEFAULT ''",
    "summary": "TEXT DEFAULT ''",
    "progress": "TEXT DEFAULT ''",
    "unresolved": "TEXT DEFAULT ''",
    "support_evidence": "TEXT DEFAULT '[]'",
    "counter_evidence": "TEXT DEFAULT '[]'",
    "potential_direction": "TEXT DEFAULT ''",
    "evidence_level": "TEXT DEFAULT '低'",
    "human_status": "TEXT DEFAULT '待人工核验'",
    "search_scope": "TEXT DEFAULT ''",
}
GAP_COLUMNS = (
    "id", "question", "type", "topic_id", "status", "evidence_sentence",
    "source_doc_id", "source_title", "doi", "match_count", "verification_note",
    "created_at", *GAP_EXTRA_COLUMNS,
)
GAP_JSON_COLUMNS = ("support_evidence", "counter_evidence")


def _row_to_gap(row: sqlite3.Row) -> GapCandidate:
    item = dict(row)
    for key in GAP_JSON_COLUMNS:
        item[key] = _load(item.get(key), [])
    allowed = set(GapCandidate.model_fields)
    return GapCandidate(**{key: value for key, value in item.items() if key in allowed})


def save_gaps(gaps: List[GapCandidate]) -> None:
    placeholders = ",".join("?" * len(GAP_COLUMNS))
    # 首次记录时间只在插入时写入，重复保存不覆盖，便于看板统计"首次保存"。
    updates = ",".join(
        f"{column}=excluded.{column}" for column in GAP_COLUMNS
        if column not in ("id", "created_at")
    )
    with connect() as connection:
        for gap in gaps:
            if not gap.created_at:
                gap.created_at = now_iso()
            connection.execute(
                f"INSERT INTO gaps ({','.join(GAP_COLUMNS)}) VALUES ({placeholders}) "
                f"ON CONFLICT(id) DO UPDATE SET {updates}",
                (gap.id, gap.question, gap.type, gap.topic_id, gap.status,
                 gap.evidence_sentence, gap.source_doc_id, gap.source_title, gap.doi,
                 gap.match_count, gap.verification_note, gap.created_at,
                 gap.name, gap.summary, gap.progress, gap.unresolved,
                 _dump(gap.support_evidence), _dump(gap.counter_evidence),
                 gap.potential_direction, gap.evidence_level, gap.human_status,
                 gap.search_scope),
            )


def list_gaps() -> List[GapCandidate]:
    with connect() as connection:
        rows = connection.execute("SELECT * FROM gaps ORDER BY match_count DESC").fetchall()
    return [_row_to_gap(row) for row in rows]


def set_gap_status(gap_id: str, status: str, note: str = "") -> Optional[GapCandidate]:
    with connect() as connection:
        row = connection.execute("SELECT * FROM gaps WHERE id=?", (gap_id,)).fetchone()
        if not row:
            return None
        human_status = (
            "已人工核验" if status == "已核验"
            else "待复核" if status == "存在疑问"
            else "待人工核验"
        )
        connection.execute(
            "UPDATE gaps SET status=?, verification_note=?, human_status=? WHERE id=?",
            (status, note, human_status, gap_id),
        )
        updated = connection.execute("SELECT * FROM gaps WHERE id=?", (gap_id,)).fetchone()
    return _row_to_gap(updated) if updated else None


def set_meta(key: str, value: str) -> None:
    with connect() as connection:
        connection.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, value))


def get_meta(key: str, default: str = "") -> str:
    with connect() as connection:
        row = connection.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


# ---------------------------------------------------------------------------
# 回收站：删除只打删除标记，附件保留 TRASH_DAYS 天，恢复后 PDF 仍可打开
# ---------------------------------------------------------------------------

TRASH_DAYS = 30


def trash_papers(ids: Iterable[str]) -> List[Document]:
    """把文献移入回收站（软删除），返回本次实际移动的记录。"""
    ids = [doc_id for doc_id in ids if doc_id]
    if not ids:
        return []
    marks = ",".join("?" * len(ids))
    stamp = now_iso()
    with connect() as connection:
        rows = connection.execute(
            f"SELECT * FROM documents WHERE id IN ({marks}) AND COALESCE(deleted_at,'')=''",
            tuple(ids),
        ).fetchall()
        if rows:
            connection.execute(
                f"UPDATE documents SET deleted_at=?, updated_at=? WHERE id IN ({marks})",
                (stamp, stamp, *ids),
            )
    return [_row_to_document(row) for row in rows]


def restore_papers(ids: Iterable[str]) -> List[Document]:
    """从回收站恢复文献；分组/收藏关系未删除，恢复后自动生效。"""
    ids = [doc_id for doc_id in ids if doc_id]
    if not ids:
        return []
    marks = ",".join("?" * len(ids))
    stamp = now_iso()
    with connect() as connection:
        rows = connection.execute(
            f"SELECT * FROM documents WHERE id IN ({marks}) AND COALESCE(deleted_at,'')<>''",
            tuple(ids),
        ).fetchall()
        if rows:
            connection.execute(
                f"UPDATE documents SET deleted_at='', updated_at=? WHERE id IN ({marks})",
                (stamp, *ids),
            )
            rows = connection.execute(
                f"SELECT * FROM documents WHERE id IN ({marks})", tuple(ids)
            ).fetchall()
    return [_row_to_document(row) for row in rows]


def list_deleted() -> List[Document]:
    """回收站列表，最近删除的排在前面。"""
    with connect() as connection:
        rows = connection.execute(
            "SELECT * FROM documents WHERE COALESCE(deleted_at,'')<>'' "
            "ORDER BY deleted_at DESC"
        ).fetchall()
    return [_row_to_document(row) for row in rows]


def find_deleted(doc_id: str) -> Optional[Document]:
    with connect() as connection:
        row = connection.execute(
            "SELECT * FROM documents WHERE id=? AND COALESCE(deleted_at,'')<>''", (doc_id,)
        ).fetchone()
    return _row_to_document(row) if row else None


def purge_expired(days: int = TRASH_DAYS) -> List[Document]:
    """清理超过保留期的回收站记录，返回被物理删除的记录（供删除附件）。"""
    cutoff = (datetime.now().astimezone() - timedelta(days=days)).isoformat(timespec="seconds")
    with connect() as connection:
        rows = connection.execute(
            "SELECT * FROM documents WHERE COALESCE(deleted_at,'')<>'' AND deleted_at<?",
            (cutoff,),
        ).fetchall()
        if rows:
            marks = ",".join("?" * len(rows))
            connection.execute(
                f"DELETE FROM documents WHERE id IN ({marks})",
                tuple(row["id"] for row in rows),
            )
            connection.execute(
                f"DELETE FROM group_members WHERE doc_id IN ({marks})",
                tuple(row["id"] for row in rows),
            )
            connection.execute(
                f"DELETE FROM collection_members WHERE doc_id IN ({marks})",
                tuple(row["id"] for row in rows),
            )
    return [_row_to_document(row) for row in rows]


# ---------------------------------------------------------------------------
# 分组与收藏夹：结构相同，用表名参数复用实现
# ---------------------------------------------------------------------------

FOLDER_TABLES = {
    "group": ("groups", "group_members", "group_id"),
    "collection": ("collections", "collection_members", "collection_id"),
}


def _folder_tables(kind: str) -> tuple:
    if kind not in FOLDER_TABLES:
        raise ValueError(f"未知的分组类型: {kind}")
    return FOLDER_TABLES[kind]


# ---------------------------------------------------------------------------
# 智能分组：按规则自动归入文献
# ---------------------------------------------------------------------------

SMART_RULE_KEYS = ("keywords", "year_from", "year_to", "journal", "author", "analyzed")


def normalize_smart_rule(rule: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """整理智能分组规则；条件全空时返回空字典，表示仍是手动分组。"""
    if not rule or not isinstance(rule, dict):
        return {}
    keywords = rule.get("keywords") or []
    if isinstance(keywords, str):
        keywords = [part for part in keywords.replace("，", ",").split(",")]
    keywords = [str(item).strip() for item in keywords if str(item).strip()]

    def _int_or_none(value: Any) -> Optional[int]:
        if value in (None, ""):
            return None
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    analyzed = str(rule.get("analyzed") or "any")
    if analyzed not in {"any", "yes", "no"}:
        analyzed = "any"
    result: Dict[str, Any] = {
        "keywords": keywords,
        "year_from": _int_or_none(rule.get("year_from")),
        "year_to": _int_or_none(rule.get("year_to")),
        "journal": str(rule.get("journal") or "").strip(),
        "author": str(rule.get("author") or "").strip(),
        "analyzed": analyzed,
    }
    empty = (
        not keywords and result["year_from"] is None and result["year_to"] is None
        and not result["journal"] and not result["author"] and analyzed == "any"
    )
    return {} if empty else result


def smart_rule_matches(document: Document, rule: Dict[str, Any]) -> bool:
    """文献是否满足智能分组规则：所有已配置条件同时成立才算命中。"""
    if not rule:
        return False
    keywords = [str(word).lower() for word in rule.get("keywords") or []]
    if keywords:
        haystack = " ".join([
            document.title or "", document.abstract or "", document.journal or "",
            " ".join(document.keywords or []), " ".join(document.authors or []),
        ]).lower()
        if not any(word in haystack for word in keywords):
            return False
    year_from = rule.get("year_from")
    if year_from is not None and (document.year is None or document.year < int(year_from)):
        return False
    year_to = rule.get("year_to")
    if year_to is not None and (document.year is None or document.year > int(year_to)):
        return False
    journal = str(rule.get("journal") or "").strip().lower()
    if journal and journal not in (document.journal or "").lower():
        return False
    author = str(rule.get("author") or "").strip().lower()
    if author and author not in " ".join(document.authors or []).lower():
        return False
    analyzed = rule.get("analyzed", "any")
    done = document.ai_status == "已完成"
    if analyzed == "yes" and not done:
        return False
    if analyzed == "no" and done:
        return False
    return True


def smart_group_rules() -> List[tuple]:
    """取出全部智能分组及其规则。"""
    with connect() as connection:
        rows = connection.execute(
            "SELECT id, rule FROM groups WHERE COALESCE(rule,'')<>''"
        ).fetchall()
    return [(row["id"], _load(row["rule"], {})) for row in rows]


def smart_group_doc_ids(folder_id: str) -> List[str]:
    """智能分组当前命中的文献 id：实时按规则计算，不依赖成员表。"""
    with connect() as connection:
        row = connection.execute("SELECT rule FROM groups WHERE id=?", (folder_id,)).fetchone()
    if not row:
        return []
    rule = _load(row["rule"], {})
    if not rule:
        return []
    return [doc.id for doc in list_documents() if smart_rule_matches(doc, rule)]


def apply_smart_groups(document: Document) -> None:
    """文献入库或更新后刷新智能分组归属：命中则加入，不命中则移出。"""
    rules = smart_group_rules()
    if not rules:
        return
    stamp = now_iso()
    with connect() as connection:
        for folder_id, rule in rules:
            matched = smart_rule_matches(document, rule)
            exists = connection.execute(
                "SELECT 1 FROM group_members WHERE group_id=? AND doc_id=?",
                (folder_id, document.id),
            ).fetchone()
            if matched and not exists:
                connection.execute(
                    "INSERT OR IGNORE INTO group_members (group_id, doc_id, added_at) VALUES (?,?,?)",
                    (folder_id, document.id, stamp),
                )
            elif not matched and exists:
                connection.execute(
                    "DELETE FROM group_members WHERE group_id=? AND doc_id=?",
                    (folder_id, document.id),
                )


def is_smart_group(folder_id: str) -> bool:
    """判断分组是否为智能分组（带规则）。"""
    with connect() as connection:
        row = connection.execute(
            "SELECT rule FROM groups WHERE id=?", (folder_id,)
        ).fetchone()
    return bool(row and _load(row["rule"], {}))


def create_folder(kind: str, name: str, rule: Optional[Dict[str, Any]] = None) -> LibraryFolder:
    table, _, _ = _folder_tables(kind)
    name = (name or "").strip()
    if not name:
        raise ValueError("名称不能为空")
    folder_id = f"{'g' if kind == 'group' else 'c'}_{uuid4().hex[:10]}"
    stamp = now_iso()
    smart_rule = normalize_smart_rule(rule) if kind == "group" and rule else {}
    with connect() as connection:
        if smart_rule:
            connection.execute(
                "INSERT INTO groups (id, name, created_at, rule) VALUES (?,?,?,?)",
                (folder_id, name, stamp, _dump(smart_rule)),
            )
        else:
            connection.execute(
                f"INSERT INTO {table} (id, name, created_at) VALUES (?,?,?)",
                (folder_id, name, stamp),
            )
    return LibraryFolder(id=folder_id, name=name, kind=kind, created_at=stamp, count=0,
                         smart=bool(smart_rule), rule=smart_rule)


def list_folders(kind: str) -> List[LibraryFolder]:
    table, members, doc_column = _folder_tables(kind)
    rule_column = ", f.rule" if kind == "group" else ", '' AS rule"
    with connect() as connection:
        rows = connection.execute(
            f"""SELECT f.id, f.name, f.created_at{rule_column},
                       (SELECT COUNT(*) FROM {members} m
                          JOIN documents d ON d.id = m.doc_id
                         WHERE m.{doc_column} = f.id AND COALESCE(d.deleted_at,'')='') AS count
                  FROM {table} f ORDER BY f.created_at ASC"""
        ).fetchall()
    folders: List[LibraryFolder] = []
    for row in rows:
        rule = _load(row["rule"], {}) if kind == "group" else {}
        folders.append(LibraryFolder(
            id=row["id"], name=row["name"], kind=kind,
            created_at=row["created_at"] or "", count=int(row["count"] or 0),
            smart=bool(rule), rule=rule))
    if kind == "group":
        # 智能分组的文献由规则实时计算，不依赖成员表
        for folder in folders:
            if folder.smart:
                folder.count = len(smart_group_doc_ids(folder.id))
    return folders


def rename_folder(kind: str, folder_id: str, name: str,
                  rule: Optional[Dict[str, Any]] = None) -> Optional[LibraryFolder]:
    table, _, _ = _folder_tables(kind)
    name = (name or "").strip()
    if not name:
        raise ValueError("名称不能为空")
    smart_rule = normalize_smart_rule(rule) if kind == "group" and rule else None
    with connect() as connection:
        connection.execute(f"UPDATE {table} SET name=? WHERE id=?", (name, folder_id))
        if smart_rule is not None:
            connection.execute(f"UPDATE {table} SET rule=? WHERE id=?", (_dump(smart_rule), folder_id))
        columns = "id, name, created_at" + (", rule" if kind == "group" else "")
        row = connection.execute(
            f"SELECT {columns} FROM {table} WHERE id=?", (folder_id,)
        ).fetchone()
    if not row:
        return None
    rule_value = _load(row["rule"], {}) if kind == "group" and "rule" in row.keys() else {}
    return LibraryFolder(id=row["id"], name=row["name"], kind=kind,
                         created_at=row["created_at"] or "",
                         smart=bool(rule_value), rule=rule_value)


def delete_folder(kind: str, folder_id: str) -> bool:
    table, members, doc_column = _folder_tables(kind)
    with connect() as connection:
        row = connection.execute(f"SELECT id FROM {table} WHERE id=?", (folder_id,)).fetchone()
        if not row:
            return False
        connection.execute(f"DELETE FROM {members} WHERE {doc_column}=?", (folder_id,))
        connection.execute(f"DELETE FROM {table} WHERE id=?", (folder_id,))
    return True


def add_folder_docs(kind: str, folder_id: str, ids: Iterable[str]) -> int:
    _, members, doc_column = _folder_tables(kind)
    ids = [doc_id for doc_id in ids if doc_id]
    if not ids:
        return 0
    if kind == "group" and is_smart_group(folder_id):
        raise ValueError("智能分组由规则自动归入，不支持手动添加文献")
    stamp = now_iso()
    added = 0
    with connect() as connection:
        exists = connection.execute(
            f"SELECT id FROM {FOLDER_TABLES[kind][0]} WHERE id=?", (folder_id,)
        ).fetchone()
        if not exists:
            return 0
        for doc_id in ids:
            cursor = connection.execute(
                f"INSERT OR IGNORE INTO {members} ({doc_column}, doc_id, added_at) VALUES (?,?,?)",
                (folder_id, doc_id, stamp),
            )
            added += cursor.rowcount
    return added


def remove_folder_docs(kind: str, folder_id: str, ids: Iterable[str]) -> int:
    _, members, doc_column = _folder_tables(kind)
    ids = [doc_id for doc_id in ids if doc_id]
    if not ids:
        return 0
    if kind == "group" and is_smart_group(folder_id):
        raise ValueError("智能分组由规则自动归入，不支持手动移除文献")
    marks = ",".join("?" * len(ids))
    with connect() as connection:
        cursor = connection.execute(
            f"DELETE FROM {members} WHERE {doc_column}=? AND doc_id IN ({marks})",
            (folder_id, *ids),
        )
        removed = cursor.rowcount
    return removed


def list_folder_doc_ids(kind: str, folder_id: str) -> List[str]:
    _, members, doc_column = _folder_tables(kind)
    if kind == "group" and is_smart_group(folder_id):
        return smart_group_doc_ids(folder_id)
    with connect() as connection:
        rows = connection.execute(
            f"SELECT doc_id FROM {members} WHERE {doc_column}=? ORDER BY added_at ASC",
            (folder_id,),
        ).fetchall()
    return [row["doc_id"] for row in rows]


def membership_map() -> Dict[str, Dict[str, List[Dict[str, str]]]]:
    """一次取出全部归属关系，避免列表接口逐条查询。"""
    result: Dict[str, Dict[str, List[Dict[str, str]]]] = {}
    with connect() as connection:
        rows = connection.execute(
            "SELECT m.doc_id, g.id, g.name FROM group_members m "
            "JOIN groups g ON g.id = m.group_id"
        ).fetchall()
        for row in rows:
            item = result.setdefault(row["doc_id"], {"groups": [], "collections": []})
            item["groups"].append({"id": row["id"], "name": row["name"]})
        rows = connection.execute(
            "SELECT m.doc_id, c.id, c.name FROM collection_members m "
            "JOIN collections c ON c.id = m.collection_id"
        ).fetchall()
        for row in rows:
            item = result.setdefault(row["doc_id"], {"groups": [], "collections": []})
            item["collections"].append({"id": row["id"], "name": row["name"]})
    return result


# ---------------------------------------------------------------------------
# 项目：把聊天、文件与自定义指令集中保存的工作区
# ---------------------------------------------------------------------------

PROJECT_MEMORY_MODES = ("default", "project_only")


def _normalize_project_icon(value: Any) -> str:
    icon = (value or "").strip()
    return icon if icon in PROJECT_ICONS else "folder"


def _normalize_project_color(value: Any) -> str:
    color = (value or "").strip()
    return color if color in PROJECT_COLORS else ""


def list_projects() -> List[Dict[str, Any]]:
    """项目列表：置顶优先，其余按创建时间倒序。"""
    with connect() as connection:
        rows = connection.execute(
            "SELECT id, name, memory_mode, created_at, pinned, description, icon, color "
            "FROM projects ORDER BY pinned DESC, created_at DESC, id DESC"
        ).fetchall()
    return [
        {
            "id": row["id"],
            "name": row["name"],
            "memory_mode": row["memory_mode"] or "default",
            "created_at": row["created_at"] or "",
            "pinned": bool(row["pinned"]),
            "description": row["description"] or "",
            "icon": _normalize_project_icon(row["icon"] if "icon" in row.keys() else ""),
            "color": _normalize_project_color(row["color"] if "color" in row.keys() else ""),
        }
        for row in rows
    ]


def create_project(name: str, memory_mode: str = "default",
                   description: str = "", icon: str = "folder",
                   color: str = "") -> Dict[str, Any]:
    """新建项目；记忆模式只接受 default（默认记忆）与 project_only（仅限项目的记忆）。"""
    name = (name or "").strip()
    if not name:
        raise ValueError("项目名称不能为空")
    mode = (memory_mode or "default").strip()
    if mode not in PROJECT_MEMORY_MODES:
        raise ValueError(f"未知的记忆模式：{memory_mode}")
    project_id = f"p_{uuid4().hex[:10]}"
    stamp = now_iso()
    intro = (description or "").strip()
    project_icon = _normalize_project_icon(icon)
    project_color = _normalize_project_color(color)
    with connect() as connection:
        connection.execute(
            "INSERT INTO projects (id, name, memory_mode, created_at, description, icon, color) "
            "VALUES (?,?,?,?,?,?,?)",
            (project_id, name, mode, stamp, intro, project_icon, project_color),
        )
    return {"id": project_id, "name": name, "memory_mode": mode,
            "created_at": stamp, "pinned": False, "description": intro,
            "icon": project_icon, "color": project_color}


def update_project(project_id: str, *, name: Optional[str] = None,
                   description: Optional[str] = None,
                   pinned: Optional[bool] = None,
                   icon: Optional[str] = None,
                   color: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """更新项目名称、简介、置顶状态或图标/颜色；未提供的字段保持原值。"""
    fields: Dict[str, Any] = {}
    if name is not None:
        trimmed = name.strip()
        if not trimmed:
            raise ValueError("项目名称不能为空")
        fields["name"] = trimmed
    if description is not None:
        fields["description"] = description.strip()
    if pinned is not None:
        fields["pinned"] = 1 if pinned else 0
    if icon is not None:
        fields["icon"] = _normalize_project_icon(icon)
    if color is not None:
        fields["color"] = _normalize_project_color(color)
    if not fields:
        return get_project(project_id)
    assignments = ", ".join(f"{key}=?" for key in fields)
    with connect() as connection:
        cursor = connection.execute(
            f"UPDATE projects SET {assignments} WHERE id=?",
            (*fields.values(), project_id),
        )
        if cursor.rowcount == 0:
            return None
    return get_project(project_id)


def get_project(project_id: str) -> Optional[Dict[str, Any]]:
    """读取单个项目；不存在时返回 None。"""
    with connect() as connection:
        row = connection.execute(
            "SELECT id, name, memory_mode, created_at, pinned, description, icon, color "
            "FROM projects WHERE id=?", (project_id,)
        ).fetchone()
    if not row:
        return None
    return {
        "id": row["id"],
        "name": row["name"],
        "memory_mode": row["memory_mode"] or "default",
        "created_at": row["created_at"] or "",
        "pinned": bool(row["pinned"]),
        "description": row["description"] or "",
        "icon": _normalize_project_icon(row["icon"] if "icon" in row.keys() else ""),
        "color": _normalize_project_color(row["color"] if "color" in row.keys() else ""),
    }


def delete_project(project_id: str) -> bool:
    with connect() as connection:
        cursor = connection.execute("DELETE FROM projects WHERE id=?", (project_id,))
    return cursor.rowcount > 0


# ---------------------------------------------------------------------------
# 使用事件与数据看板
# ---------------------------------------------------------------------------

EVENT_KINDS = ("import", "upload", "ai_chat", "ai_analysis", "gap_saved", "page_active")


def record_event(kind: str, doc_id: str = "", amount: float = 1.0) -> None:
    """记录一次使用事件；未知类型直接忽略，避免脏数据。"""
    if kind not in EVENT_KINDS:
        return
    with connect() as connection:
        connection.execute(
            "INSERT INTO events (kind, doc_id, amount, created_at) VALUES (?,?,?,?)",
            (kind, doc_id or "", float(amount or 0), now_iso()),
        )


def count_events(kind: str, since: str = "") -> int:
    query = "SELECT COUNT(*) AS n FROM events WHERE kind=?"
    params: List[Any] = [kind]
    if since:
        query += " AND created_at>=?"
        params.append(since)
    with connect() as connection:
        row = connection.execute(query, tuple(params)).fetchone()
    return int(row["n"] or 0)


def sum_events(kind: str, since: str = "") -> float:
    query = "SELECT COALESCE(SUM(amount),0) AS total FROM events WHERE kind=?"
    params: List[Any] = [kind]
    if since:
        query += " AND created_at>=?"
        params.append(since)
    with connect() as connection:
        row = connection.execute(query, tuple(params)).fetchone()
    return float(row["total"] or 0)


def _count_documents(query: str, params: tuple = ()) -> int:
    with connect() as connection:
        row = connection.execute(query, params).fetchone()
    return int(row["n"] or 0)


def analytics_summary(days: int = 7) -> Dict[str, Any]:
    """按自然日生成近 N 天指标，缺少数据的日期补 0，便于前端直接画图。"""
    days = max(1, min(int(days or 7), 90))
    today = date.today()
    start_day = today - timedelta(days=days - 1)
    since = start_day.isoformat()

    trend_map: Dict[str, Dict[str, float]] = {
        (start_day + timedelta(days=offset)).isoformat(): {
            "documents": 0, "imports": 0, "chats": 0, "active_seconds": 0.0,
        }
        for offset in range(days)
    }

    with connect() as connection:
        doc_rows = connection.execute(
            "SELECT substr(created_at,1,10) AS day, COUNT(*) AS n FROM documents "
            "WHERE COALESCE(deleted_at,'')='' AND created_at>=? GROUP BY day",
            (since,),
        ).fetchall()
        event_rows = connection.execute(
            "SELECT substr(created_at,1,10) AS day, kind, COUNT(*) AS n, "
            "COALESCE(SUM(amount),0) AS total FROM events "
            "WHERE created_at>=? GROUP BY day, kind",
            (since,),
        ).fetchall()

    for row in doc_rows:
        if row["day"] in trend_map:
            trend_map[row["day"]]["documents"] = int(row["n"] or 0)
    for row in event_rows:
        bucket = trend_map.get(row["day"])
        if bucket is None:
            continue
        if row["kind"] == "import":
            bucket["imports"] = int(row["n"] or 0)
        elif row["kind"] == "ai_chat":
            bucket["chats"] = int(row["n"] or 0)
        elif row["kind"] == "page_active":
            bucket["active_seconds"] = round(float(row["total"] or 0), 1)

    trend = [dict(day=key, **value) for key, value in sorted(trend_map.items())]
    active_seconds = round(sum(item["active_seconds"] for item in trend), 1)

    totals = {
        "documents": _count_documents(
            "SELECT COUNT(*) AS n FROM documents WHERE COALESCE(deleted_at,'')=''"),
        "documents_with_pdf": _count_documents(
            "SELECT COUNT(*) AS n FROM documents WHERE COALESCE(deleted_at,'')='' "
            "AND COALESCE(pdf_path,'')<>''"),
        "documents_analyzed": _count_documents(
            "SELECT COUNT(*) AS n FROM documents WHERE COALESCE(deleted_at,'')='' "
            "AND COALESCE(ai_status,'')='已完成'"),
        "documents_trashed": _count_documents(
            "SELECT COUNT(*) AS n FROM documents WHERE COALESCE(deleted_at,'')<>''"),
        "documents_starred": _count_documents(
            "SELECT COUNT(*) AS n FROM documents WHERE COALESCE(deleted_at,'')='' AND starred=1"),
        "gaps": _count_documents("SELECT COUNT(*) AS n FROM gaps"),
        "gaps_pending": _count_documents(
            "SELECT COUNT(*) AS n FROM gaps WHERE status='待核验'"),
        "groups": _count_documents("SELECT COUNT(*) AS n FROM groups"),
        "collections": _count_documents("SELECT COUNT(*) AS n FROM collections"),
    }

    metrics = {
        "documents_new": sum(item["documents"] for item in trend),
        "imports": count_events("import", since),
        "uploads": count_events("upload", since),
        "ai_chats": count_events("ai_chat", since),
        "ai_analyses": count_events("ai_analysis", since),
        "gaps_saved": count_events("gap_saved", since),
        "active_seconds": active_seconds,
        "active_minutes": round(active_seconds / 60, 1),
    }

    return {
        "days": days,
        "start": since,
        "end": today.isoformat(),
        "metrics": metrics,
        "totals": totals,
        "trend": trend,
    }
