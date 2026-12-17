"""DeepSeek 调用适配层：复用 backend.ai.chat，不重复实现 HTTP 请求。"""
from __future__ import annotations

from typing import Any, Dict

from .. import ai
from .ai_budget_service import calculate_cost, check_and_reserve
from .database.ai_usage_db import finish_usage, mark_unknown


class DeepSeekError(RuntimeError):
    pass


def call_deepseek(system_prompt: str, user_prompt: str, task_type: str = "general",
                  model: str | None = None, max_tokens: int = 2000,
                  json_mode: bool = False, authorized: bool = False) -> Dict[str, Any]:
    if authorized is not True:
        raise PermissionError("尚未授权向 DeepSeek 发送论文内容")
    config = ai.load_config()
    selected = model or config.model
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    reservation = check_and_reserve(task_type, selected, messages, max_tokens)
    try:
        result = ai.chat(user_prompt, system_prompt, json_mode=json_mode, model=selected)
    except Exception as exc:
        mark_unknown(reservation["id"], str(exc))
        if isinstance(exc, ai.AICallError):
            raise DeepSeekError(str(exc)) from exc
        raise

    prompt_tokens = int(getattr(result, "prompt_tokens", 0) or 0)
    completion_tokens = int(getattr(result, "completion_tokens", 0) or 0)
    cost = calculate_cost(selected, prompt_tokens, completion_tokens)
    finish_usage(reservation["id"], actual_cost=cost,
                 prompt_tokens=prompt_tokens, completion_tokens=completion_tokens)
    return {
        "content": result.content,
        "model": getattr(result, "model", selected),
        "usage": {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "cost_cny": float(cost),
        },
        "record_id": reservation["id"],
    }
