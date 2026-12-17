"""单篇分析任务状态：本地 JSON 检查点，可回查但不伪造进度。"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Dict, Optional

from . import config


def job_id(document_id: str, file_id: str = "", model: str = "") -> str:
    seed = f"{document_id}|{file_id}|{model}".encode("utf-8")
    return "job-" + hashlib.sha256(seed).hexdigest()[:16]


def task_path(identifier: str) -> Path:
    config.TASK_DIR.mkdir(parents=True, exist_ok=True)
    return config.TASK_DIR / f"{identifier}.json"


def save_task(identifier: str, state: Dict[str, Any]) -> Path:
    path = task_path(identifier)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)
    return path


def read_task(identifier: str) -> Optional[Dict[str, Any]]:
    path = task_path(identifier)
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
