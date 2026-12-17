
from pathlib import Path

import pymupdf


# 1. 将 PDF 指定页面转换为图片

def render_pdf_page(
    pdf_path,
    page_number,
    highlight_boxes=None,
    zoom=1.5
):

    pdf_path = Path(pdf_path)

    if not pdf_path.is_file():
        raise FileNotFoundError("原始 PDF 文件不存在")

    with pymupdf.open(str(pdf_path)) as doc:

        if not 1 <= page_number <= len(doc):
            raise ValueError("PDF 页码超出范围")

        page = doc[page_number - 1]

        # 添加临时证据高亮
        if highlight_boxes:

            for bbox in highlight_boxes:

                rect = pymupdf.Rect(bbox)

                if rect.is_empty or rect.is_infinite:
                    continue

                page.draw_rect(
                    rect,
                    color=(1, 0.65, 0),
                    fill=(1, 1, 0),
                    fill_opacity=0.25,
                    width=0.8,
                    overlay=True
                )

        matrix = pymupdf.Matrix(zoom, zoom)

        pixmap = page.get_pixmap(
            matrix=matrix,
            alpha=False
        )

        return pixmap.tobytes("png")


# 2. 在整篇 PDF 中搜索关键词

def search_pdf_evidence(
    pdf_path,
    keyword
):

    keyword = keyword.strip()

    if not keyword:
        return []

    results = []

    with pymupdf.open(str(pdf_path)) as doc:

        for index, page in enumerate(doc):

            rectangles = page.search_for(keyword)

            if not rectangles:
                continue

            results.append({
                "page_number": index + 1,
                "match_count": len(rectangles),
                "boxes": [
                    list(rect)
                    for rect in rectangles
                ]
            })

    return results


# 3. 在指定页面搜索关键词

def search_page_evidence(
    pdf_path,
    page_number,
    keyword
):

    keyword = keyword.strip()

    if not keyword:
        return []

    with pymupdf.open(str(pdf_path)) as doc:

        if not 1 <= page_number <= len(doc):
            raise ValueError("PDF 页码超出范围")

        page = doc[page_number - 1]

        rectangles = page.search_for(keyword)

        return [
            list(rect)
            for rect in rectangles
        ]
