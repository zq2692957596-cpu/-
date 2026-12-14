"""文献去重与主题相关性筛查。"""
from __future__ import annotations

import hashlib
from typing import Any, Dict, List, Tuple

from ..config import Settings
from ..models import Paper
from ..utils import clamp, deduplicate, normalize_doi, tokenize


def relevance_score(paper: Paper, topic: str, domain_keywords: List[str]) -> Tuple[float, List[str]]:
    """基于主题词与领域词的覆盖率计算相关度，返回 (0-1 分数, 命中词)。"""
    topic_tokens = set(tokenize(topic))
    domain_tokens = set(tokenize(" ".join(domain_keywords)))
    text_tokens = set(tokenize(" ".join([paper.title, paper.abstract, " ".join(paper.keywords)])))
    hits = sorted((topic_tokens & text_tokens) | (domain_tokens & text_tokens))
    if not topic_tokens and not domain_tokens:
        return 0.0, []
    topic_coverage = len(topic_tokens & text_tokens) / max(1, len(topic_tokens))
    domain_coverage = len(domain_tokens & text_tokens) / max(1, len(domain_tokens))
    score = clamp(0.7 * topic_coverage + 0.3 * domain_coverage)
    return round(score, 4), hits[:12]


def screen_topic(paper: Paper, topic: str, settings: Settings) -> Tuple[str, float, str]:
    """返回 (相关性标签, 分数, 判定依据)。弱相关/无法判断时不自动入库。"""
    keywords = list(settings.extra.get("domain_keywords", []))
    score, hits = relevance_score(paper, topic, keywords)
    threshold = float(settings.extra.get("retrieval", {}).get("relevance_threshold", 0.15))
    if score >= threshold:
        label = "相关"
    elif score >= threshold * 0.4:
        label = "潜在交叉"
    elif hits:
        label = "关联弱"
    else:
        label = "无法判断"
    basis = f"命中词：{', '.join(hits) if hits else '无'}；相关度 {score:.2f}（阈值 {threshold}）"
    return label, score, basis


def deduplicate_papers(papers: List[Paper]) -> Tuple[List[Paper], List[Dict[str, str]]]:
    """按 DOI / OpenAlex ID / 文件哈希去重；疑似同题不同版本只提示不合并。"""
    seen: Dict[str, Paper] = {}
    result: List[Paper] = []
    notes: List[Dict[str, str]] = []

    for paper in papers:
        doi = normalize_doi(paper.doi)
        keys = [key for key in (doi, paper.openalex_id, paper.file_hash) if key]
        title_key = "title-" + hashlib.sha1(paper.title.strip().lower().encode()).hexdigest()[:12]
        matched = next((seen[key] for key in keys + [title_key] if key in seen), None)
        if matched:
            notes.append({
                "paper_id": paper.paper_id,
                "title": paper.title,
                "action": "跳过重复",
                "reason": f"与 {matched.paper_id} 的 DOI / OpenAlex ID / 文件哈希 / 题名一致",
            })
            continue
        result.append(paper)
        for key in keys + [title_key]:
            seen[key] = paper
    return result, notes


def rank_papers(papers: List[Paper], topic: str, settings: Settings) -> List[Paper]:
    keywords = list(settings.extra.get("domain_keywords", []))
    for paper in papers:
        score, hits = relevance_score(paper, topic, keywords)
        paper.relevance_score = score
        paper.tags = deduplicate(paper.tags + ([f"命中:{词}" for 词 in hits[:5]]))
    return sorted(papers, key=lambda paper: paper.relevance_score, reverse=True)
