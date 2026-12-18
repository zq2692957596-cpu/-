"""合法开放源批量补全文：仅题录文献的 DOI/题录核对、开放 PDF 获取与状态回写。

默认只访问 Unpaywall → arXiv → Europe PMC → OpenAIRE 四个合法开放获取来源；
机构代理只作为可选扩展，需显式配置且默认不启用。下载后使用 pypdf 校验文件
可打开并比对标题，失败写入冷却期，避免对同一题录重复请求。
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import threading
import time
import uuid
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from difflib import SequenceMatcher
from pathlib import Path
from queue import Empty, Queue
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import quote

import requests

from . import literature, papers, store
from .schemas import Document

TEXTILE_PDF_DIR = store.DATA_DIR / "textile_pdfs"
MIN_REQUEST_INTERVAL = max(1.0, float(os.environ.get("FULLTEXT_MIN_INTERVAL", "1.2")))
MAX_WORKERS = 2
TITLE_THRESHOLD = 0.8
COOLDOWN_HOURS = float(os.environ.get("FULLTEXT_COOLDOWN_HOURS", "24"))
SOURCE_ORDER = ("Unpaywall", "arXiv", "Europe PMC", "OpenAIRE")
INSTITUTIONAL_PROXY = os.environ.get("FULLTEXT_INSTITUTIONAL_PROXY_URL", "").strip()

LOW_PRIORITY_RE = re.compile(
    r"访谈|专访|采访|新闻|快讯|简讯|报道|综述动态|"
    r"\binterview\b|\bnews\b|\bnewsletter\b|\bpress\b|\bbrief(?:ing)?\b",
    re.I,
)


class BackfillError(RuntimeError):
    """补全文流程中的可解释失败。"""


class RateLimiter:
    """全局请求节流：任意两次外部请求间隔不小于配置值。"""

    def __init__(self, interval: float) -> None:
        self.interval = max(1.0, float(interval))
        self._lock = threading.Lock()
        self._last = 0.0

    def wait(self) -> None:
        with self._lock:
            now = time.monotonic()
            remaining = self.interval - (now - self._last)
            if remaining > 0:
                time.sleep(remaining)
            self._last = time.monotonic()


_RATE_LIMITER = RateLimiter(MIN_REQUEST_INTERVAL)
_JOBS: Dict[str, "BackfillJob"] = {}


@dataclass
class BackfillJob:
    id: str
    total: int = 0
    done: int = 0
    succeeded: int = 0
    failed: int = 0
    skipped: int = 0
    status: str = "running"
    report: str = ""
    events: List[Dict[str, Any]] = field(default_factory=list)
    queue: Queue = field(default_factory=Queue)
    lock: threading.Lock = field(default_factory=threading.Lock)

    def publish(self, event: Dict[str, Any]) -> None:
        with self.lock:
            self.events.append(event)
        self.queue.put(dict(event))

    def snapshot(self) -> Dict[str, Any]:
        with self.lock:
            return {
                "job_id": self.id,
                "status": self.status,
                "total": self.total,
                "done": self.done,
                "succeeded": self.succeeded,
                "failed": self.failed,
                "skipped": self.skipped,
                "report": self.report,
                "events": [dict(item) for item in self.events],
            }


def _headers() -> Dict[str, str]:
    agent = "K04-textile-fulltext/1.0"
    if literature.MAILTO:
        agent += f" (mailto:{literature.MAILTO})"
    return {"User-Agent": agent, "Accept": "application/json, application/xml, text/xml, */*;q=0.8"}


def _http_get(url: str, params: Optional[Dict[str, Any]] = None,
              *, expect: str = "json", timeout: int = 20) -> Any:
    """带全局限流的公开元数据接口请求。"""
    _RATE_LIMITER.wait()
    try:
        response = requests.get(url, params=params, headers=_headers(), timeout=timeout)
    except requests.Timeout as exc:
        raise BackfillError(f"请求超时：{exc}") from None
    except requests.RequestException as exc:
        raise BackfillError(f"请求失败：{exc}") from exc
    if response.status_code == 429:
        raise BackfillError("来源接口限流（HTTP 429），稍后冷却重试")
    if response.status_code >= 400:
        raise BackfillError(f"来源接口返回 HTTP {response.status_code}")
    if expect == "json":
        try:
            return response.json()
        except ValueError as exc:
            raise BackfillError("来源接口返回的不是 JSON") from exc
    return response.text


def _clean_text(value: Any) -> str:
    if isinstance(value, dict):
        for key in ("$", "value", "text", "title"):
            if value.get(key):
                return _clean_text(value[key])
        return ""
    if isinstance(value, (list, tuple)):
        return " ".join(_clean_text(item) for item in value)
    return re.sub(r"<[^>]+>", " ", str(value or "")).replace("\n", " ").strip()


def normalize_text(value: Any) -> str:
    text = _clean_text(value).lower()
    text = re.sub(r"[^\w\u4e00-\u9fff]+", " ", text, flags=re.UNICODE)
    return re.sub(r"\s+", " ", text).strip()


def title_similarity(left: Any, right: Any) -> float:
    a, b = normalize_text(left), normalize_text(right)
    if not a or not b:
        return 0.0
    return SequenceMatcher(None, a, b).ratio()


def _first_author(value: Any) -> str:
    if isinstance(value, (list, tuple)):
        return _clean_text(value[0]) if value else ""
    return _clean_text(value).split(";")[0].strip()


def _candidate_authors(item: Dict[str, Any]) -> List[str]:
    authors = item.get("authors") or item.get("author") or []
    if isinstance(authors, str):
        return [part.strip() for part in re.split(r"[;,，；]", authors) if part.strip()]
    return [_clean_text(author) for author in authors if _clean_text(author)]


def _candidate_title(item: Dict[str, Any]) -> str:
    return _clean_text(item.get("title") or item.get("display_name") or "")


def _candidate_year(item: Dict[str, Any]) -> Optional[int]:
    raw = item.get("year") or item.get("publication_year") or item.get("published") or ""
    match = re.search(r"(19|20)\d{2}", str(raw))
    return int(match.group(0)) if match else None


def metadata_matches(document: Document, candidate: Dict[str, Any]) -> bool:
    """标题相似度不足 0.8 不采信；作者与年份在双方都有值时也需一致。"""
    similarity = title_similarity(document.title, _candidate_title(candidate))
    if similarity < TITLE_THRESHOLD:
        return False
    doc_year, cand_year = document.year, _candidate_year(candidate)
    if doc_year and cand_year and abs(int(doc_year) - int(cand_year)) > 1:
        return False
    doc_author = normalize_text(_first_author(document.authors))
    cand_authors = [normalize_text(item) for item in _candidate_authors(candidate)[:3]]
    if doc_author and cand_authors:
        if not any(doc_author in item or item in doc_author for item in cand_authors if item):
            return False
    return True


def is_low_priority(document: Document) -> bool:
    haystack = " ".join([
        document.title or "", document.journal or "", document.source or "",
        " ".join(document.keywords or []),
    ])
    return bool(LOW_PRIORITY_RE.search(haystack))


def _parse_iso(value: str) -> Optional[datetime]:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.astimezone()
    return parsed


def cooldown_expired(document: Document, now: Optional[datetime] = None) -> bool:
    until = _parse_iso(getattr(document, "fulltext_cooldown_until", "") or "")
    if until is None:
        return True
    current = now or datetime.now().astimezone()
    if current.tzinfo is None:
        current = current.astimezone()
    return current >= until


def is_candidate(document: Document, now: Optional[datetime] = None) -> Tuple[bool, str]:
    if getattr(document, "deleted_at", ""):
        return False, "文献已在回收站"
    if getattr(document, "pdf_path", ""):
        return False, "已有 PDF 附件"
    if (document.parse_status or "").strip() != "仅题录":
        return False, f"当前状态为「{document.parse_status or '未标注'}」，不是仅题录"
    if is_low_priority(document):
        return False, "行业访谈/新闻类文献，默认跳过"
    if (getattr(document, "fulltext_status", "") == "补全失败"
            and not cooldown_expired(document, now)):
        return False, "补全失败冷却期内，暂不重复请求"
    return True, ""


def select_candidates(documents: List[Document], ids: Optional[List[str]] = None,
                      now: Optional[datetime] = None) -> Tuple[List[Document], List[Dict[str, str]]]:
    """返回可处理文献与跳过清单（含原因）。"""
    wanted = list(dict.fromkeys(ids or []))
    by_id = {doc.id: doc for doc in documents}
    if wanted:
        pool = [by_id[item] for item in wanted if item in by_id]
        missing = [item for item in wanted if item not in by_id]
    else:
        pool = list(documents)
        missing = []
    targets: List[Document] = []
    skipped: List[Dict[str, str]] = []
    for document in pool:
        ok, reason = is_candidate(document, now)
        (targets if ok else skipped).append(
            document if ok else {"id": document.id, "title": document.title, "reason": reason})
    for item in missing:
        skipped.append({"id": item, "title": item, "reason": "文献不存在或已删除"})
    return targets, skipped


def resolve_identity(document: Document) -> Tuple[Dict[str, Any], str]:
    """优先用 DOI 二次核对；无 DOI（或 DOI 无效）基于题名/作者/年份匹配题录。"""
    doi = literature.normalize_doi(getattr(document, "doi", "") or "")
    if doi:
        try:
            verified = literature.fetch_doi(doi)
        except literature.LiteratureError:
            verified = None
        if verified and metadata_matches(document, verified):
            return verified, f"DOI {doi}"
    try:
        payload = literature.search("title", document.title, 1, 8)
    except literature.LiteratureError as exc:
        raise BackfillError(f"题录匹配失败：{exc}") from exc
    for candidate in payload.get("results") or []:
        if metadata_matches(document, candidate):
            return candidate, "题录匹配（OpenAlex / Crossref）"
    raise BackfillError("题录匹配失败：标题相似度不足 0.8 或作者/年份不一致")


def _unpaywall_urls(document: Document, metadata: Dict[str, Any]) -> List[str]:
    doi = literature.normalize_doi(metadata.get("doi") or getattr(document, "doi", ""))
    if not doi:
        return []
    email = os.environ.get("UNPAYWALL_EMAIL") or literature.MAILTO
    if not email:
        return []
    payload = _http_get(
        f"https://api.unpaywall.org/v2/{quote(doi, safe='/')}", {"email": email})
    location = payload.get("best_oa_location") or payload.get("oa_locations") or []
    if isinstance(location, list):
        location = location[0] if location else {}
    url = str((location or {}).get("pdf_url") or "")
    return [url] if url and literature.is_safe_pdf_url(url) else []


def _arxiv_urls(document: Document, metadata: Dict[str, Any]) -> List[str]:
    title = _candidate_title(metadata) or document.title
    xml_text = _http_get(
        "https://export.arxiv.org/api/query",
        {"search_query": f'ti:"{title}"', "start": 0, "max_results": 5},
        expect="text",
    )
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError as exc:
        raise BackfillError("arXiv 返回内容无法解析") from exc
    ns = {"a": "http://www.w3.org/2005/Atom"}
    urls: List[str] = []
    for entry in root.findall("a:entry", ns):
        entry_title = entry.findtext("a:title", default="", namespaces=ns)
        if title_similarity(title, entry_title) < TITLE_THRESHOLD:
            continue
        for link in entry.findall("a:link", ns):
            attrs = link.attrib
            if attrs.get("title") == "pdf" or "pdf" in str(attrs.get("type", "")).lower():
                href = str(attrs.get("href") or "")
                if href and literature.is_safe_pdf_url(href):
                    urls.append(href)
    return urls


def _europepmc_urls(document: Document, metadata: Dict[str, Any]) -> List[str]:
    title = _candidate_title(metadata) or document.title
    payload = _http_get(
        "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
        {"query": f'TITLE:"{title}"', "format": "json", "pageSize": 5},
    )
    results = (payload.get("resultList") or {}).get("result") or []
    urls: List[str] = []
    for item in results:
        if title_similarity(title, item.get("title") or "") < TITLE_THRESHOLD:
            continue
        identifier = item.get("pmcid") or item.get("id")
        if not identifier:
            continue
        source = item.get("source") or "PMC"
        url = (
            "https://www.ebi.ac.uk/europepmc/webservices/rest/"
            f"{quote(str(source), safe='')}/{quote(str(identifier), safe='')}/fullTextPDF"
        )
        if literature.is_safe_pdf_url(url):
            urls.append(url)
    return urls


def _openaire_urls(document: Document, metadata: Dict[str, Any]) -> List[str]:
    title = _candidate_title(metadata) or document.title
    payload = _http_get(
        "https://api.openaire.eu/search/publications", {"title": title, "format": "json"})
    results = (((payload.get("response") or {}).get("results") or {}).get("result")) or []
    if isinstance(results, dict):
        results = [results]
    urls: List[str] = []
    for result in results:
        entity = (result.get("metadata") or {}).get("oaf:entity") or {}
        record = entity.get("oaf:result") or {}
        if title_similarity(title, record.get("title") or "") < TITLE_THRESHOLD:
            continue
        instances = record.get("resultinstance") or []
        if isinstance(instances, dict):
            instances = [instances]
        for instance in instances:
            url = str(instance.get("url") or "")
            fmt = str(instance.get("format") or instance.get("mimeType") or "").lower()
            if url and literature.is_safe_pdf_url(url) and (".pdf" in url.lower() or "pdf" in fmt):
                urls.append(url)
    return urls


SOURCE_FUNCS: Dict[str, Callable[[Document, Dict[str, Any]], List[str]]] = {
    "Unpaywall": _unpaywall_urls,
    "arXiv": _arxiv_urls,
    "Europe PMC": _europepmc_urls,
    "OpenAIRE": _openaire_urls,
}


def discover_pdf_url(document: Document, metadata: Dict[str, Any],
                     *, use_institutional_proxy: bool = False) -> Tuple[str, str, List[str]]:
    """按合法开放源顺序查找 PDF；机构代理默认不启用。"""
    notes: List[str] = []
    for name in SOURCE_ORDER:
        try:
            urls = SOURCE_FUNCS[name](document, metadata)
        except Exception as exc:  # 单个来源失败不影响后续来源
            notes.append(f"{name}：{exc}")
            continue
        if urls:
            notes.append(f"{name}：找到可用开放链接")
            return urls[0], name, notes
        notes.append(f"{name}：未提供可用 PDF")
    if use_institutional_proxy and INSTITUTIONAL_PROXY:
        notes.append("机构代理已配置为可选扩展，但默认流程未启用")
    raise BackfillError("四个合法开放源均未提供可用 PDF；" + "；".join(notes))


def _pdf_title_candidates(reader: Any) -> List[str]:
    candidates: List[str] = []
    try:
        metadata = reader.metadata or {}
        title = metadata.get("/Title") or metadata.get("title") or ""
        if title:
            candidates.append(str(title))
    except Exception:
        pass
    try:
        page = reader.pages[0]
        text = page.extract_text() or ""
    except Exception:
        text = ""
    for line in str(text).splitlines()[:15]:
        line = line.strip()
        if len(line) >= 8:
            candidates.append(line[:300])
    if text:
        candidates.append(str(text)[:400])
    return candidates


def validate_pdf(data: bytes, expected_title: str) -> Dict[str, Any]:
    """用 pypdf 校验 PDF 可打开、有页面，并比对标题一致性。"""
    try:
        from pypdf import PdfReader
    except ImportError as exc:
        raise BackfillError("缺少 pypdf 依赖，无法校验下载的 PDF") from exc
    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception as exc:
        raise BackfillError(f"pypdf 无法打开 PDF：{exc}") from exc
    pages = len(reader.pages or [])
    if pages < 1:
        raise BackfillError("PDF 没有有效页面")
    best = max((title_similarity(expected_title, item)
                for item in _pdf_title_candidates(reader)), default=0.0)
    if best < TITLE_THRESHOLD:
        raise BackfillError(f"PDF 标题与题录不一致（最高相似度 {best:.2f}）")
    return {"pages": pages, "similarity": round(best, 3)}


def save_pdf(document_id: str, data: bytes, filename: str) -> Dict[str, Any]:
    """保存到 textile_pdfs，按内容哈希去重，库里只存相对路径。"""
    TEXTILE_PDF_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha1(data).hexdigest()
    target = TEXTILE_PDF_DIR / f"{digest}.pdf"
    if not target.exists():
        temp = target.with_suffix(".tmp")
        temp.write_bytes(data)
        temp.replace(target)
    safe = papers.safe_filename(filename) or f"{document_id}.pdf"
    return {
        "pdf_name": safe,
        "pdf_path": f"textile_pdfs/{digest}.pdf",
        "pdf_size": len(data),
        "pdf_sha1": digest,
        "pdf_uploaded_at": store.now_iso(),
    }


def apply_success(document: Document, pdf_info: Dict[str, Any], validation: Dict[str, Any],
                  source: str, url: str, identifier: str, attempts: int) -> None:
    document.pdf_name = pdf_info["pdf_name"]
    document.pdf_path = pdf_info["pdf_path"]
    document.pdf_size = pdf_info["pdf_size"]
    document.pdf_sha1 = pdf_info["pdf_sha1"]
    document.pdf_uploaded_at = pdf_info["pdf_uploaded_at"]
    document.file_hash = pdf_info["pdf_sha1"]
    document.document_id = f"pdf-{pdf_info['pdf_sha1'][:12]}"
    document.parse_status = "成功"
    document.parse_message = (
        f"批量补全文：来源 {source}；pypdf 校验通过（{validation['pages']} 页，"
        f"标题相似度 {validation['similarity']:.2f}）；标识依据 {identifier}。"
    )
    document.fulltext_status = "PDF可用"
    document.fulltext_reason = ""
    document.fulltext_cooldown_until = ""
    document.fulltext_source = source
    document.fulltext_url = url
    document.fulltext_attempts = attempts
    store.save_paper(document)


def apply_failure(document: Document, reason: str, cooldown_hours: float, attempts: int) -> None:
    document.fulltext_status = "补全失败"
    document.fulltext_reason = str(reason)[:500]
    until = datetime.now().astimezone() + timedelta(hours=max(0.0, float(cooldown_hours)))
    document.fulltext_cooldown_until = until.isoformat(timespec="seconds")
    document.fulltext_attempts = attempts
    document.parse_message = f"批量补全文失败：{document.fulltext_reason}（冷却至 {document.fulltext_cooldown_until}）"
    store.save_paper(document)


def process_one(document: Document, cooldown_hours: float,
                use_institutional_proxy: bool = False) -> Dict[str, Any]:
    attempts = int(getattr(document, "fulltext_attempts", 0) or 0) + 1
    base = {"id": document.id, "title": document.title, "attempts": attempts}
    try:
        metadata, identifier = resolve_identity(document)
        url, source, notes = discover_pdf_url(
            document, metadata, use_institutional_proxy=use_institutional_proxy)
        _RATE_LIMITER.wait()
        data = literature.download_open_pdf(url, papers.MAX_PDF_BYTES)
        validation = validate_pdf(data, _candidate_title(metadata) or document.title)
        pdf_info = save_pdf(document.id, data, _candidate_title(metadata) or document.title)
        apply_success(document, pdf_info, validation, source, url, identifier, attempts)
        return {**base, "status": "success", "source": source, "url": url,
                "pages": validation["pages"], "similarity": validation["similarity"],
                "notes": notes}
    except Exception as exc:
        reason = str(exc) or exc.__class__.__name__
        apply_failure(document, reason, cooldown_hours, attempts)
        return {**base, "status": "failed", "reason": reason}


def build_markdown_report(job: BackfillJob) -> str:
    successes = [item for item in job.events
                 if item.get("type") == "progress" and item.get("status") == "success"]
    failures = [item for item in job.events
                if item.get("type") == "progress" and item.get("status") in ("failed", "skipped")]
    lines = [
        "# 批量补全文报告",
        "",
        f"- 任务号：`{job.id}`",
        f"- 成功：{job.succeeded} 篇",
        f"- 失败：{job.failed - job.skipped} 篇",
        f"- 跳过：{job.skipped} 篇",
        "",
        "仅检索合法开放获取资源（Unpaywall / arXiv / Europe PMC / OpenAIRE）；机构代理为可选扩展，默认未启用。",
        "",
        "## 成功清单",
        "",
    ]
    if successes:
        lines.append("| 题名 | 来源 | 页数 | 标题相似度 |")
        lines.append("| --- | --- | ---: | ---: |")
        for item in successes:
            lines.append(f"| {item.get('title', '')} | {item.get('source', '')} | "
                         f"{item.get('pages', '')} | {item.get('similarity', '')} |")
    else:
        lines.append("（无）")
    lines += ["", "## 失败与跳过清单", ""]
    if failures:
        lines.append("| 题名 | 状态 | 原因 |")
        lines.append("| --- | --- | --- |")
        for item in failures:
            status = "跳过" if item.get("status") == "skipped" else "失败"
            reason = str(item.get("reason", "")).replace("|", "\\|").replace("\n", " ")
            lines.append(f"| {item.get('title', '')} | {status} | {reason} |")
    else:
        lines.append("（无）")
    lines += ["", "失败项已设置冷却期，冷却结束后可再次尝试；行业访谈与新闻类文献默认跳过。", ""]
    return "\n".join(lines)


def get_job(job_id: str) -> BackfillJob:
    job = _JOBS.get(job_id)
    if job is None:
        raise BackfillError("任务不存在或已过期")
    return job


def run_job(job: BackfillJob, targets: List[Document], skipped: List[Dict[str, str]],
            cooldown_hours: float, use_institutional_proxy: bool = False) -> None:
    job.total = len(targets) + len(skipped)
    job.publish({"type": "start", "total": job.total, "sources": list(SOURCE_ORDER)})
    with job.lock:
        job.done += len(skipped)
        job.skipped += len(skipped)
        job.failed += len(skipped)
    for item in skipped:
        job.publish({"type": "progress", "id": item["id"], "title": item["title"],
                     "status": "skipped", "reason": item["reason"], "done": job.done})

    def report(result: Dict[str, Any]) -> None:
        with job.lock:
            job.done += 1
            if result.get("status") == "success":
                job.succeeded += 1
            else:
                job.failed += 1
            done = job.done
        job.publish({"type": "progress", "done": done, **result})

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = [executor.submit(process_one, document, cooldown_hours, use_institutional_proxy)
                   for document in targets]
        for future in as_completed(futures):
            try:
                report(future.result())
            except Exception as exc:  # 兜底：任何线程异常都写为可解释失败
                report({"id": "", "title": "", "status": "failed", "reason": str(exc)})

    job.report = build_markdown_report(job)
    job.status = "completed"
    job.publish({
        "type": "done",
        "summary": {"total": job.total, "done": job.done, "succeeded": job.succeeded,
                    "failed": job.failed, "skipped": job.skipped},
        "report": job.report,
    })


def start_job(ids: Optional[List[str]] = None, cooldown_hours: Optional[float] = None,
              use_institutional_proxy: bool = False) -> Dict[str, Any]:
    hours = COOLDOWN_HOURS if cooldown_hours is None else max(0.0, float(cooldown_hours))
    targets, skipped = select_candidates(store.list_documents(), ids)
    job = BackfillJob(uuid.uuid4().hex, total=len(targets) + len(skipped))
    _JOBS[job.id] = job
    threading.Thread(
        target=run_job, args=(job, targets, skipped, hours, use_institutional_proxy), daemon=True,
        name=f"fulltext-backfill-{job.id[:8]}",
    ).start()
    return {
        "job_id": job.id,
        "total": job.total,
        "candidates": [{"id": doc.id, "title": doc.title} for doc in targets],
        "skipped": skipped,
    }


def event_stream(job_id: str):
    """SSE 事件流：实时推送每篇状态，完成后关闭连接。"""
    job = get_job(job_id)
    while True:
        try:
            event = job.queue.get(timeout=15)
        except Empty:
            if job.status == "completed":
                break
            yield ": keep-alive\n\n"
            continue
        yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
        if event.get("type") == "done":
            break


def candidate_payload() -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for document in store.list_documents():
        ok, reason = is_candidate(document)
        rows.append({
            "id": document.id,
            "title": document.title,
            "doi": document.doi or "",
            "year": document.year,
            "parse_status": document.parse_status,
            "fulltext_status": getattr(document, "fulltext_status", "") or "",
            "fulltext_reason": getattr(document, "fulltext_reason", "") or "",
            "fulltext_cooldown_until": getattr(document, "fulltext_cooldown_until", "") or "",
            "candidate": ok,
            "reason": reason,
        })
    return rows
