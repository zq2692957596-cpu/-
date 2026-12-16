"""PDF 解析：正文、页码、表格与可选 OCR。缺失能力明确降级，不虚构正文。"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..config import Settings
from ..utils import sha256_file

try:
    import fitz  # PyMuPDF
except ImportError:
    fitz = None

try:
    import pdfplumber
except ImportError:
    pdfplumber = None


@dataclass
class ParsedPDF:
    path: str
    file_hash: str
    total_pages: int
    pages: List[Dict[str, Any]] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    status: str = "失败"

    @property
    def full_text(self) -> str:
        return "\n".join(str(page.get("text", "")) for page in self.pages)

    def locator_for(self, quote: str) -> str:
        needle = (quote or "").strip()[:24]
        if not needle:
            return "页码未定位"
        for page in self.pages:
            if needle in str(page.get("text", "")):
                return f"p.{page['page']}"
        return "页码未定位"


class PDFParseError(RuntimeError):
    """PDF 不可读或超出限制。"""


def parse_pdf(path: str | Path, settings: Settings) -> ParsedPDF:
    file_path = Path(path)
    if not file_path.exists() or file_path.suffix.lower() != ".pdf":
        raise PDFParseError("文件不存在或不是 PDF 格式。")
    size_mb = file_path.stat().st_size / (1024 * 1024)
    if size_mb > settings.pdf_max_size_mb:
        raise PDFParseError(f"文件 {size_mb:.1f}MB 超过上限 {settings.pdf_max_size_mb}MB。")
    if fitz is None and pdfplumber is None:
        raise PDFParseError("未安装 PyMuPDF 或 pdfplumber，无法解析 PDF。")

    warnings: List[str] = []
    pages: List[Dict[str, Any]] = []

    if fitz is not None:
        document = fitz.open(file_path)
        if document.page_count > settings.pdf_max_pages:
            page_count = document.page_count
            document.close()
            raise PDFParseError(f"文件 {page_count} 页超过上限 {settings.pdf_max_pages} 页。")
        for index in range(document.page_count):
            page = document[index]
            pages.append({"page": index + 1, "text": page.get_text("text"), "tables": [], "ocr": False})
        document.close()
    else:
        with pdfplumber.open(file_path) as document:
            if len(document.pages) > settings.pdf_max_pages:
                raise PDFParseError(f"文件 {len(document.pages)} 页超过上限 {settings.pdf_max_pages} 页。")
            for index, page in enumerate(document.pages, start=1):
                pages.append({"page": index, "text": page.extract_text() or "", "tables": [], "ocr": False})

    if pdfplumber is not None:
        try:
            with pdfplumber.open(file_path) as document:
                for index, page in enumerate(document.pages, start=1):
                    if index <= len(pages):
                        pages[index - 1]["tables"] = page.extract_tables()
        except Exception as exc:  # 表格提取失败不影响正文
            warnings.append(f"表格提取失败：{exc}")

    blank_pages = [page["page"] for page in pages if len(str(page.get("text", "")).strip()) < 20]
    if blank_pages and settings.ocr_enabled:
        warnings.extend(_try_ocr(file_path, pages, blank_pages))
    elif blank_pages:
        warnings.append(
            f"第 {', '.join(map(str, blank_pages[:10]))} 页文本不足，疑似扫描页；"
            "如需 OCR 请在配置中启用 OCR_ENABLED=1 并安装 rapidocr-onnxruntime。"
        )

    readable = sum(1 for page in pages if len(str(page.get("text", "")).strip()) >= 20)
    status = "成功" if readable == len(pages) and pages else ("部分成功" if readable else "失败")
    return ParsedPDF(
        path=str(file_path),
        file_hash=sha256_file(file_path),
        total_pages=len(pages),
        pages=pages,
        warnings=warnings,
        status=status,
    )


def _try_ocr(file_path: Path, pages: List[Dict[str, Any]], blank_pages: List[int]) -> List[str]:
    warnings: List[str] = []
    try:
        from rapidocr_onnxruntime import RapidOCR  # type: ignore
    except ImportError:
        return ["已启用 OCR 但未安装 rapidocr-onnxruntime，扫描页未识别。"]
    engine = RapidOCR()
    if fitz is None:
        return ["OCR 需要 PyMuPDF 渲染页面，当前不可用。"]
    document = fitz.open(file_path)
    for page_no in blank_pages:
        try:
            pixmap = document[page_no - 1].get_pixmap(matrix=fitz.Matrix(2, 2))
            result, _ = engine(pixmap.tobytes("png"))
            text = "\n".join(str(item[1]) for item in (result or []))
            pages[page_no - 1]["text"] = text
            pages[page_no - 1]["ocr"] = True
        except Exception as exc:
            warnings.append(f"第 {page_no} 页 OCR 失败：{exc}")
    document.close()
    return warnings
