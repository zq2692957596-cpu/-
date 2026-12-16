"""真实学术检索：OpenAlex 优先，Crossref 兜底。

原则：
- 只返回检索接口真实返回的元数据，缺字段就留空，不补造标题、作者、DOI；
- 所有请求带超时与有限重试，超时/限流/网络错误抛出明确异常；
- PDF 链接只接受 http/https 公网地址，避免被构造为内网探测。
"""
from __future__ import annotations

import os
import re
import time
from ipaddress import ip_address
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import requests

OPENALEX_BASE_URL = os.environ.get("OPENALEX_BASE_URL", "https://api.openalex.org").rstrip("/")
CROSSREF_BASE_URL = os.environ.get("CROSSREF_BASE_URL", "https://api.crossref.org").rstrip("/")
MAILTO = os.environ.get("LITERATURE_MAILTO", "")
TIMEOUT = int(os.environ.get("LITERATURE_TIMEOUT", "15"))
PAGE_SIZE_MAX = 25

SUPPORTED_QUERY_TYPES = {"title", "doi", "keywords", "author", "natural", "abstract", "combined", "first", "corresponding", "institution", "journal", "fulltext"}


class LiteratureError(RuntimeError):
    """检索失败（网络、参数、接口返回异常）。"""


class LiteratureTimeout(LiteratureError):
    """检索超时。"""


class LiteratureRateLimited(LiteratureError):
    """检索被限流。"""


def _headers() -> Dict[str, str]:
    agent = "K04-textile-lit-agent/1.0"
    if MAILTO:
        agent += f" (mailto:{MAILTO})"
    return {"User-Agent": agent, "Accept": "application/json"}


def _get(url: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if MAILTO:
        params = {**(params or {}), "mailto": MAILTO}
    attempts = 2
    for attempt in range(attempts):
        try:
            response = requests.get(url, params=params, headers=_headers(), timeout=TIMEOUT)
        except requests.Timeout:
            if attempt < attempts - 1:
                time.sleep(1.0)
                continue
            raise LiteratureTimeout(f"检索超时（{TIMEOUT} 秒）：{urlparse(url).netloc}") from None
        except requests.RequestException as exc:
            if attempt < attempts - 1:
                time.sleep(1.0)
                continue
            raise LiteratureError(f"检索网络错误：{exc}") from exc

        if response.status_code == 429:
            raise LiteratureRateLimited("学术检索接口被限流（HTTP 429），请稍后重试")
        if response.status_code >= 500:
            if attempt < attempts - 1:
                time.sleep(1.5)
                continue
            raise LiteratureError(f"学术检索接口暂时不可用（HTTP {response.status_code}）")
        if response.status_code >= 400:
            raise LiteratureError(f"学术检索接口返回 {response.status_code}")
        try:
            return response.json()
        except ValueError as exc:
            raise LiteratureError("学术检索接口返回的内容不是 JSON") from exc
    raise LiteratureError("检索失败：重试次数已用尽")


def normalize_doi(value: str) -> str:
    text = (value or "").strip().lower()
    text = re.sub(r"^https?://(dx\.)?doi\.org/", "", text)
    text = re.sub(r"^doi:\s*", "", text)
    return text.strip()


def invert_abstract(index: Optional[Dict[str, List[int]]]) -> str:
    """把 OpenAlex 的倒排索引还原为摘要文本。"""
    if not isinstance(index, dict):
        return ""
    pairs: List[Tuple[int, str]] = []
    for word, positions in index.items():
        for position in positions or []:
            pairs.append((int(position), str(word)))
    pairs.sort(key=lambda item: item[0])
    return " ".join(word for _, word in pairs)


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, list):
        return " ".join(_clean_text(item) for item in value)
    return re.sub(r"<[^>]+>", " ", str(value)).replace("\n", " ").strip()


def _pdf_url_from_openalex(item: Dict[str, Any]) -> str:
    for location in (item.get("best_oa_location"), item.get("primary_location")):
        if isinstance(location, dict) and location.get("pdf_url"):
            return str(location["pdf_url"])
    for location in item.get("locations") or []:
        if isinstance(location, dict) and location.get("pdf_url"):
            return str(location["pdf_url"])
    return ""


def _openalex_to_result(item: Dict[str, Any]) -> Dict[str, Any]:
    source = ((item.get("primary_location") or {}).get("source") or {})
    authors = []
    for entry in item.get("authorships") or []:
        name = ((entry or {}).get("author") or {}).get("display_name")
        if name:
            authors.append(str(name))
    keywords = []
    for tag in item.get("keywords") or []:
        label = tag.get("display_name") if isinstance(tag, dict) else tag
        if label:
            keywords.append(str(label))
    return {
        "external_id": str(item.get("id") or "").rsplit("/", 1)[-1],
        "title": _clean_text(item.get("title") or item.get("display_name") or ""),
        "authors": authors,
        "year": item.get("publication_year"),
        "published_at": str(item.get("publication_date") or ""),
        "journal": _clean_text(source.get("display_name") or ""),
        "doi": normalize_doi(str(item.get("doi") or "")),
        "abstract": invert_abstract(item.get("abstract_inverted_index")) or _clean_text(item.get("abstract")),
        "keywords": keywords[:11],
        "pdf_url": _pdf_url_from_openalex(item),
        "landing_url": str(item.get("doi") or item.get("id") or ""),
        "open_access": bool((item.get("open_access") or {}).get("is_oa")),
        "provider": "OpenAlex",
    }


def _crossref_to_result(item: Dict[str, Any]) -> Dict[str, Any]:
    authors = []
    for entry in item.get("author") or []:
        name = " ".join(part for part in [entry.get("given"), entry.get("family")] if part)
        if name.strip():
            authors.append(name.strip())
    published_at = ""
    for key in ("published-online", "published-print", "published", "issued", "created"):
        parts = ((item.get(key) or {}).get("date-parts") or [[None]])[0]
        if parts and parts[0]:
            year = int(parts[0])
            month = int(parts[1]) if len(parts) > 1 and parts[1] else 1
            day = int(parts[2]) if len(parts) > 2 and parts[2] else 1
            published_at = f"{year:04d}-{month:02d}-{day:02d}"
            break
    year = int(published_at[:4]) if published_at else None
    pdf_url = ""
    for link in item.get("link") or []:
        if "pdf" in str(link.get("content-type", "")).lower():
            pdf_url = str(link.get("URL") or "")
            break
    return {
        "external_id": str(item.get("DOI") or ""),
        "title": _clean_text((item.get("title") or [""])[0]),
        "authors": authors,
        "year": year,
        "published_at": published_at,
        "journal": _clean_text((item.get("container-title") or [""])[0]),
        "doi": normalize_doi(str(item.get("DOI") or "")),
        "abstract": _clean_text(item.get("abstract")),
        "keywords": [str(subject) for subject in (item.get("subject") or [])][:11],
        "pdf_url": pdf_url,
        "landing_url": f"https://doi.org/{normalize_doi(str(item.get('DOI') or ''))}" if item.get("DOI") else "",
        "open_access": bool(pdf_url),
        "provider": "Crossref",
    }


def _filter_fields(results, query_type, text):
    fields = {"keywords": ["keywords"], "combined": ["title", "keywords", "abstract"],
              "title": ["title"], "author": ["authors"], "abstract": ["abstract"],
              "journal": ["journal"]}.get(query_type)
    if not fields:
        return results
    terms = [_normalize_for_match(t) for t in text.split() if _normalize_for_match(t)]
    def matches(row):
        values = [_normalize_for_match(str(row.get(k) or "")) for k in fields]
        return bool(terms) and all(any(t in v for v in values) for t in terms)
    return [row for row in results if matches(row)]


def _search_openalex(query_type: str, text: str, page: int, page_size: int,
                     year_from: Optional[int], year_to: Optional[int]) -> Dict[str, Any]:
    filters: List[str] = []
    params: Dict[str, Any] = {
        "per-page": page_size,
        "page": page,
        "sort": "relevance_score:desc",
    }
    if query_type in {"title", "abstract", "fulltext"}:
        filters.append(f"{query_type}.search:{text}")
    elif query_type in {"author", "first", "corresponding", "institution", "journal"}:
        entity, field = {
            "institution": ("institutions", "authorships.institutions.id"),
            "journal": ("sources", "primary_location.source.id"),
        }.get(query_type, ("authors", "authorships.author.id"))
        matches = _get(f"{OPENALEX_BASE_URL}/{entity}", {"search": text, "per-page": 25})
        ids = [m["id"].rsplit("/", 1)[-1] for m in matches.get("results", []) if m.get("id")]
        if not ids:
            return {"results": [], "total": 0, "provider": "OpenAlex"}
        filters.append(field + ":" + "|".join(ids))
        params.pop("sort")
    else:
        params["search"] = text
    if query_type in {"combined", "keywords", "first", "corresponding"}:
        params["per-page"] = min(page_size * 5, 100)
    if year_from:
        filters.append(f"from_publication_date:{year_from}-01-01")
    if year_to:
        filters.append(f"to_publication_date:{year_to}-12-31")
    if filters:
        params["filter"] = ",".join(filters)
    payload = _get(f"{OPENALEX_BASE_URL}/works", params)
    items = [item for item in payload.get("results") or [] if item.get("title")]
    if query_type in {"first", "corresponding"}:
        items = [item for item in items if any(
            str((a.get("author") or {}).get("id", "")).rsplit("/", 1)[-1] in ids and
            (a.get("author_position") == "first" if query_type == "first" else a.get("is_corresponding"))
            for a in item.get("authorships") or [])]
    results = [_openalex_to_result(item) for item in items]
    if query_type in {"combined", "keywords", "first", "corresponding"}:
        results = _filter_fields(results, query_type, text)
        return {"results": results[:page_size], "total": len(results), "provider": "OpenAlex",
                "note": "在本批候选题录中按字段核对"}
    total = int(((payload.get("meta") or {}).get("count")) or len(results))
    return {"results": results, "total": total, "provider": "OpenAlex"}


def _search_crossref(query_type: str, text: str, page: int, page_size: int,
                     year_from: Optional[int], year_to: Optional[int]) -> Dict[str, Any]:
    field = "query.bibliographic" if query_type in {"title", "natural"} else "query"
    params: Dict[str, Any] = {"rows": page_size, "offset": (page - 1) * page_size}
    if query_type == "title":
        params["query.title"] = text
    elif query_type == "doi":
        params["query.bibliographic"] = text
    elif query_type == "author":
        params["query.author"] = text
    else:
        params[field] = text
    if year_from or year_to:
        if year_from and year_to:
            params["filter"] = f"from-pub-date:{year_from}-01-01,until-pub-date:{year_to}-12-31"
        elif year_from:
            params["filter"] = f"from-pub-date:{year_from}-01-01"
        else:
            params["filter"] = f"until-pub-date:{year_to}-12-31"
    payload = _get(f"{CROSSREF_BASE_URL}/works", params)
    message = payload.get("message") or {}
    results = [_crossref_to_result(item) for item in message.get("items") or [] if item.get("title")]
    return {"results": results, "total": int(message.get("total-results") or len(results)),
            "provider": "Crossref"}


def _normalize_for_match(text: str) -> str:
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]+", "", (text or "").lower())


def _prioritize_exact(results: List[Dict[str, Any]], text: str, query_type: str) -> List[Dict[str, Any]]:
    """标题检索时把与输入等价的题录排到最前，其余保持接口原有顺序。"""
    if query_type != "title" or not results:
        return results
    needle = _normalize_for_match(text)
    if len(needle) < 6:
        return results
    exact = [item for item in results if _normalize_for_match(str(item.get("title") or "")) == needle]
    if not exact:
        return results
    rest = [item for item in results if item not in exact]
    return exact + rest


def search(query_type: str, text: str, page: int = 1, page_size: int = 10,
           year_from: Optional[int] = None, year_to: Optional[int] = None) -> Dict[str, Any]:
    """按标题/DOI/关键词/作者检索；OpenAlex 无结果时用 Crossref 兜底。"""
    query_type = (query_type or "title").strip().lower()
    if query_type not in SUPPORTED_QUERY_TYPES:
        raise LiteratureError(f"不支持的检索方式：{query_type}")
    text = (text or "").strip()
    if not text:
        raise LiteratureError("检索内容不能为空")
    page = max(1, int(page))
    page_size = max(1, min(int(page_size), PAGE_SIZE_MAX))

    if query_type == "doi":
        record = fetch_doi(text)
        if record and (year_from or year_to):
            year = record.get("year")
            if not year or (year_from and year < year_from) or (year_to and year > year_to):
                record = None
        return {"results": [record] if record else [], "total": 1 if record else 0,
                "provider": record.get("provider") if record else "OpenAlex", "note": ""}

    try:
        payload = _search_openalex(query_type, text, page, page_size, year_from, year_to)
        if payload["results"]:
            payload["results"] = _prioritize_exact(payload["results"], text, query_type)
            return payload
    except LiteratureError:
        if query_type in {"first", "corresponding", "institution", "fulltext"}:
            raise
    if query_type in {"first", "corresponding", "institution", "fulltext"}:
        return payload
    payload = _search_crossref(query_type, text, page, page_size, year_from, year_to)
    payload["results"] = _prioritize_exact(payload["results"], text, query_type)
    payload["note"] = "已使用 Crossref"
    if query_type != "natural":
        payload["results"] = _filter_fields(payload["results"], query_type, text)
        payload["total"] = len(payload["results"])
        payload["note"] += "，按本批题录核对字段"
    return payload


def fetch_doi(doi: str) -> Optional[Dict[str, Any]]:
    """按 DOI 取单条元数据：OpenAlex 优先，失败后 Crossref。"""
    normalized = normalize_doi(doi)
    if not normalized:
        raise LiteratureError("DOI 不能为空")
    try:
        payload = _get(f"{OPENALEX_BASE_URL}/works/doi:{normalized}")
        return _openalex_to_result(payload)
    except LiteratureRateLimited:
        pass
    except LiteratureError:
        pass
    try:
        payload = _get(f"{CROSSREF_BASE_URL}/works/{normalized}")
        message = payload.get("message") or {}
        if message:
            return _crossref_to_result(message)
    except LiteratureError:
        pass
    return None


def is_safe_pdf_url(url: str) -> bool:
    """只允许 http/https 公网地址，拒绝内网与本地回环。"""
    parsed = urlparse((url or "").strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1", "0.0.0.0"} or host.endswith(".local"):
        return False
    try:
        address = ip_address(host)
    except ValueError:
        return True
    return not (address.is_private or address.is_loopback or address.is_link_local)


def download_open_pdf(url: str, max_bytes: int) -> bytes:
    """下载开放获取 PDF，校验类型与大小；失败抛出明确异常。"""
    if not is_safe_pdf_url(url):
        raise LiteratureError("PDF 链接不是合法的公网地址，已跳过下载")
    try:
        response = requests.get(url, headers=_headers(), timeout=max(TIMEOUT, 20), stream=True)
    except requests.Timeout:
        raise LiteratureTimeout("下载开放获取 PDF 超时") from None
    except requests.RequestException as exc:
        raise LiteratureError(f"下载开放获取 PDF 失败：{exc}") from exc
    if response.status_code >= 400:
        raise LiteratureError(f"下载开放获取 PDF 失败：HTTP {response.status_code}")

    content_type = (response.headers.get("Content-Type") or "").lower()
    if "pdf" not in content_type and "octet-stream" not in content_type:
        raise LiteratureError(f"目标链接不是 PDF（{content_type or '未知类型'}）")

    chunks: List[bytes] = []
    size = 0
    for chunk in response.iter_content(65536):
        if not chunk:
            continue
        size += len(chunk)
        if size > max_bytes:
            raise LiteratureError("PDF 超过大小上限，已停止下载")
        chunks.append(chunk)
    data = b"".join(chunks)
    if not data.startswith(b"%PDF"):
        raise LiteratureError("下载内容不是有效 PDF 文件")
    return data
