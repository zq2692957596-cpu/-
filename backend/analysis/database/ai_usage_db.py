"""DeepSeek 调用预算账本：预占、结算、汇总与明细。"""
from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, Iterator, List, Optional

from .. import config

SCALE = Decimal("1000000")


def now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def to_micro(value: Decimal) -> int:
    return int((Decimal(value) * SCALE).quantize(Decimal("1")))


def from_micro(value: Optional[int]) -> Decimal:
    return (Decimal(value or 0) / SCALE).quantize(Decimal("0.000001"))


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
            """CREATE TABLE IF NOT EXISTS ai_usage_records (
                   id TEXT PRIMARY KEY,
                   task_type TEXT NOT NULL,
                   model TEXT NOT NULL,
                   status TEXT NOT NULL DEFAULT 'reserved',
                   estimated_cost_micro INTEGER DEFAULT 0,
                   actual_cost_micro INTEGER DEFAULT 0,
                   prompt_tokens INTEGER DEFAULT 0,
                   completion_tokens INTEGER DEFAULT 0,
                   note TEXT DEFAULT '',
                   created_at TEXT NOT NULL,
                   finished_at TEXT DEFAULT ''
               )"""
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage_records(created_at)"
        )


def reserve_budget(task_type: str, model: str, estimated_cost: Decimal) -> Dict[str, Any]:
    init()
    record_id = f"u_{uuid.uuid4().hex[:12]}"
    with connect() as connection:
        connection.execute(
            """INSERT INTO ai_usage_records
                   (id, task_type, model, status, estimated_cost_micro, created_at)
               VALUES (?,?,?,'reserved',?,?)""",
            (record_id, task_type, model, to_micro(estimated_cost), now()),
        )
    return {"id": record_id, "estimated_cost": from_micro(to_micro(estimated_cost))}


def finish_usage(record_id: str, *, actual_cost: Decimal,
                  prompt_tokens: int = 0, completion_tokens: int = 0) -> None:
    with connect() as connection:
        connection.execute(
            """UPDATE ai_usage_records
                  SET status='finished', actual_cost_micro=?, prompt_tokens=?,
                      completion_tokens=?, finished_at=?
                WHERE id=?""",
            (to_micro(actual_cost), prompt_tokens, completion_tokens, now(), record_id),
        )


def mark_unknown(record_id: str, message: str) -> None:
    with connect() as connection:
        connection.execute(
            "UPDATE ai_usage_records SET status='unknown', note=? WHERE id=?",
            (str(message)[:300], record_id),
        )


def get_usage_summary() -> Dict[str, Any]:
    init()
    with connect() as connection:
        rows = connection.execute(
            "SELECT status, estimated_cost_micro, actual_cost_micro FROM ai_usage_records"
        ).fetchall()
    spent = sum((to_micro_safe(row["actual_cost_micro"]) for row in rows
                 if row["status"] == "finished"), 0)
    reserved = sum((to_micro_safe(row["estimated_cost_micro"]) for row in rows
                    if row["status"] == "reserved"), 0)
    unknown = sum(1 for row in rows if row["status"] == "unknown")
    return {
        "calls": len(rows),
        "spent_cny": float(from_micro(spent)),
        "reserved_cny": float(from_micro(reserved)),
        "unknown_calls": unknown,
    }


def to_micro_safe(value: Optional[int]) -> int:
    return int(value or 0)


def list_ai_usage_records(limit: int = 20) -> List[Dict[str, Any]]:
    init()
    with connect() as connection:
        rows = connection.execute(
            "SELECT * FROM ai_usage_records ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return [dict(row) for row in rows]
