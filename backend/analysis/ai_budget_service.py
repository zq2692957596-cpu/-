"""费用估算与预算预占；价格沿用第三位队员配置，调用仍走 backend.ai。"""
from __future__ import annotations

from decimal import Decimal
from typing import Any, Dict, List

from . import config
from .database.ai_usage_db import get_usage_summary, reserve_budget


def _price(model: str) -> Dict[str, Decimal]:
    return config.MODEL_PRICES.get(model) or config.MODEL_PRICES["deepseek-flash"]


def calculate_cost(model: str, prompt_tokens: int = 0, completion_tokens: int = 0,
                   cache_hit_tokens: int = 0) -> Decimal:
    prices = _price(model)
    hits = min(max(int(cache_hit_tokens), 0), max(int(prompt_tokens), 0))
    misses = max(int(prompt_tokens), 0) - hits
    return (
        Decimal(hits) * prices["cache_hit"]
        + Decimal(misses) * prices["cache_miss"]
        + Decimal(max(int(completion_tokens), 0)) * prices["output"]
    ) / Decimal("1000000")


def estimate_max_cost(model: str, messages: List[Dict[str, str]], max_tokens: int) -> Decimal:
    chars = sum(len(str(item.get("content") or "")) for item in messages)
    # 中文按 2 字符/token 保守估算；与 DeepSeek 实际计费会有差异，仅用于预占。
    prompt_tokens = max(1, chars // 2)
    return calculate_cost(model, prompt_tokens, max_tokens)


def get_budget_status() -> Dict[str, Any]:
    summary = get_usage_summary()
    budget = config.budget_cny()
    spent = Decimal(str(summary["spent_cny"]))
    reserved = Decimal(str(summary["reserved_cny"]))
    remaining = max(Decimal("0"), budget - spent - reserved)
    used_percent = (spent / budget * 100).quantize(Decimal("0.01")) if budget else Decimal("0")
    return {
        **summary,
        "budget_cny": float(budget),
        "remaining_cny": float(remaining.quantize(Decimal("0.000001"))),
        "used_percent": float(used_percent),
    }


def check_and_reserve(task_type: str, model: str, messages: List[Dict[str, str]],
                      max_tokens: int) -> Dict[str, Any]:
    estimate = estimate_max_cost(model, messages, max_tokens)
    status = get_budget_status()
    if Decimal(str(status["remaining_cny"])) < estimate:
        raise RuntimeError("AI 预算不足，请调整 AI_BUDGET_CNY 或稍后重试")
    record = reserve_budget(task_type, model, estimate)
    return {**record, "task_type": task_type, "model": model}
