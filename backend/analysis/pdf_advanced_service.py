
import json
import hashlib
from pathlib import Path
from datetime import datetime

import pymupdf
import pymupdf4llm


# ==========================
# 1. 基础配置
# ==========================

BASE_DIR = Path(__file__).resolve().parent.parent

OUTPUT_DIR = BASE_DIR / "data" / "parsed"

MAX_FILE_SIZE = 50 * 1024 * 1024
MAX_PAGES = 200


# ==========================
# 2. PDF 文件检查
# ==========================

def validate_pdf(pdf_path):

    pdf_path = Path(pdf_path)

    if not pdf_path.is_file():
        raise FileNotFoundError("PDF 文件不存在")

    if pdf_path.suffix.lower() != ".pdf":
        raise ValueError("仅支持 PDF 文件")

    if pdf_path.stat().st_size > MAX_FILE_SIZE:
        raise ValueError("PDF 文件不能超过 50 MB")

    with pymupdf.open(str(pdf_path)) as doc:

        if not doc.is_pdf:
            raise ValueError("文件不是有效的 PDF")

        if doc.needs_pass:
            raise ValueError("暂不支持加密 PDF")

        if len(doc) == 0:
            raise ValueError("PDF 文件没有页面")

        if len(doc) > MAX_PAGES:
            raise ValueError("PDF 页数不能超过 200 页")

        return {
            "file_name": pdf_path.name,
            "file_size": pdf_path.stat().st_size,
            "page_count": len(doc)
        }


# ==========================
# 3. 生成文件唯一标识
# ==========================

def generate_file_id(pdf_path):

    sha256 = hashlib.sha256()

    with open(pdf_path, "rb") as file:

        for chunk in iter(
            lambda: file.read(1024 * 1024),
            b""
        ):
            sha256.update(chunk)

    return sha256.hexdigest()


# ==========================
# 4. 普通文本与坐标解析
# ==========================

def extract_raw_pages(pdf_path):

    pages = []

    with pymupdf.open(str(pdf_path)) as doc:

        for index, page in enumerate(doc):

            raw_text = page.get_text(
                "text",
                sort=True
            )

            blocks = []

            for block in page.get_text("blocks"):

                # 只保留文本块
                if block[6] != 0:
                    continue

                text = block[4].strip()

                if not text:
                    continue

                blocks.append({
                    "bbox": list(block[:4]),
                    "text": text
                })

            pages.append({
                "page_number": index + 1,
                "raw_text": raw_text,
                "text_blocks": blocks,
                "width": page.rect.width,
                "height": page.rect.height
            })

    return pages


# ==========================
# 5. 高级 Markdown 解析
# ==========================

def extract_advanced_pages(pdf_path):

    # 显式用上下文管理器打开，避免 pymupdf4llm 按路径读取后遗留文件句柄。
    with pymupdf.open(str(pdf_path)) as document:
        chunks = pymupdf4llm.to_markdown(
            document,
            page_chunks=True
        )

    pages = {}

    for index, chunk in enumerate(chunks):

        page_number = chunk.get(
            "metadata", {}
        ).get("page", index + 1)

        pages[int(page_number)] = chunk.get(
            "text", ""
        )

    return pages


# ==========================
# 6. 页面质量初筛
# ==========================

def check_page_quality(raw_text, markdown_text):

    raw_length = len(
        "".join(raw_text.split())
    )

    markdown_length = len(
        "".join(markdown_text.split())
    )

    warnings = []

    if raw_length == 0:
        warnings.append(
            "未提取到原始文本，可能是扫描页或图片页"
        )

    elif raw_length < 50:
        warnings.append(
            "原始文本较少，建议人工检查"
        )

    if markdown_length == 0:
        warnings.append(
            "高级解析未提取到文本"
        )

    if warnings:
        status = "needs_review"
    else:
        status = "basic_pass"

    return {
        "status": status,
        "raw_characters": raw_length,
        "markdown_characters": markdown_length,
        "warnings": warnings
    }


# ==========================
# 7. 双引擎统一解析接口
# ==========================

def parse_pdf(pdf_path):

    pdf_path = Path(pdf_path)

    # 检查文件
    file_info = validate_pdf(pdf_path)

    file_id = generate_file_id(pdf_path)

    # 普通解析
    raw_pages = extract_raw_pages(pdf_path)

    # 高级解析
    advanced_error = None

    try:

        advanced_pages = extract_advanced_pages(
            pdf_path
        )

        expected_pages = set(
            range(1, len(raw_pages) + 1)
        )

        if set(advanced_pages) != expected_pages:
            raise ValueError(
                "高级解析页码与原始 PDF 不一致"
            )

    except Exception as error:

        advanced_pages = {}

        advanced_error = str(error)

    # 合并双引擎结果
    final_pages = []

    for page in raw_pages:

        page_number = page["page_number"]

        raw_text = page["raw_text"]

        markdown_text = advanced_pages.get(
            page_number, ""
        )

        quality = check_page_quality(
            raw_text,
            markdown_text
        )

        # 高级解析失败时回退
        if not markdown_text.strip():

            markdown_text = raw_text

            parser_used = "pymupdf"

        else:

            parser_used = "pymupdf4llm"

        final_pages.append({
            "page_number": page_number,
            "raw_text": raw_text,
            "markdown_text": markdown_text,
            "parser_used": parser_used,
            "text_blocks": page["text_blocks"],
            "width": page["width"],
            "height": page["height"],
            "quality": quality
        })

    review_pages = sum(
        page["quality"]["status"] == "needs_review"
        for page in final_pages
    )

    advanced_count = sum(
        page["parser_used"] == "pymupdf4llm"
        for page in final_pages
    )

    fallback_count = len(final_pages) - advanced_count

    result = {
        "file_id": file_id,
        "file_name": file_info["file_name"],
        "file_size": file_info["file_size"],
        "page_count": file_info["page_count"],
        "parsed_at": datetime.now().isoformat(
            timespec="seconds"
        ),
        "status": (
            "needs_review"
            if review_pages or advanced_error
            else "success"
        ),
        "advanced_error": advanced_error,
        "statistics": {
            "total_pages": len(final_pages),
            "advanced_pages": advanced_count,
            "fallback_pages": fallback_count,
            "review_pages": review_pages
        },
        "pages": final_pages
    }

    return result


# ==========================
# 8. 保存结构化解析结果
# ==========================

def save_parse_result(result):

    OUTPUT_DIR.mkdir(
        parents=True,
        exist_ok=True
    )

    output_path = OUTPUT_DIR / (
        result["file_id"] + ".json"
    )

    temporary_path = output_path.with_suffix(
        ".tmp"
    )

    with open(
        temporary_path,
        "w",
        encoding="utf-8"
    ) as file:

        json.dump(
            result,
            file,
            ensure_ascii=False,
            indent=2
        )

    temporary_path.replace(output_path)

    return output_path
