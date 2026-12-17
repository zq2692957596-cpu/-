"""本地账号鉴权：SQLite users 表 + PBKDF2 密码哈希 + 会话令牌。

沿用 store 的数据库连接与增量迁移方式；不引入额外依赖。
会话令牌保存在 SQLite，重启后仍有效；退出登录即删除令牌。
"""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import sqlite3
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from fastapi import Depends, Header, HTTPException

from . import store

SESSION_DAYS = 30
_PBKDF2_ROUNDS = 200_000

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
"""


def init() -> None:
    with store.connect() as connection:
        connection.executescript(SCHEMA)


def _hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${_PBKDF2_ROUNDS}${salt.hex()}${digest.hex()}"


def _verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, rounds, salt_hex, digest_hex = encoded.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                                     bytes.fromhex(salt_hex), int(rounds))
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def _clean_sessions(connection: sqlite3.Connection) -> None:
    connection.execute("DELETE FROM sessions WHERE expires_at < ?", (store.now_iso(),))


def register(username: str, password: str, display_name: str = "") -> Dict[str, Any]:
    name = username.strip().lower()
    if len(name) < 3 or len(name) > 32:
        raise HTTPException(400, "账号需为 3–32 个字符")
    if len(password) < 8 or len(password) > 128:
        raise HTTPException(400, "密码需为 8–128 个字符")
    init()
    with store.connect() as connection:
        if connection.execute("SELECT 1 FROM users WHERE username = ?", (name,)).fetchone():
            raise HTTPException(409, "账号已存在")
        user_id = secrets.token_hex(12)
        connection.execute(
            "INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?,?,?,?,?)",
            (user_id, name, display_name.strip() or name, _hash_password(password), store.now_iso()),
        )
    return {"id": user_id, "username": name, "display_name": display_name.strip() or name}


def login(username: str, password: str) -> Dict[str, Any]:
    init()
    with store.connect() as connection:
        row = connection.execute(
            "SELECT id, username, display_name, password_hash FROM users WHERE username = ?",
            (username.strip().lower(),),
        ).fetchone()
        if not row or not _verify_password(password, row["password_hash"]):
            raise HTTPException(401, "账号或密码错误")
        _clean_sessions(connection)
        token = secrets.token_urlsafe(36)
        now = datetime.now().astimezone()
        connection.execute(
            "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)",
            (token, row["id"], now.isoformat(timespec="seconds"),
             (now + timedelta(days=SESSION_DAYS)).isoformat(timespec="seconds")),
        )
    return {"token": token, "user": {"id": row["id"], "username": row["username"],
                                     "display_name": row["display_name"]}}


def logout(token: str) -> None:
    with store.connect() as connection:
        connection.execute("DELETE FROM sessions WHERE token = ?", (token,))


def current_user(token: Optional[str]) -> Optional[Dict[str, Any]]:
    if not token:
        return None
    init()
    with store.connect() as connection:
        _clean_sessions(connection)
        row = connection.execute(
            "SELECT u.id, u.username, u.display_name, s.expires_at FROM sessions s "
            "JOIN users u ON u.id = s.user_id WHERE s.token = ?", (token,),
        ).fetchone()
    return dict(row) if row else None


def require_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    """受保护接口的鉴权依赖；仅接受 Bearer <token>。"""
    token = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else None
    user = current_user(token)
    if not user:
        raise HTTPException(401, "请先登录")
    return user


def require_login_if_enforced(authorization: Optional[str] = Header(default=None)) -> Optional[Dict[str, Any]]:
    """K04_REQUIRE_LOGIN=1 时要求 Bearer token；默认放行以兼容离线测试与旧部署。"""
    if os.getenv("K04_REQUIRE_LOGIN", "0") != "1":
        return None
    token = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else None
    user = current_user(token)
    if not user:
        raise HTTPException(401, "请先登录后再执行此操作")
    return user


def update_profile(token: str, display_name: str) -> Dict[str, Any]:
    user = current_user(token)
    if not user:
        raise HTTPException(401, "请先登录")
    name = display_name.strip()
    if not name or len(name) > 40:
        raise HTTPException(400, "昵称需为 1–40 个字符")
    with store.connect() as connection:
        connection.execute("UPDATE users SET display_name = ? WHERE id = ?", (name, user["id"]))
    return {"id": user["id"], "username": user["username"], "display_name": name}
