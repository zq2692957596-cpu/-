"""OpenAlex 文献检索客户端。不支持的检索条件明确提示，不伪造结果。"""
from __future__ import annotations

import hashlib
from typing import Any, Dict, List, Optional, Tuple

import requests

from ..config import Settings
from ..models import Paper, SearchQuery
from ..utils import deduplicate, normalize_doi, now_iso
from .mock_data import MOCK_PAPERS


class RetrievalError(RuntimeError):
    """检索失败（网络、参数、配额等）。"""


class UnsupportedQueryError(RetrievalError):
    """检索式包含当前实现不支持的条件。"""


FIELD_MAP = {
    "title": "title.search",
    "author": "authorships.author.display_name.search",
    "authors": "authorships.author.display_name.search",
    "doi": "doi",
    "journal": "primary_location.source.display_name.search",
    "source": "primary_location.source.display_name.search",
}


def invert_abstract(inverted_index: Optional[Dict[str, List[int]]]) -> str:
    """还原 OpenAlex 倒排索引摘要。"""
    if not inverted_index:
        return ""
    pairs: List[Tuple[int, str]] = []
    for word, positions in inverted_index.items():
        for position in positions:
            pairs.append((position, word))
    pairs.sort(key=lambda item: item[0])
    return " ".join(word for _, word in pairs)


def build_filters(query: SearchQuery) -> Tuple[List[str], str, str]:
    """返回 (filter 列表, search 文本, 布尔支持说明)。"""
    filters: List[str] = []
    search_terms: List[str] = []
    note = ""

    for term in query.must:
        if ":" in term:
            key, value = term.split(":", 1)
            field = FIELD_MAP.get(key.strip().lower())
            if field:
                filters.append(f"{field}:{value.strip()}")
                continue
        search_terms.append(term.strip())

    if query.should:
        values = [term.strip() for term in query.should]
        filters.append("title.search:" + "|".join(values))
        note += "跨字段 OR 不受 OpenAlex filter 支持，已按题名 OR 处理；"

    for term in query.must_not:
        filters.append("-title.search:" + term.strip())
        note += "NOT 已按题名排除处理；"

    if query.year_from:
        filters.append(f"from_publication_date:{query.year_from}-01-01")
    if query.year_to:
        filters.append(f"to_publication_date:{query.year_to}-12-31")
    if query.types:
        filters.append("type:" + "|".join(query.types))
    if query.open_access_only:
        filters.append("open_access.is_oa:true")
    filters.append("is_retracted:false")

    if query.topic and not search_terms:
        search_terms.append(query.topic)
    return filters, " ".join(search_terms), note


class OpenAlexClient:
    def __init__(self, settings: Settings):
        self.settings = settings

    def _paper_id(self, item: Dict[str, Any]) -> str:
        if item.get("id"):
            return str(item["id"]).rsplit("/", 1)[-1]
        doi = normalize_doi(str(item.get("doi", "")))
        if doi:
            return "doi-" + hashlib.sha1(doi.encode()).hexdigest()[:12]
        return "local-" + hashlib.sha1(str(item.get("title", "")).encode()).hexdigest()[:12]

    def search(self, query: SearchQuery) -> List[Paper]:
        if self.settings.openalex_mock:
            return self._mock_search(query)

        filters, search_text, note = build_filters(query)
        query.boolean_note = note or "检索条件已按 OpenAlex 支持的语法转换。"

        params: Dict[str, Any] = {
            "per-page": min(max(query.page_size, 1), 200),
            "mailto": self.settings.openalex_mailto or None,
        }
        if filters:
            params["filter"] = ",".join(filters)
        if search_text:
            params["search"] = search_text
        params["sort"] = "relevance_score:desc" if query.sort == "relevance" else "publication_date:desc"
        params = {key: value for key, value in params.items() if value is not None}

        try:
            response = requests.get(
                f"{self.settings.openalex_base_url}/works",
                params=params,
                timeout=self.settings.openalex_timeout,
                headers={"User-Agent": f"textile-lit-agent/1.0 (mailto:{self.settings.openalex_mailto or 'unknown'})"},
            )
            response.raise_for_status()
            payload = response.json()
        except requests.RequestException as exc:
            raise RetrievalError(
                f"OpenAlex 检索失败：{exc}。检索条件已保留，可重试或改用本地 PDF 上传。"
            ) from exc

        papers = [self._to_paper(item, query.topic) for item in payload.get("results", [])]
        return papers

    def fetch_by_doi(self, doi: str) -> Optional[Paper]:
        normalized = normalize_doi(doi)
        if not normalized:
            return None
        if self.settings.openalex_mock:
            return next((self._to_paper(item, "") for item in MOCK_PAPERS
                         if normalize_doi(str(item["doi"])) == normalized), None)
        try:
            response = requests.get(
                f"{self.settings.openalex_base_url}/works/doi:{normalized}",
                timeout=self.settings.openalex_timeout,
            )
            response.raise_for_status()
            return self._to_paper(response.json(), "")
        except requests.RequestException as exc:
            raise RetrievalError(f"按 DOI 查询失败：{exc}") from exc

    def _to_paper(self, item: Dict[str, Any], topic: str) -> Paper:
        source = (item.get("primary_location") or {}).get("source") or {}
        authors = [str((entry.get("author") or {}).get("display_name", ""))
                   for entry in item.get("authorships", [])]
        keywords = deduplicate(
            [str(tag.get("display_name", "")) if isinstance(tag, dict) else str(tag)
             for tag in item.get("keywords", [])]
            + [str(topic) if topic else ""]
        )
        return Paper(
            paper_id=self._paper_id(item),
            title=str(item.get("title") or item.get("display_name") or "题名缺失"),
            authors=[author for author in authors if author],
            year=item.get("publication_year"),
            journal=str(source.get("display_name") or ""),
            doi=normalize_doi(str(item.get("doi") or "")),
            openalex_id=str(item.get("id") or ""),
            keywords=[keyword for keyword in keywords if keyword],
            abstract=(invert_abstract(item.get("abstract_inverted_index"))
                      or str(item.get("abstract") or "")),
            source_url=str(item.get("doi") or item.get("id") or ""),
            tags=["OpenAlex"],
            status="已入库",
        )

    def _mock_search(self, query: SearchQuery) -> List[Paper]:
        selected = []
        for item in MOCK_PAPERS:
            year = int(item["year"])
            if query.year_from and year < query.year_from:
                continue
            if query.year_to and year > query.year_to:
                continue
            selected.append(item)
        return [self._to_paper({**item, "id": f"https://openalex.org/mock{index}"}, query.topic)
                for index, item in enumerate(selected, start=1)]
