
import hashlib
import re
import pymupdf

from pathlib import Path
from .database.pdf_db import (
    find_pdf_by_hash,
    save_pdf_document,
    get_pdf_pages
)


BASE_DIR = Path(__file__).resolve().parent.parent
PDF_DIR = BASE_DIR / "data" / "pdfs"

PDF_DIR.mkdir(parents=True, exist_ok=True)

MAX_FILE_SIZE = 50 * 1024 * 1024
MAX_PAGES = 200


# 处理上传的 PDF 文件
def process_pdf(filename, file_bytes):

    # 文件大小检查
    if len(file_bytes) > MAX_FILE_SIZE:
        raise ValueError("文件大小超过 50 MB")

    if not filename.lower().endswith(".pdf"):
        raise ValueError("仅支持 PDF 文件")

    # 生成唯一文件指纹
    file_hash = hashlib.sha256(
        file_bytes
    ).hexdigest()

    # 检查是否重复上传
    existing = find_pdf_by_hash(file_hash)

    if existing:
        return {
            "status": "duplicate",
            "message": "该 PDF 已经上传"
        }

    pages = []

    # 打开 PDF 并逐页解析
    with pymupdf.open(
        stream=file_bytes,
        filetype="pdf"
    ) as doc:

        if not doc.is_pdf:
            raise ValueError("文件不是有效的 PDF")

        if doc.needs_pass:
            raise ValueError("暂不支持加密 PDF")

        page_count = len(doc)

        if page_count == 0:
            raise ValueError("PDF 没有有效页面")

        if page_count > MAX_PAGES:
            raise ValueError("PDF 页数超过 200 页")

        for index, page in enumerate(doc):

            text = page.get_text(
                "text",
                sort=True
            )

            pages.append({
                "page_number": index + 1,
                "content": text
            })

    # 检查是否成功提取文本
    total_chars = sum(
        len(p["content"].strip())
        for p in pages
    )

    if total_chars == 0:
        status = "needs_ocr"
    else:
        status = "success"

    # 使用文件指纹作为存储名称
    file_path = PDF_DIR / f"{file_hash}.pdf"

    file_path.write_bytes(file_bytes)

    info = {
        "filename": filename,
        "file_hash": file_hash,
        "file_path": str(file_path),
        "page_count": page_count,
        "file_size": len(file_bytes),
        "status": status
    }

    document_id = save_pdf_document(info, pages)

    return {
        "status": status,
        "document_id": document_id,
        "page_count": page_count,
        "total_chars": total_chars
    }


# 原文证据检索
def search_evidence(document_id, keyword):

    keyword = " ".join(keyword.split())

    if not keyword:
        return []

    pages = get_pdf_pages(document_id)
    results = []

    # 支持忽略大小写及跨行空白
    pattern = re.compile(
        r"\s+".join(
            re.escape(word)
            for word in keyword.split()
        ),
        re.IGNORECASE
    )

    for page in pages:

        content = page["content"] or ""

        for match in pattern.finditer(content):

            start = max(0, match.start() - 150)

            end = min(
                len(content),
                match.end() + 150
            )

            results.append({
                "page_number": page["page_number"],
                "matched_text": match.group(),
                "snippet": content[start:end]
            })

    return results


# 将指定 PDF 页面转换成图片
def render_pdf_page(
    file_path,
    page_number,
    keyword=None
):

    with pymupdf.open(file_path) as doc:

        if not 1 <= page_number <= len(doc):
            raise ValueError("页码超出范围")

        page = doc[page_number - 1]

        # 高亮匹配的原文位置
        if keyword and keyword.strip():

            areas = page.search_for(
                " ".join(keyword.split())
            )

            if areas:
                page.add_highlight_annot(areas)

        pix = page.get_pixmap(
            matrix=pymupdf.Matrix(1.5, 1.5)
        )

        return pix.tobytes("png")
