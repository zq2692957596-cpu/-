"""真实科研算法接入层：复用 v1.0 解析模块，使用本地可复现算法完成聚类、图谱与空白候选。"""
from __future__ import annotations

import csv
import hashlib
import io
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "v1.0") not in sys.path:
    sys.path.insert(0, str(ROOT / "v1.0"))

from src.clients.pdf import parse_pdf  # noqa: E402
from src.services.citations import build_citations, format_reference  # noqa: E402

PDF_SETTINGS = SimpleNamespace(
    pdf_max_size_mb=50, pdf_max_pages=200, ocr_enabled=False, ocr_lang="ch"
)

GAP_PATTERNS = {
    "limitation": r"局限|不足|缺乏|尚未|未解决|难以|问题在于",
    "challenge": r"挑战|瓶颈|困难|制约",
    "future work": r"未来|后续|下一步|建议|需要进一步",
    "research gap": r"研究空白|研究缺口|尚无人|未见报道",
}


def _make_id(value: str) -> str:
    return hashlib.sha1((value or "").strip().lower().encode("utf-8")).hexdigest()[:12]


def _field(row: Dict[str, str], *names: str) -> str:
    lowered = {str(key).strip().lower(): str(value or "").strip()
               for key, value in row.items()}
    for name in names:
        if name in lowered and lowered[name]:
            return lowered[name]
    return ""


def parse_csv_bytes(content: bytes) -> List[Dict[str, Any]]:
    text = content.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    result = []
    for row in reader:
        title = _field(row, "title", "题名", "标题")
        if not title:
            continue
        abstract = _field(row, "abstract", "摘要")
        year_raw = _field(row, "year", "年份", "publication_year")
        year = int(float(year_raw)) if re.match(r"^\d{4}", year_raw) else None
        doi = _field(row, "doi", "DOI")
        authors_raw = _field(row, "authors", "作者")
        keywords_raw = _field(row, "keywords", "关键词")
        journal = _field(row, "journal", "期刊")
        missing = [name for name, value in {
            "abstract": abstract, "year": year, "doi": doi, "authors": authors_raw,
            "keywords": keywords_raw, "journal": journal,
        }.items() if not value]
        result.append({
            "id": _make_id(doi or title),
            "title": title,
            "abstract": abstract,
            "year": year,
            "doi": doi,
            "authors": [item.strip() for item in re.split(r"[;,，；]", authors_raw) if item.strip()],
            "journal": journal,
            "keywords": [item.strip() for item in re.split(r"[;,，；]", keywords_raw) if item.strip()],
            "source": "CSV导入",
            "missing_fields": missing,
        })
    return result


def parse_pdf_file(path: Path) -> Dict[str, Any]:
    parsed = parse_pdf(path, PDF_SETTINGS)
    text = parsed.full_text
    first_line = next(
        (line.strip() for page in parsed.pages
         for line in str(page.get("text", "")).splitlines() if len(line.strip()) > 8),
        "题名未提取，请手动补录",
    )[:300]
    year_match = re.search(r"(19|20)\d{2}", text[:3000])
    doi_match = re.search(r"10\.\d{4,9}/[-._;()/:A-Za-z0-9]+", text)
    abstract = " ".join(str(page.get("text", ""))[:3000] for page in parsed.pages[:2]).strip()
    missing = [name for name, value in {
        "abstract": abstract, "year": year_match.group(0) if year_match else "",
        "doi": doi_match.group(0) if doi_match else "",
    }.items() if not value]
    return {
        "id": "pdf-" + parsed.file_hash[:12],
        "title": first_line,
        "abstract": abstract,
        "year": int(year_match.group(0)) if year_match else None,
        "doi": doi_match.group(0).rstrip(".,") if doi_match else "",
        "authors": [],
        "journal": "",
        "keywords": [],
        "source": "PDF导入",
        "missing_fields": missing + ([] if parsed.status == "成功" else [f"解析:{parsed.status}"]),
    }


def cluster_abstracts(documents: List[Dict[str, Any]], nr_topics: int = 8) -> List[Dict[str, Any]]:
    """本地可复现的摘要聚类（TF-IDF + KMeans）；BERTopic 接入后替换此实现。"""
    if len(documents) < 2:
        if not documents:
            return []
        return [{
            "id": "t1", "label": "未分组", "count": 1,
            "keywords": list(documents[0].get("keywords", []))[:5],
            "representative_docs": [documents[0]["id"]], "outlier_docs": [],
            "trend": _topic_trend(documents, [documents[0]["id"]]),
        }]
    try:
        from sklearn.cluster import KMeans
        from sklearn.feature_extraction.text import TfidfVectorizer
    except ImportError:
        return [{
            "id": "t1", "label": "全部文献", "count": len(documents),
            "keywords": [], "representative_docs": [doc["id"] for doc in documents[:3]],
            "outlier_docs": [], "trend": [],
        }]

    corpus = [f"{doc.get('title','')} {doc.get('abstract','')} {' '.join(doc.get('keywords',[]))}"
              for doc in documents]
    vectorizer = TfidfVectorizer(analyzer="char", ngram_range=(2, 4), max_features=6000, min_df=1)
    try:
        matrix = vectorizer.fit_transform(corpus)
    except ValueError:
        return []
    k = max(2, min(nr_topics, len(documents) - 1, max(2, len(documents) // 3)))
    model = KMeans(n_clusters=k, random_state=42, n_init=10)
    labels = model.fit_predict(matrix)

    topics = []
    for index in range(k):
        ids = [documents[i]["id"] for i, label in enumerate(labels) if label == index]
        if not ids:
            continue
        keyword_counter: Counter = Counter()
        for doc in documents:
            if doc["id"] in ids:
                keyword_counter.update(doc.get("keywords", []))
        keywords = [word for word, _ in keyword_counter.most_common(6)]
        label = " / ".join(keywords[:3]) if keywords else f"主题 {index + 1}"
        topics.append({
            "id": f"t{index + 1}",
            "label": label,
            "count": len(ids),
            "keywords": keywords,
            "representative_docs": ids[:3],
            "outlier_docs": ids[:1] if len(ids) > 3 else [],
            "trend": _topic_trend(documents, ids),
        })
    topics.sort(key=lambda topic: topic["count"], reverse=True)
    for index, topic in enumerate(topics, start=1):
        topic["id"] = f"t{index}"
    return topics


def _topic_trend(documents: List[Dict[str, Any]], ids: List[str]) -> List[Dict[str, Any]]:
    counts: Counter = Counter()
    for doc in documents:
        if doc["id"] in ids and doc.get("year"):
            counts[int(doc["year"])] += 1
    return [{"year": year, "count": counts[year]} for year in sorted(counts)]


def build_package(documents: List[Dict[str, Any]], topics: List[Dict[str, Any]],
                  gaps: List[Dict[str, Any]]) -> str:
    citations = build_citations([
        type("D", (), {
            "paper_id": doc["id"], "title": doc["title"], "authors": doc.get("authors", []),
            "year": doc.get("year"), "journal": doc.get("journal", ""), "doi": doc.get("doi", ""),
            "source_url": "",
        })() for doc in documents
    ])
    lines = ["# 文献综述素材包", "", "> 由真实导入数据生成；所有结论需人工核验。", ""]
    for topic in topics:
        lines.extend([f"## {topic['label']}（{topic['count']} 篇）", ""])
        lines.extend(f"- {doc['title']}" for doc in documents
                     if doc["id"] in topic["representative_docs"])
        lines.append("")
        for doc in documents:
            if doc["id"] in topic["representative_docs"] and doc.get("abstract"):
                lines.extend([f"> {doc['abstract'][:600]}", ""])
    lines.extend(["## 候选研究线索", ""])
    lines.extend(f"- {gap['question']}（{gap['type']}，匹配 {gap['match_count']} 次）" for gap in gaps[:10])
    lines.extend(["", "## 参考文献", ""])
    lines.extend(format_reference(citation) for citation in citations)
    return "\n".join(lines)


def find_gaps(documents: List[Dict[str, Any]], topics: List[Dict[str, Any]],
              reports: Optional[Dict[str, Dict[str, Any]]] = None) -> List[Dict[str, Any]]:
    """融合摘要、聚类主题与 AI 精读结果，输出至多 5 条可核验候选。"""
    if len(documents) < 2:
        return []
    reports = reports or {}
    candidates: List[Dict[str, Any]] = []
    seen: set[str] = set()
    topic_of = {doc["id"]: topic["id"] for topic in topics for doc in documents
                if doc["id"] in topic["representative_docs"] or topic["id"] == doc.get("topic_id")}
    topic_labels = {topic["id"]: topic.get("label", "") for topic in topics}
    directions = {
        "limitation": "补充对照实验或长期稳定性验证",
        "challenge": "建立标准化测试与可重复实验条件",
        "future work": "按作者建议开展后续验证",
        "research gap": "系统检索相关文献并设计针对性研究",
    }

    for doc in documents:
        report = reports.get(doc["id"]) or {}
        fields = report.get("fields") or {}
        materials: List[tuple] = [
            (sentence.strip(), "摘要") for sentence in re.split(r"[。；;！？\n]", doc.get("abstract", ""))
        ]
        for key in ("limitations", "future_work"):
            value = str(fields.get(key) or "").strip()
            if value and value != "未提及":
                materials.append((value, f"AI精读·{key}"))

        for sentence, origin in materials:
            if len(sentence) < 8:
                continue
            matched = [name for name, pattern in GAP_PATTERNS.items() if re.search(pattern, sentence)]
            if not matched:
                continue
            key = sentence[:40]
            if key in seen:
                continue
            seen.add(key)
            patterns = [GAP_PATTERNS[name] for name in matched]
            match_count = sum(
                1 for other in documents
                if any(re.search(pattern, other.get("abstract", "")) for pattern in patterns)
            )
            support = [{
                "doc_id": doc["id"],
                "paper_id": doc.get("paper_id") or doc["id"],
                "title": doc["title"],
                "quote": sentence,
                "locator": origin,
                "page": 0,
            }]
            for evidence in report.get("evidence") or []:
                if evidence.get("field") in ("limitations", "future_work", "results"):
                    page = int(evidence.get("page") or 0)
                    support.append({
                        "doc_id": doc["id"],
                        "paper_id": doc.get("paper_id") or doc["id"],
                        "title": doc["title"],
                        "quote": str(evidence.get("quote") or ""),
                        "locator": f"第{page}页" if page else "AI精读证据",
                        "page": page,
                    })
            counter = []
            for other in documents:
                if other["id"] == doc["id"]:
                    continue
                other_report = reports.get(other["id"]) or {}
                for evidence in other_report.get("evidence") or []:
                    if evidence.get("field") in ("results", "conclusion") and evidence.get("quote"):
                        page = int(evidence.get("page") or 0)
                        counter.append({
                            "doc_id": other["id"],
                            "paper_id": other.get("paper_id") or other["id"],
                            "title": other["title"],
                            "quote": str(evidence["quote"]),
                            "locator": f"第{page}页" if page else "AI精读证据",
                            "page": page,
                        })
                        break
                if len(counter) >= 2:
                    break
            topic_id = doc.get("topic_id") or topic_of.get(doc["id"])
            level = "高" if match_count >= 3 or len(support) >= 3 else "中" if match_count == 2 or len(support) == 2 else "低"
            candidates.append({
                "id": "gap-" + _make_id(doc["id"] + sentence)[:10],
                "question": sentence + "？",
                "type": matched[0],
                "topic_id": topic_id,
                "status": "待核验",
                "evidence_sentence": sentence,
                "source_doc_id": doc["id"],
                "source_title": doc["title"],
                "doi": doc.get("doi", ""),
                "match_count": match_count,
                "verification_note": "",
                "name": sentence[:24] + ("…" if len(sentence) > 24 else ""),
                "progress": str(fields.get("overview") or doc.get("abstract", ""))[:200],
                "unresolved": sentence,
                "support_evidence": support[:6],
                "counter_evidence": counter,
                "potential_direction": directions.get(matched[0], "结合原文进一步验证"),
                "evidence_level": level,
                "human_status": "待人工核验",
                "search_scope": f"{len(documents)} 篇文献" + (
                    f" · {topic_labels.get(topic_id, '')}" if topic_id else ""),
            })
    candidates.sort(key=lambda item: (len(item["support_evidence"]), item["match_count"]), reverse=True)
    return candidates[:5]


def _keywords(doc: Dict[str, Any]) -> List[str]:
    words = list(doc.get("keywords", []))
    text = doc.get("abstract", "")
    words.extend(re.findall(r"[A-Za-z][A-Za-z0-9-]{2,}", text.lower()))
    words.extend("".join(part) for part in re.findall(r"([\u4e00-\u9fff]{2,4})", text))
    return list(dict.fromkeys(words))[:12]


def build_graph(documents: List[Dict[str, Any]], topics: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    freq: Counter = Counter()
    doc_keywords: Dict[str, List[str]] = {}
    for doc in documents:
        words = _keywords(doc)
        doc_keywords[doc["id"]] = words
        freq.update(words)
    top_words = [word for word, _ in freq.most_common(40)]
    if not top_words:
        return [], []
    cooc: Dict[Tuple[str, str], int] = defaultdict(int)
    for words in doc_keywords.values():
        subset = [word for word in words if word in top_words]
        for i, left in enumerate(subset):
            for right in subset[i + 1:]:
                cooc[tuple(sorted((left, right)))] += 1

    n = len(top_words)
    if n >= 3:
        from sklearn.manifold import MDS
        weights = np.array([[cooc.get(tuple(sorted((a, b))), 0) for b in top_words]
                            for a in top_words], dtype=float)
        distance = 1.0 / (1.0 + weights)
        np.fill_diagonal(distance, 0.0)
        # sklearn >= 1.4 移除 dissimilarity，改用 metric；旧版本回退到 dissimilarity
        kwargs = dict(n_components=2, random_state=42, normalized_stress=False)
        try:
            coords = MDS(metric="precomputed", **kwargs).fit_transform(distance)
        except TypeError:
            coords = MDS(dissimilarity="precomputed", **{
                k: v for k, v in kwargs.items() if k != "normalized_stress"
            }).fit_transform(distance)
    else:
        coords = np.array([[i * 2.0, 0.0] for i in range(n)])

    topic_of_word: Dict[str, str] = {}
    for topic in topics:
        for word in topic.get("keywords", []):
            topic_of_word[word] = topic["id"]
    nodes = [{
        "id": word,
        "label": word,
        "size": int(freq[word]),
        "frequency": int(freq[word]),
        "topic_id": topic_of_word.get(word),
        "x": float(coords[i][0]),
        "y": float(coords[i][1]),
    } for i, word in enumerate(top_words)]
    links = [{"source": a, "target": b, "weight": int(weight)}
             for (a, b), weight in cooc.items() if weight >= 1]
    return nodes, links


def trend_series(documents: List[Dict[str, Any]], topics: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    years = sorted({doc["year"] for doc in documents if doc.get("year")})
    series = []
    for topic in topics or [{"id": "all", "label": "全部文献"}]:
        counts = Counter()
        for doc in documents:
            if doc.get("year") and (not topics or doc.get("topic_id") == topic["id"]):
                counts[int(doc["year"])] += 1
        values = [{"year": year, "count": counts.get(year, 0)} for year in years]
        series.append({"topic_id": topic["id"], "label": topic["label"], "values": values})
    return series
