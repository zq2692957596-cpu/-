"""文献库服务：PDF 校验与落盘、元数据提取、去重、入库、删除与 AI 分析。

约定：
- PDF 只存文件系统（backend/data/pdfs/），数据库只存相对路径与哈希；
- 元数据以解析结果和真实检索结果为准，缺项留空并记入 missing_fields，由用户补录；
- 删除文献时同步删除 PDF 文件，并清理主题引用、标注关联线索。
"""
from __future__ import annotations

import difflib
import hashlib
import os
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from . import ai, algorithms, literature, store
from .schemas import Document

PDF_DIR = store.DATA_DIR / "pdfs"
MAX_PDF_MB = int(os.environ.get("PDF_MAX_SIZE_MB", "50"))
MAX_PDF_BYTES = MAX_PDF_MB * 1024 * 1024

try:  # PyMuPDF 用于读取 PDF 自带的元数据（标题/作者/关键词）
    import fitz
except ImportError:  # pragma: no cover - 环境缺库时降级
    fitz = None

try:  # pdfplumber 作为元数据读取的兜底（本机未装 PyMuPDF 时仍可工作）
    import pdfplumber
except ImportError:  # pragma: no cover
    pdfplumber = None

FIELD_LABELS = {
    "title": "标题", "authors": "作者", "year": "年份", "doi": "DOI",
    "abstract": "摘要", "keywords": "关键词", "journal": "期刊",
}

SECTION_HEADINGS = {
    "abstract": r"(?:abstract|摘\s*要)",
    "keywords": r"(?:keywords?|key\s*words|关键词)",
    "methods": r"(?:materials?\s+and\s+methods?|methods?|experimental|实验方法|方法)",
    "materials": r"(?:materials?|实验材料|原料)",
    "results": r"(?:results?|结果)",
}


class PaperError(RuntimeError):
    """文献库操作失败（校验、解析、去重、文件读写）。"""


def ensure_dir() -> Path:
    PDF_DIR.mkdir(parents=True, exist_ok=True)
    return PDF_DIR


def _now() -> str:
    return store.now_iso()


def safe_filename(name: str) -> str:
    """仅保留文件名本身，去掉任何路径成分，避免路径穿越。"""
    base = Path(str(name or "document.pdf")).name
    base = re.sub(r"[\\/:*?\"<>|\r\n\t]", "_", base).strip(" .")
    return base or "document.pdf"


def validate_upload(filename: str, data: bytes, content_type: str = "") -> None:
    if not filename.lower().endswith(".pdf"):
        raise PaperError("只支持 PDF 文件")
    if not data:
        raise PaperError("文件内容为空")
    if len(data) > MAX_PDF_BYTES:
        raise PaperError(f"PDF 超过大小上限 {MAX_PDF_MB}MB")
    if not data.startswith(b"%PDF"):
        raise PaperError("文件内容不是有效 PDF")
    if content_type and "pdf" not in content_type.lower() and "octet-stream" not in content_type.lower():
        raise PaperError(f"文件类型不符：{content_type}")


def _sha1(data: bytes) -> str:
    return hashlib.sha1(data).hexdigest()


def store_pdf(data: bytes, filename: str) -> Dict[str, Any]:
    """按内容哈希落盘；同一文件重复上传只保留一份。"""
    ensure_dir()
    digest = _sha1(data)
    target = PDF_DIR / f"{digest}.pdf"
    if not target.exists():
        tmp = target.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(target)
    return {
        "pdf_name": safe_filename(filename),
        "pdf_path": str(target.relative_to(store.DATA_DIR)).replace("\\", "/"),
        "pdf_size": len(data),
        "pdf_sha1": digest,
        "pdf_uploaded_at": _now(),
    }


def pdf_abs_path(document: Document) -> Optional[Path]:
    """把数据库中的相对路径解析成绝对路径，并确认它仍在 pdfs 目录内。"""
    if not document.pdf_path:
        return None
    candidate = (store.DATA_DIR / document.pdf_path).resolve()
    root = PDF_DIR.resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        raise PaperError("PDF 路径非法，已拒绝访问")
    return candidate if candidate.is_file() else None


def _pdf_metadata(path: Path) -> Dict[str, Any]:
    """读取 PDF 内嵌元数据；PyMuPDF 优先，pdfplumber 兜底，都失败则返回空。"""
    title = ""
    authors_raw = ""
    keywords_raw = ""
    if fitz is not None:
        try:
            with fitz.open(path) as doc:
                meta = doc.metadata or {}
                title = str(meta.get("title") or "").strip()
                authors_raw = str(meta.get("author") or "")
                keywords_raw = str(meta.get("keywords") or "")
        except Exception:
            title = ""
    if not title and pdfplumber is not None:
        try:
            with pdfplumber.open(path) as document:
                info = document.metadata or {}
                title = str(info.get("Title") or "").strip()
                authors_raw = authors_raw or str(info.get("Author") or "")
                keywords_raw = keywords_raw or str(info.get("Keywords") or "")
        except Exception:
            pass
    authors = [part.strip() for part in re.split(r"[;,]", authors_raw) if part.strip()]
    keywords = [part.strip() for part in re.split(r"[;,，；]", keywords_raw) if part.strip()]
    return {"title": title, "authors": authors, "keywords": keywords}


def _section(text: str, name: str, limit: int = 1600) -> str:
    heading = SECTION_HEADINGS[name]
    pattern = re.compile(
        rf"(?:^|\n)\s*(?:\d+[\.、]?\s*)?{heading}\s*[:：]?\s*\n?(.{{40,{limit}}}?)"
        rf"(?=\n\s*(?:\d+[\.、]?\s*)?(?:abstract|摘\s*要|keywords?|关键词|introduction|引言|methods?|"
        rf"materials?|results?|discussion|conclusion|references|参考文献))",
        re.I | re.S,
    )
    match = pattern.search(text or "")
    if not match:
        return ""
    return re.sub(r"\s+", " ", match.group(1)).strip()[:limit]


def extract_metadata(path: Path) -> Dict[str, Any]:
    """解析 PDF 并提取元数据；提取不到的字段留空，不猜测。"""
    from src.clients.pdf import parse_pdf  # v1.0 解析器，复用既有能力
    parsed = parse_pdf(path, algorithms.PDF_SETTINGS)
    text = parsed.full_text or ""
    meta = _pdf_metadata(path)

    first_line = next(
        (line.strip() for line in text.splitlines() if len(line.strip()) > 8), ""
    )[:500]
    title = meta.get("title") or first_line or "题名待补录"
    if title.strip().lower() in {"untitled", "document", "microsoft word", "题名未提取，请手动补录"}:
        title = first_line or "题名待补录"

    abstract = _section(text, "abstract")
    keywords_text = _section(text, "keywords", 300)
    keywords = meta.get("keywords") or [
        item.strip() for item in re.split(r"[;,，；]", keywords_text) if item.strip()
    ]
    doi_match = re.search(r"10\.\d{4,9}/[-._;()/:A-Za-z0-9]+", text)
    doi = doi_match.group(0).rstrip(".,;)") if doi_match else ""
    year_match = re.search(r"(19|20)\d{2}", text[:3000])
    year = int(year_match.group(0)) if year_match else None

    result = {
        "title": title,
        "authors": meta.get("authors") or [],
        "year": year,
        "doi": doi,
        "abstract": abstract[:4000],
        "keywords": keywords[:12],
        "journal": "",
        "methods": _section(text, "methods"),
        "materials": _section(text, "materials"),
        "results": _section(text, "results"),
        "parse_status": "成功" if parsed.status == "成功" else ("失败" if parsed.status == "失败" else "部分成功"),
        "parse_message": "；".join(parsed.warnings)[:300] or f"共 {parsed.total_pages} 页",
    }
    result["missing_fields"] = [
        FIELD_LABELS[key] for key in ("title", "authors", "year", "doi", "abstract", "keywords", "journal")
        if not result.get(key)
    ]
    return result


def find_duplicate(doi: str, title: str) -> Optional[Tuple[Document, str]]:
    """先按 DOI 精确匹配，再按标题相似度（≥0.92）判断。"""
    if doi:
        same_doi = store.find_by_doi(doi)
        if same_doi:
            return same_doi, "DOI 相同"
    normalized = re.sub(r"\s+", " ", (title or "").strip().lower())
    if len(normalized) < 8:
        return None
    best: Optional[Tuple[Document, float]] = None
    for document in store.list_documents():
        candidate = re.sub(r"\s+", " ", (document.title or "").strip().lower())
        if not candidate:
            continue
        ratio = difflib.SequenceMatcher(None, normalized[:200], candidate[:200]).ratio()
        if ratio >= 0.92 and (best is None or ratio > best[1]):
            best = (document, ratio)
    if best:
        return best[0], f"标题相似度 {best[1]:.2f}"
    return None


def _new_id(doi: str, title: str) -> str:
    digest = hashlib.sha1((doi or title).strip().lower().encode("utf-8")).hexdigest()[:12]
    candidate = f"p-{digest}"
    suffix = 1
    while store.get_document(candidate, include_deleted=True):
        suffix += 1
        candidate = f"p-{digest}-{suffix}"
    return candidate


def create_paper(meta: Dict[str, Any], pdf_info: Optional[Dict[str, Any]] = None,
                 source: str = "手动录入") -> Document:
    missing = [FIELD_LABELS[key] for key in ("title", "authors", "year", "doi", "abstract", "keywords", "journal")
               if not meta.get(key)]
    document = Document(
        id=_new_id(meta.get("doi", ""), meta.get("title", "")),
        title=meta.get("title") or "题名待补录",
        abstract=meta.get("abstract") or "",
        year=meta.get("year"),
        doi=literature.normalize_doi(meta.get("doi", "")),
        authors=list(meta.get("authors") or []),
        journal=meta.get("journal") or "",
        keywords=list(meta.get("keywords") or []),
        source=source,
        missing_fields=missing,
        seq=store.next_seq(),
        published_at=meta.get("published_at") or "",
        methods=meta.get("methods") or "",
        materials=meta.get("materials") or "",
        results=meta.get("results") or "",
        parse_status=meta.get("parse_status") or ("成功" if pdf_info else "未上传"),
        parse_message=meta.get("parse_message") or "",
    )
    if pdf_info:
        document.pdf_name = pdf_info["pdf_name"]
        document.pdf_path = pdf_info["pdf_path"]
        document.pdf_size = pdf_info["pdf_size"]
        document.pdf_sha1 = pdf_info["pdf_sha1"]
        document.pdf_uploaded_at = pdf_info["pdf_uploaded_at"]
    store.save_paper(document)
    return document


def upload_pdf(filename: str, data: bytes, content_type: str = "",
               keep_duplicate: bool = False) -> Dict[str, Any]:
    """上传单篇 PDF：校验 → 落盘 → 解析 → 去重 → 入库。"""
    validate_upload(filename, data, content_type)
    pdf_info = store_pdf(data, filename)
    stored = pdf_abs_path(Document(id="tmp", title="tmp", pdf_path=pdf_info["pdf_path"]))
    if stored is None:
        raise PaperError("PDF 保存失败，未找到落盘文件")
    meta = extract_metadata(stored)

    duplicate = find_duplicate(meta.get("doi", ""), meta.get("title", ""))
    if duplicate and not keep_duplicate:
        existing, reason = duplicate
        # 用户未确认保留时不留下孤立文件（若同哈希文件已被其他记录使用则保留）
        same_hash = store.list_documents(include_deleted=True)
        in_use = any(doc.pdf_sha1 == pdf_info["pdf_sha1"] for doc in same_hash)
        if not in_use:
            try:
                stored.unlink()
            except OSError:
                pass
        return {
            "status": "duplicate",
            "duplicate_of": {
                "id": existing.id, "seq": existing.seq, "label": existing.label,
                "title": existing.title, "doi": existing.doi, "reason": reason,
            },
            "metadata": meta,
            "pdf": pdf_info,
        }
    document = create_paper(meta, pdf_info, source="PDF导入")
    return {"status": "created", "document": document.model_dump(), "metadata": meta, "pdf": pdf_info}


def import_search_result(result: Dict[str, Any], download: bool = True) -> Dict[str, Any]:
    """从在线检索结果导入：尽量以 DOI 二次核对元数据，再尝试下载开放获取 PDF。"""
    doi = literature.normalize_doi(result.get("doi", ""))
    verified = literature.fetch_doi(doi) if doi else None
    meta = dict(verified or result)
    meta["doi"] = literature.normalize_doi(meta.get("doi", ""))
    if verified:
        meta["provider"] = verified.get("provider") or result.get("provider")
    warnings: List[str] = []

    duplicate = find_duplicate(meta.get("doi", ""), meta.get("title", ""))
    if duplicate:
        existing, reason = duplicate
        return {"status": "duplicate", "warnings": [f"已存在同篇文献（{reason}）"],
                "duplicate_of": {"id": existing.id, "seq": existing.seq,
                                 "label": existing.label, "title": existing.title}}

    pdf_info = None
    pdf_url = str(meta.get("pdf_url") or "")
    if download and pdf_url:
        try:
            data = literature.download_open_pdf(pdf_url, MAX_PDF_BYTES)
            validate_upload("open-access.pdf", data, "application/pdf")
            pdf_info = store_pdf(data, f"{meta.get('title', 'paper')[:80]}.pdf")
            parsed = extract_metadata(pdf_abs_path(Document(id="tmp", title="tmp", pdf_path=pdf_info["pdf_path"])))
            for key in ("abstract", "keywords", "authors"):
                if not meta.get(key) and parsed.get(key):
                    meta[key] = parsed[key]
            meta["parse_status"] = parsed.get("parse_status", "成功")
            meta["parse_message"] = parsed.get("parse_message", "")
            warnings.append("已下载并解析开放获取 PDF")
        except (literature.LiteratureError, PaperError) as exc:
            warnings.append(f"未能获取 PDF，仅导入元数据：{exc}")
    elif download and not pdf_url:
        warnings.append("该文献没有开放获取 PDF，仅导入元数据")

    if not verified:
        warnings.append("未取到 DOI 或二次核验失败，元数据直接取自检索结果")
    document = create_paper(meta, pdf_info, source=f"在线检索（{meta.get('provider') or '未知来源'}）")
    return {"status": "created", "document": document.model_dump(), "warnings": warnings}


def keep_duplicate_upload(pdf_info: Dict[str, Any], meta: Dict[str, Any]) -> Dict[str, Any]:
    """用户确认保留重复记录时，强制新建一篇。"""
    document = create_paper(meta, pdf_info, source="PDF导入（重复保留）")
    return {"status": "created", "document": document.model_dump()}


def reparse(doc_id: str) -> Document:
    document = store.get_document(doc_id)
    if not document:
        raise PaperError("文献不存在")
    path = pdf_abs_path(document)
    if not path:
        raise PaperError("该文献没有可用 PDF 附件")
    meta = extract_metadata(path)
    fields = {
        "title": meta["title"], "abstract": meta["abstract"], "year": meta["year"],
        "doi": meta["doi"], "authors": meta["authors"], "journal": meta["journal"],
        "keywords": meta["keywords"], "methods": meta["methods"],
        "materials": meta["materials"], "results": meta["results"],
        "missing_fields": meta["missing_fields"], "parse_status": meta["parse_status"],
        "parse_message": meta["parse_message"],
    }
    from .store import _dump
    fields["authors"] = _dump(fields["authors"])
    fields["keywords"] = _dump(fields["keywords"])
    fields["missing_fields"] = _dump(fields["missing_fields"])
    updated = store.update_paper(doc_id, fields)
    if not updated:
        raise PaperError("文献不存在")
    return updated


def update_metadata(doc_id: str, changes: Dict[str, Any]) -> Dict[str, Any]:
    document = store.get_document(doc_id)
    if not document:
        raise PaperError("文献不存在")
    allowed = {"title", "abstract", "year", "doi", "authors", "journal", "keywords",
               "published_at", "methods", "materials", "results", "source"}
    fields: Dict[str, Any] = {}
    payload = document.model_dump()
    for key, value in changes.items():
        if key not in allowed or value is None:
            continue
        if key == "year":
            try:
                value = int(str(value).strip()) if str(value).strip() else None
            except ValueError:
                raise PaperError("年份必须是四位数字") from None
        elif key in ("authors", "keywords"):
            if isinstance(value, str):
                value = [part.strip() for part in re.split(r"[;,，；\n]", value) if part.strip()]
            value = [str(item).strip() for item in value if str(item).strip()]
        else:
            value = str(value).strip()
        fields[key] = value
        payload[key] = value
    if not fields:
        return {"document": document.model_dump(), "warnings": []}
    if "doi" in fields:
        fields["doi"] = literature.normalize_doi(str(fields["doi"]))
        payload["doi"] = fields["doi"]
    warnings: List[str] = []
    if "doi" in fields and fields["doi"]:
        clash = store.find_by_doi(fields["doi"])
        if clash and clash.id != doc_id:
            warnings.append(f"该 DOI 已被 {clash.label or clash.id} 使用，请确认是否重复")
    merged = dict(payload)
    merged["missing_fields"] = [
        FIELD_LABELS[key] for key in ("title", "authors", "year", "doi", "abstract", "keywords", "journal")
        if not merged.get(key)
    ]
    from .store import _dump
    for key in ("authors", "keywords", "missing_fields"):
        if key in fields or key == "missing_fields":
            fields[key] = _dump(merged.get(key) or [])
    updated = store.update_paper(doc_id, fields)
    return {"document": updated.model_dump() if updated else None, "warnings": warnings}


def delete(ids: Iterable[str]) -> Dict[str, Any]:
    """删除文献：先记录文件路径，再删库，最后删文件并清理关联，保证不产生孤儿文件。"""
    targets = [store.get_document(doc_id) for doc_id in ids]
    targets = [doc for doc in targets if doc]
    if not targets:
        return {"deleted": 0, "files_removed": 0, "gaps_flagged": 0}

    files: List[Path] = []
    for document in targets:
        try:
            path = pdf_abs_path(document)
        except PaperError:
            path = None
        if path:
            files.append(path)

    removed = store.delete_papers([doc.id for doc in targets])
    store.detach_topic_refs([doc.id for doc in targets])
    flagged = store.flag_gaps_for_deleted_docs(
        [doc.id for doc in targets], "来源文献已删除，线索需重新核验"
    )

    files_removed = 0
    for path in files:
        try:
            path.unlink()
            files_removed += 1
        except OSError:
            pass
    return {"deleted": len(removed), "files_removed": files_removed, "gaps_flagged": flagged}


def remove_pdf(doc_id: str) -> Document:
    document = store.get_document(doc_id)
    if not document:
        raise PaperError("文献不存在")
    path = pdf_abs_path(document)
    if path:
        try:
            path.unlink()
        except OSError as exc:
            raise PaperError(f"PDF 删除失败：{exc}") from exc
    updated = store.update_paper(doc_id, {
        "pdf_name": "", "pdf_path": "", "pdf_size": 0, "pdf_sha1": "",
        "pdf_uploaded_at": "", "parse_status": "未上传", "parse_message": "附件已删除",
    })
    if not updated:
        raise PaperError("文献不存在")
    return updated


def analyze(doc_id: str) -> Document:
    """调用 DeepSeek 做结构化解读，结果存库；失败不写入伪造内容。"""
    document = store.get_document(doc_id)
    if not document:
        raise PaperError("文献不存在")
    if not (document.abstract or "").strip():
        raise PaperError("该文献没有摘要，无法进行 AI 分析，请先补录摘要")
    store.update_paper(doc_id, {"ai_status": "分析中"})
    try:
        result = ai.interpret(document.model_dump())
    except Exception:
        store.update_paper(doc_id, {"ai_status": "未分析"})
        raise
    fields = result.get("fields") or {}
    updated = store.update_paper(doc_id, {
        "ai_status": "已完成",
        "ai_result": _dumps(result),
        "ai_analyzed_at": result.get("generated_at") or _now(),
        "methods": fields.get("methods") if fields.get("methods") not in ("", "摘要未提及") else document.methods,
        "results": fields.get("findings") if fields.get("findings") not in ("", "摘要未提及") else document.results,
    })
    if not updated:
        raise PaperError("文献不存在")
    return updated


def _dumps(value: Any) -> str:
    from .store import _dump
    return _dump(value)
