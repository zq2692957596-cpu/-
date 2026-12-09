"""通用工具：时间、哈希、文本、JSON、密码学。"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List

try:
    from argon2 import PasswordHasher
    from argon2.exceptions import VerifyMismatchError
    _ARGON2 = PasswordHasher()
except ImportError:  # 降级：PBKDF2-HMAC-SHA256（安全性低于 Argon2id）
    _ARGON2 = None


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def sha256_file(path: str | Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def normalize_doi(doi: str) -> str:
    value = (doi or "").strip().lower()
    value = re.sub(r"^https?://(dx\.)?doi\.org/", "", value)
    return value.rstrip("/.")


def safe_filename(name: str, max_len: int = 120) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", name).strip(" ._")
    return (cleaned[:max_len] or "untitled")


def tokenize(text: str) -> List[str]:
    """中英文混合分词：英文按词，中文按 2-4 字词，供聚类与相关度使用。"""
    if not text:
        return []
    normalized = unicodedata.normalize("NFKC", text).lower()
    english = re.findall(r"[a-z][a-z0-9-]{1,}", normalized)
    chinese = re.findall(r"[\u4e00-\u9fff]+", normalized)
    grams: List[str] = []
    for segment in chinese:
        for size in (2, 3, 4):
            grams.extend(segment[i:i + size] for i in range(len(segment) - size + 1))
    return english + grams


def strip_json_fence(text: str) -> str:
    cleaned = (text or "").strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def parse_json_loose(text: str) -> Any:
    """从模型输出中提取 JSON；失败时抛出 ValueError，由调用方降级处理。"""
    cleaned = strip_json_fence(text)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        match = re.search(r"[\[{].*[\]}]", cleaned, flags=re.DOTALL)
        if not match:
            raise ValueError("模型输出中未找到 JSON 对象或数组")
        return json.loads(match.group(0))


def to_dict(obj: Any) -> Any:
    """dataclass -> dict，递归处理。"""
    if hasattr(obj, "__dataclass_fields__"):
        return {key: to_dict(value) for key, value in vars(obj).items()}
    if isinstance(obj, dict):
        return {key: to_dict(value) for key, value in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [to_dict(item) for item in obj]
    if isinstance(obj, Path):
        return str(obj)
    return obj


def deduplicate(items: Iterable[str]) -> List[str]:
    seen: set[str] = set()
    result: List[str] = []
    for item in items:
        if item and item not in seen:
            seen.add(item)
            result.append(item)
    return result


def truncate(text: str, limit: int = 400) -> str:
    return text if len(text) <= limit else text[:limit] + "…"


def hash_password(password: str) -> str:
    if _ARGON2 is not None:
        return "argon2id$" + _ARGON2.hash(password)
    salt = secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
    return "pbkdf2$" + base64.b64encode(salt + derived).decode()


def verify_password(password: str, stored: str) -> bool:
    try:
        if stored.startswith("argon2id$") and _ARGON2 is not None:
            return _ARGON2.verify(stored[len("argon2id$"):], password)
        if stored.startswith("pbkdf2$"):
            raw = base64.b64decode(stored[len("pbkdf2$"):])
            salt, expected = raw[:16], raw[16:]
            derived = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
            return hmac.compare_digest(derived, expected)
    except Exception:
        return False
    return False


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def summarize_evidence(evidence: List[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for item in evidence[:3]:
        locator = item.get("locator") or item.get("page") or "位置未标注"
        quote = truncate(str(item.get("quote", "")), 120)
        parts.append(f"{locator}: {quote}")
    return " | ".join(parts) if parts else "无可定位原文证据"
