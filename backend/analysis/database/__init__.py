"""分析模块本地账本；只使用相对路径，运行时数据不入库。"""

from .ai_usage_db import init as init_usage
from .literature_report_db import init as init_report
from .pdf_db import init as init_pdf


def init_all() -> None:
    init_usage()
    init_report()
    init_pdf()


__all__ = ["init_all"]
