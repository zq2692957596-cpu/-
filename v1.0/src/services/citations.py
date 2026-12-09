"""引用管理：GB/T 7714、APA、BibTeX 三种格式，DOI 去重，缺失字段显式标注。"""
from __future__ import annotations

from typing import Any, Dict, List

from ..models import Citation, Paper
from ..utils import deduplicate, normalize_doi


def _first_authors(authors: List[str]) -> str:
    if not authors:
        return "[缺失:作者]"
    if len(authors) <= 3:
        return ", ".join(authors)
    return f"{authors[0]}, et al."


def build_citations(papers: List[Paper], style: str = "GB/T 7714") -> List[Citation]:
    citations: List[Citation] = []
    seen_dois: set[str] = set()
    for paper in papers:
        doi = normalize_doi(paper.doi)
        if doi and doi in seen_dois:
            continue
        if doi:
            seen_dois.add(doi)
        missing = [name for name, value in {
            "作者": paper.authors, "题名": paper.title, "期刊": paper.journal,
            "年份": paper.year, "DOI": doi,
        }.items() if not value]
        citations.append(Citation(
            key=f"[{len(citations) + 1}]",
            authors=paper.authors,
            year=str(paper.year or ""),
            title=paper.title,
            journal=paper.journal,
            doi=doi,
            url=f"https://doi.org/{doi}" if doi else paper.source_url,
            missing_fields=missing,
        ))
    return citations


def format_reference(citation: Citation, style: str = "GB/T 7714") -> str:
    authors = _first_authors(citation.authors)
    year = citation.year or "[缺失:年份]"
    title = citation.title or "[缺失:题名]"
    journal = citation.journal or "[缺失:期刊]"
    doi = citation.doi or "[缺失:DOI]"

    if style == "APA":
        author_part = "; ".join(citation.authors) if citation.authors else "[缺失:作者]"
        return f"{author_part} ({year}). {title}. {journal}. {citation.url or doi}."

    if style == "BibTeX":
        key = "ref" + citation.key.strip("[]")
        fields = [
            f"  author = {{{'; '.join(citation.authors) or '[缺失:作者]'}}}",
            f"  title = {{{title}}}",
            f"  journal = {{{journal}}}",
            f"  year = {{{year}}}",
            f"  doi = {{{doi}}}",
        ]
        return f"@article{{{key},\n" + ",\n".join(fields) + "\n}"

    suffix = f". DOI: {doi}." if citation.doi else ". [缺失:DOI]"
    return f"{authors}. {title}[J]. {journal}, {year}{suffix}"


def render_references(citations: List[Citation], style: str = "GB/T 7714") -> str:
    if not citations:
        return "（无参考文献）"
    lines = [f"{citation.key} {format_reference(citation, style)}" for citation in citations]
    return "\n".join(lines)


def citation_index(citations: List[Citation]) -> Dict[str, str]:
    return {citation.key: citation.doi or citation.title for citation in citations}
