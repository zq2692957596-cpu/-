"""配置加载：优先读取 .env，其次读取 config/settings.json，最后使用默认值。"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict

try:
    from dotenv import load_dotenv
except ImportError:  # 可选依赖缺失时仍可运行
    def load_dotenv(*_args: Any, **_kwargs: Any) -> bool:
        return False


ROOT = Path(__file__).resolve().parent.parent


def _env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


@dataclass
class Settings:
    """运行时配置。所有敏感字段只从环境变量读取，不写入日志。"""

    root: Path = ROOT
    app_title: str = "纺织文献综述与研究空白发现智能体 1.0"
    data_dir: Path = field(default_factory=lambda: ROOT / "data")
    db_path: Path = field(default_factory=lambda: ROOT / "data" / "app.db")
    default_topic: str = "可穿戴智能纺织品"
    log_level: str = "INFO"

    openalex_base_url: str = "https://api.openalex.org"
    openalex_mailto: str = ""
    openalex_timeout: int = 10
    openalex_page_size: int = 50
    openalex_mock: bool = False

    llm_base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    llm_api_key: str = ""
    llm_model: str = "qwen-plus"
    llm_timeout: int = 120
    llm_max_tokens: int = 4096
    llm_temperature: float = 0.2
    llm_mock: bool = False

    ai_budget_cny: float = 50.0
    ai_cost_per_1k_tokens: float = 0.0
    ai_consent_required: bool = True

    pdf_max_size_mb: int = 50
    pdf_max_pages: int = 200
    pdf_batch_limit: int = 20
    ocr_enabled: bool = False
    ocr_lang: str = "ch"

    admin_username: str = "admin"
    admin_password: str = "change-this-to-a-long-password"
    session_timeout_minutes: int = 60

    extra: Dict[str, Any] = field(default_factory=dict)

    @classmethod
    def load(
        cls,
        env_file: Path | None = None,
        settings_file: Path | None = None,
    ) -> "Settings":
        load_dotenv(env_file or (ROOT / ".env"), override=False)
        settings_path = settings_file or (ROOT / "config" / "settings.json")
        extra: Dict[str, Any] = {}
        if settings_path.exists():
            try:
                extra = json.loads(settings_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                extra = {}

        data_dir = Path(os.getenv("DATA_DIR", str(ROOT / "data")))
        if not data_dir.is_absolute():
            data_dir = ROOT / data_dir
        db_path = Path(os.getenv("DB_PATH", str(data_dir / "app.db")))
        if not db_path.is_absolute():
            db_path = ROOT / db_path

        return cls(
            app_title=os.getenv("APP_TITLE", cls.app_title),
            data_dir=data_dir,
            db_path=db_path,
            default_topic=os.getenv("DEFAULT_TOPIC", cls.default_topic),
            log_level=os.getenv("LOG_LEVEL", cls.log_level),
            openalex_base_url=os.getenv("OPENALEX_BASE_URL", cls.openalex_base_url),
            openalex_mailto=os.getenv("OPENALEX_MAILTO", ""),
            openalex_timeout=_env_int("OPENALEX_TIMEOUT", cls.openalex_timeout),
            openalex_page_size=_env_int("OPENALEX_PAGE_SIZE", cls.openalex_page_size),
            openalex_mock=_env_bool("OPENALEX_MOCK", False),
            llm_base_url=os.getenv("LLM_BASE_URL", cls.llm_base_url),
            llm_api_key=os.getenv("LLM_API_KEY", ""),
            llm_model=os.getenv("LLM_MODEL", cls.llm_model),
            llm_timeout=_env_int("LLM_TIMEOUT", cls.llm_timeout),
            llm_max_tokens=_env_int("LLM_MAX_TOKENS", cls.llm_max_tokens),
            llm_temperature=_env_float("LLM_TEMPERATURE", cls.llm_temperature),
            llm_mock=_env_bool("LLM_MOCK", False),
            ai_budget_cny=_env_float("AI_BUDGET_CNY", cls.ai_budget_cny),
            ai_cost_per_1k_tokens=_env_float("AI_COST_PER_1K_TOKENS", 0.0),
            ai_consent_required=_env_bool("AI_CONSENT_REQUIRED", True),
            pdf_max_size_mb=_env_int("PDF_MAX_SIZE_MB", cls.pdf_max_size_mb),
            pdf_max_pages=_env_int("PDF_MAX_PAGES", cls.pdf_max_pages),
            pdf_batch_limit=_env_int("PDF_BATCH_LIMIT", cls.pdf_batch_limit),
            ocr_enabled=_env_bool("OCR_ENABLED", False),
            ocr_lang=os.getenv("OCR_LANG", cls.ocr_lang),
            admin_username=os.getenv("ADMIN_USERNAME", cls.admin_username),
            admin_password=os.getenv("ADMIN_PASSWORD", cls.admin_password),
            session_timeout_minutes=_env_int("SESSION_TIMEOUT_MINUTES", 60),
            extra=extra,
        )

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)

    def validate(self) -> list[str]:
        """返回非阻断性警告；配置问题不猜值、不伪造结果。"""
        warnings: list[str] = []
        if not self.openalex_mock and not self.openalex_mailto:
            warnings.append("未设置 OPENALEX_MAILTO，OpenAlex 可能降低请求配额。")
        if not self.llm_mock and not self.llm_api_key:
            warnings.append("未设置 LLM_API_KEY，AI 解读/空白识别将使用本地规则降级模式。")
        if self.ai_cost_per_1k_tokens <= 0:
            warnings.append("AI_COST_PER_1K_TOKENS=0，费用记录仅为占位，请按实际账单填写。")
        if self.admin_password == "change-this-to-a-long-password":
            warnings.append("管理员密码仍为示例值，正式使用前必须修改。")
        return warnings

    def public_summary(self) -> Dict[str, Any]:
        """供界面展示，不输出密钥。"""
        return {
            "app_title": self.app_title,
            "default_topic": self.default_topic,
            "openalex_mode": "模拟" if self.openalex_mock else "真实 API",
            "llm_model": self.llm_model,
            "llm_mode": "模拟" if self.llm_mock else ("未配置" if not self.llm_api_key else "已配置"),
            "ai_budget_cny": self.ai_budget_cny,
            "ocr_enabled": self.ocr_enabled,
            "max_pdf_per_batch": self.pdf_batch_limit,
        }
