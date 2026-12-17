"""分析模块配置：路径相对化，模型与密钥沿用 backend.ai 的 DeepSeek 配置。"""
from __future__ import annotations

import os
from decimal import Decimal, InvalidOperation
from pathlib import Path

from .. import ai

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
ANALYSIS_DIR = DATA_DIR / "analysis"
PARSED_DIR = DATA_DIR / "parsed"
TASK_DIR = DATA_DIR / "analysis_tasks"
DB_PATH = DATA_DIR / "analysis.db"

# 单位：人民币元 / 百万 Token，价格核对日期 2026-12-10。
MODEL_PRICES = {
    "deepseek-flash": {
        "cache_hit": Decimal("0.04"),
        "cache_miss": Decimal("2.00"),
        "output": Decimal("8.00"),
    },
    "deepseek-v4-pro": {
        "cache_hit": Decimal("0.30"),
        "cache_miss": Decimal("9.00"),
        "output": Decimal("27.00"),
    },
}


def ensure_dirs() -> None:
    for path in (DATA_DIR, ANALYSIS_DIR, PARSED_DIR, TASK_DIR):
        path.mkdir(parents=True, exist_ok=True)


def budget_cny() -> Decimal:
    raw = os.getenv("AI_BUDGET_CNY", "50").strip()
    try:
        value = Decimal(raw)
    except InvalidOperation:
        value = Decimal("50")
    return value if value > 0 else Decimal("50")


def model_name() -> str:
    return ai.load_config().model
