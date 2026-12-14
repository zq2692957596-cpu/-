"""摘要级主题聚类：TF-IDF + KMeans，保留离群点；无 sklearn 时降级为关键词分组。"""
from __future__ import annotations

import hashlib
from typing import Any, Dict, List

from ..config import Settings
from ..models import Paper, ThemeCluster
from ..utils import tokenize


def _fallback_clusters(papers: List[Paper], settings: Settings) -> List[ThemeCluster]:
    keywords = list(settings.extra.get("domain_keywords", []))
    grouped: Dict[str, List[Paper]] = {}
    for paper in papers:
        hits = [word for word in keywords if word in (paper.title + paper.abstract)]
        label = hits[0] if hits else "其他/未匹配关键词"
        grouped.setdefault(label, []).append(paper)
    clusters: List[ThemeCluster] = []
    for label, items in grouped.items():
        clusters.append(ThemeCluster(
            cluster_id="c-" + hashlib.sha1(label.encode()).hexdigest()[:8],
            label=label,
            paper_ids=[paper.paper_id for paper in items],
            representative_papers=[paper.title for paper in items[:3]],
            rationale="本地关键词分组（未使用机器学习聚类）",
            keyword_evidence=[label],
        ))
    return clusters


def cluster_papers(papers: List[Paper], settings: Settings) -> List[ThemeCluster]:
    if len(papers) < 2:
        return [ThemeCluster(
            cluster_id="c-single", label="单篇或未分组",
            paper_ids=[paper.paper_id for paper in papers],
            representative_papers=[paper.title for paper in papers],
            rationale="文献数量不足两项，未做聚类",
        )]

    try:
        from sklearn.cluster import KMeans
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.metrics.pairwise import cosine_similarity
    except ImportError:
        return _fallback_clusters(papers, settings)

    config = settings.extra.get("clustering", {})
    min_clusters = int(config.get("min_clusters", 2))
    max_clusters = int(config.get("max_clusters", 8))
    ngram_low, ngram_high = config.get("ngram_range", [2, 4])
    random_state = int(config.get("random_state", 42))

    documents = [f"{paper.title} {paper.abstract} {' '.join(paper.keywords)}" for paper in papers]
    vectorizer = TfidfVectorizer(
        analyzer="char", ngram_range=(int(ngram_low), int(ngram_high)),
        max_features=5000, min_df=1,
    )
    try:
        matrix = vectorizer.fit_transform(documents)
    except ValueError:
        return _fallback_clusters(papers, settings)

    k_max = min(max_clusters, len(papers) - 1)
    k = min(max(min_clusters, max(1, len(papers) // 3)), k_max)
    if k < 2:
        return _fallback_clusters(papers, settings)

    model = KMeans(n_clusters=k, random_state=random_state, n_init=10)
    labels = model.fit_predict(matrix)
    terms = vectorizer.get_feature_names_out()

    clusters: List[ThemeCluster] = []
    for cluster_index in range(k):
        indices = [i for i, label in enumerate(labels) if label == cluster_index]
        if not indices:
            continue
        center = model.cluster_centers_[cluster_index]
        top_terms = [str(terms[i]) for i in center.argsort()[-6:][::-1]]
        similarities = cosine_similarity(matrix[indices], center.reshape(1, -1)).ravel()
        ordered = sorted(zip(indices, similarities), key=lambda pair: pair[1])
        outliers = [papers[i].paper_id for i, sim in ordered[:1] if sim < 0.12] if len(indices) > 2 else []
        keyword_counts: Dict[str, int] = {}
        for index in indices:
            candidates = [str(keyword) for keyword in papers[index].keywords if keyword]
            candidates.append(str(papers[index].theme)) if papers[index].theme else None
            for keyword in candidates:
                keyword_counts[keyword] = keyword_counts.get(keyword, 0) + 1
        ranked_keywords = [word for word, _ in sorted(
            keyword_counts.items(), key=lambda item: (-item[1], item[0])
        )[:3]]
        label = (" / ".join(ranked_keywords) if ranked_keywords
                 else (" / ".join(top_terms[:3]) if top_terms else f"主题 {cluster_index + 1}"))
        clusters.append(ThemeCluster(
            cluster_id=f"c{cluster_index + 1}",
            label=label,
            paper_ids=[papers[i].paper_id for i in indices],
            representative_papers=[papers[i].title for i in indices[:3]],
            outlier_paper_ids=outliers,
            rationale=f"TF-IDF(char {ngram_low}-{ngram_high}) + KMeans(k={k})，按簇中心余弦相似度识别离群点",
            keyword_evidence=top_terms,
        ))
    return clusters
