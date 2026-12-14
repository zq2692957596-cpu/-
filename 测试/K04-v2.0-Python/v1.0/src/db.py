"""SQLite 持久化层：账号、文献、解读、分析产物、任务与日志。"""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from .models import GapCandidate, KnowledgeCard, Paper, TaskRecord
from .utils import now_iso, to_dict


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS papers (
    paper_id TEXT PRIMARY KEY,
    doi TEXT, openalex_id TEXT, title TEXT NOT NULL,
    authors TEXT, year INTEGER, journal TEXT, keywords TEXT,
    abstract TEXT, abstract_translation TEXT, summary TEXT, evidence TEXT,
    tags TEXT, status TEXT, file_hash TEXT, pdf_path TEXT, source_url TEXT,
    theme TEXT, relevance_label TEXT, relevance_score REAL, version TEXT,
    created_at TEXT, updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_papers_doi ON papers(doi) WHERE doi IS NOT NULL AND doi <> '';
CREATE INDEX IF NOT EXISTS idx_papers_theme ON papers(theme);
CREATE TABLE IF NOT EXISTS interpretations (
    paper_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS artifacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL, topic TEXT, payload TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS gaps (
    gap_id TEXT PRIMARY KEY, topic TEXT, payload TEXT NOT NULL,
    human_status TEXT NOT NULL, priority_score REAL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS knowledge_cards (
    card_id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY, module TEXT, user_id TEXT, status TEXT,
    detail TEXT, started_at TEXT, finished_at TEXT, error TEXT
);
CREATE TABLE IF NOT EXISTS event_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, module TEXT, user_anon TEXT,
    started_at TEXT, finished_at TEXT, status TEXT, error TEXT,
    cost REAL, detail TEXT
);
CREATE TABLE IF NOT EXISTS search_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, query TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS budget (
    id INTEGER PRIMARY KEY CHECK(id = 1), reserved REAL NOT NULL, spent REAL NOT NULL
);
INSERT OR IGNORE INTO budget(id, reserved, spent) VALUES (1, 0.0, 0.0);
"""


def _dump(value: Any) -> str:
    return json.dumps(to_dict(value), ensure_ascii=False)


def _load(value: Optional[str], default: Any) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return default


class Database:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        """每次操作独立连接并显式关闭，避免 Windows 下数据库文件被占用。"""
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def init_schema(self) -> None:
        with self.connect() as connection:
            connection.executescript(SCHEMA)

    # ---------- 账号 ----------
    def create_user(self, username: str, password_hash: str, role: str = "user") -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT OR REPLACE INTO users(username, password_hash, role, created_at) VALUES (?,?,?,?)",
                (username, password_hash, role, now_iso()),
            )

    def get_user(self, username: str) -> Optional[Dict[str, Any]]:
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        return dict(row) if row else None

    def list_users(self) -> List[Dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute("SELECT username, role, created_at FROM users ORDER BY username").fetchall()
        return [dict(row) for row in rows]

    # ---------- 文献 ----------
    def upsert_paper(self, paper: Paper) -> None:
        data = to_dict(paper)
        data["updated_at"] = now_iso()
        for key in ("authors", "keywords", "evidence", "tags", "summary"):
            data[key] = _dump(data[key])
        columns = ", ".join(data.keys())
        placeholders = ", ".join("?" for _ in data)
        updates = ", ".join(f"{key}=excluded.{key}" for key in data if key != "paper_id")
        with self.connect() as connection:
            connection.execute(
                f"INSERT INTO papers({columns}) VALUES ({placeholders}) "
                f"ON CONFLICT(paper_id) DO UPDATE SET {updates}",
                tuple(data[key] for key in data),
            )

    @staticmethod
    def _row_to_paper(row: sqlite3.Row) -> Paper:
        item = dict(row)
        for key in ("authors", "keywords", "evidence", "tags", "summary"):
            item[key] = _load(item.get(key), [] if key != "summary" else {})
        return Paper(**item)

    def get_paper(self, paper_id: str) -> Optional[Paper]:
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM papers WHERE paper_id=?", (paper_id,)).fetchone()
        return self._row_to_paper(row) if row else None

    def list_papers(self, theme: str | None = None, status: str | None = None, limit: int = 500) -> List[Paper]:
        clauses, params = [], []
        if theme:
            clauses.append("theme=?")
            params.append(theme)
        if status:
            clauses.append("status=?")
            params.append(status)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(limit)
        with self.connect() as connection:
            rows = connection.execute(
                f"SELECT * FROM papers {where} ORDER BY year DESC, created_at DESC LIMIT ?", params
            ).fetchall()
        return [self._row_to_paper(row) for row in rows]

    def delete_paper(self, paper_id: str) -> None:
        with self.connect() as connection:
            connection.execute("DELETE FROM papers WHERE paper_id=?", (paper_id,))
            connection.execute("DELETE FROM interpretations WHERE paper_id=?", (paper_id,))

    # ---------- 解读与分析产物 ----------
    def save_interpretation(self, payload: Dict[str, Any]) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO interpretations(paper_id, payload, updated_at) VALUES (?,?,?) "
                "ON CONFLICT(paper_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at",
                (payload["paper_id"], _dump(payload), now_iso()),
            )

    def get_interpretation(self, paper_id: str) -> Optional[Dict[str, Any]]:
        with self.connect() as connection:
            row = connection.execute("SELECT payload FROM interpretations WHERE paper_id=?", (paper_id,)).fetchone()
        return _load(row["payload"], None) if row else None

    def save_artifact(self, kind: str, topic: str, payload: Any) -> int:
        with self.connect() as connection:
            cursor = connection.execute(
                "INSERT INTO artifacts(kind, topic, payload, created_at) VALUES (?,?,?,?)",
                (kind, topic, _dump(payload), now_iso()),
            )
            return int(cursor.lastrowid)

    def list_artifacts(self, kind: str, topic: str | None = None, limit: int = 20) -> List[Dict[str, Any]]:
        clauses, params = ["kind=?"], [kind]
        if topic:
            clauses.append("topic=?")
            params.append(topic)
        params.append(limit)
        with self.connect() as connection:
            rows = connection.execute(
                f"SELECT id, topic, payload, created_at FROM artifacts WHERE {' AND '.join(clauses)} "
                "ORDER BY id DESC LIMIT ?", params
            ).fetchall()
        return [{"id": row["id"], "topic": row["topic"], "created_at": row["created_at"],
                 "payload": _load(row["payload"], None)} for row in rows]

    # ---------- 研究空白 ----------
    def save_gaps(self, topic: str, gaps: List[GapCandidate]) -> None:
        with self.connect() as connection:
            for gap in gaps:
                connection.execute(
                    "INSERT INTO gaps(gap_id, topic, payload, human_status, priority_score, updated_at) "
                    "VALUES (?,?,?,?,?,?) ON CONFLICT(gap_id) DO UPDATE SET "
                    "payload=excluded.payload, human_status=excluded.human_status, "
                    "priority_score=excluded.priority_score, updated_at=excluded.updated_at",
                    (gap.gap_id, topic, _dump(gap), gap.human_status, gap.priority_score, now_iso()),
                )

    def list_gaps(self, topic: str | None = None) -> List[GapCandidate]:
        clauses, params = [], []
        if topic:
            clauses.append("topic=?")
            params.append(topic)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self.connect() as connection:
            rows = connection.execute(
                f"SELECT payload FROM gaps {where} ORDER BY priority_score DESC", params
            ).fetchall()
        return [GapCandidate(**_load(row["payload"], {})) for row in rows if _load(row["payload"], None)]

    def set_gap_status(self, gap_id: str, status: str) -> None:
        with self.connect() as connection:
            row = connection.execute("SELECT payload FROM gaps WHERE gap_id=?", (gap_id,)).fetchone()
            if not row:
                return
            gap = _load(row["payload"], None)
            if not gap:
                return
            gap["human_status"] = status
            gap.setdefault("history", []).append({"action": "核验状态变更", "status": status, "at": now_iso()})
            connection.execute(
                "UPDATE gaps SET payload=?, human_status=?, updated_at=? WHERE gap_id=?",
                (_dump(gap), status, now_iso(), gap_id),
            )

    # ---------- 知识卡 ----------
    def save_card(self, card: KnowledgeCard) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO knowledge_cards(card_id, payload, created_at) VALUES (?,?,?) "
                "ON CONFLICT(card_id) DO UPDATE SET payload=excluded.payload",
                (card.card_id, _dump(card), now_iso()),
            )

    def list_cards(self, limit: int = 500) -> List[KnowledgeCard]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT payload FROM knowledge_cards ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [KnowledgeCard(**_load(row["payload"], {})) for row in rows if _load(row["payload"], None)]

    def delete_card(self, card_id: str) -> None:
        with self.connect() as connection:
            connection.execute("DELETE FROM knowledge_cards WHERE card_id=?", (card_id,))

    # ---------- 任务、日志、预算 ----------
    def create_task(self, task: TaskRecord) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT OR IGNORE INTO tasks(task_id, module, user_id, status, detail, started_at) VALUES (?,?,?,?,?,?)",
                (task.task_id, task.module, task.user_id, task.status, task.detail, task.started_at),
            )

    def finish_task(self, task_id: str, status: str, error: str = "") -> None:
        with self.connect() as connection:
            connection.execute(
                "UPDATE tasks SET status=?, finished_at=?, error=? WHERE task_id=?",
                (status, now_iso(), error, task_id),
            )

    def get_task(self, task_id: str) -> Optional[TaskRecord]:
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM tasks WHERE task_id=?", (task_id,)).fetchone()
        return TaskRecord(**dict(row)) if row else None

    def log_event(self, module: str, user_anon: str, status: str, started_at: str,
                  cost: float = 0.0, error: str = "", detail: str = "") -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO event_logs(module, user_anon, started_at, finished_at, status, error, cost, detail) "
                "VALUES (?,?,?,?,?,?,?,?)",
                (module, user_anon, started_at, now_iso(), status, error, cost, detail),
            )

    def budget_state(self) -> Dict[str, float]:
        with self.connect() as connection:
            row = connection.execute("SELECT reserved, spent FROM budget WHERE id=1").fetchone()
        return {"reserved": float(row["reserved"]), "spent": float(row["spent"])}

    def reserve_with_limit(self, amount: float, limit: float) -> bool:
        """按上限预留额度；amount <= 0 表示费用未知，放行但仍记录实际费用。"""
        if amount <= 0:
            return True
        with self.connect() as connection:
            row = connection.execute("SELECT reserved, spent FROM budget WHERE id=1").fetchone()
            if float(row["spent"]) + float(row["reserved"]) + amount > limit:
                return False
            connection.execute("UPDATE budget SET reserved=reserved+? WHERE id=1", (amount,))
        return True

    def settle_budget(self, reserved: float, actual: float) -> None:
        with self.connect() as connection:
            connection.execute(
                "UPDATE budget SET reserved=MAX(0, reserved-?), spent=spent+? WHERE id=1",
                (reserved, actual),
            )

    def save_search(self, query: Dict[str, Any]) -> None:
        with self.connect() as connection:
            connection.execute(
                "INSERT INTO search_snapshots(query, created_at) VALUES (?,?)", (_dump(query), now_iso())
            )

    def list_searches(self, limit: int = 20) -> List[Dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT id, query, created_at FROM search_snapshots ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        return [{"id": row["id"], "created_at": row["created_at"], "query": _load(row["query"], {})}
                for row in rows]
