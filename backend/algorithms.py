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
GAP_TYPE_LABELS = {
    "limitation": "研究局限",
    "challenge": "技术挑战",
    "future work": "后续方向",
    "research gap": "研究空白",
}
GAP_FIELD_LABELS = {
    "limitations": "精读·研究局限",
    "future_work": "精读·未来方向",
    "results": "精读·结果",
    "conclusion": "精读·结论",
}
# 只有价值判断、没有具体问题的套话，不能当作研究空白候选。
GAP_BOILERPLATE_PATTERNS = (
    r"提供了?(理论|方法|思路|技术|实践)?(参考|借鉴|依据|支撑|基础|方向|视角)",
    r"(奠定|打下)了?.{0,16}(基础|根基)",
    r"(具有|有)(重要|一定)?(的)?(参考|指导|借鉴|理论)(价值|意义)",
    r"(开辟|提供)了?.{0,12}(新)?(思路|视角|视野|方向)",
    r"(启发|助力|推动|促进)了?.{0,16}(研发|研究|发展|创新)",
    r"旨在.{0,24}(梳理|提供|探讨|讨论)",
)
# “未提及未来计划”只是资料缺失，不能据此推断研究空白。
GAP_MISSING_PLAN_PATTERNS = (
    r"(未|没有|尚未|并未)(提及|说明|涉及|给出|报道|明确).{0,12}(未来|后续|下一步|研究计划|实验计划|计划)",
    r"(未来|后续)(的)?(研究|工作|实验)?(计划|安排|方向)?.{0,8}(未提及|未说明|未明确|不明确|尚不清楚|未给出|缺失)",
    r"(作者|本文|文中|本研究|该研究|文献).{0,8}(未|没有|尚未)(提及|说明|提出|给出).{0,12}(未来|后续|下一步|计划)",
    r"未提及.{0,4}(具体)?(的)?(未来|后续|下一步|研究|实验)?(研究|工作|实验)?计划",
)
# 只有“未来工作”类命中时，必须给出具体待办动作，泛泛而谈不算问题。
GAP_CONCRETE_NEED_PATTERN = (
    r"需(要)?|有待|尚需|亟需|急需|亟待|必须|应(当)?(进一步|加强|开展|采用|建立|关注)|建议(进一步|后续|开展|加强|采用|建立)"
)
_GAP_CUE_RE = re.compile(
    r"局限|不足|缺乏|缺少|尚未|未解决|未明确|未进行|未开展|未验证|未考虑|难以|无法|不能|"
    r"问题在于|问题|挑战|瓶颈|制约|困难|有待|尚需|亟需|急需|需要进一步|仍需|受限于|限制了|矛盾|不平衡|空白|缺口|不清楚|不明确"
)
_GAP_TITLE_PREFIX_RE = re.compile(
    r"^(然而|但是|但|此外|同时|另外|因此|所以|其中|目前|当前|近年来|现阶段|总体上|总的来说|"
    r"本文|文中|本研究|该研究|该项研究|作者|研究(表明|发现|指出|认为)?|文献|有研究|现有研究|"
    r"而且|并且|综上|可见|值得注意的是)[，,：:\s]*"
)
_GAP_ACTION_VERBS = (
    "解决|明确|厘清|揭示|阐明|验证|开展|进行|建立|实现|关注|考虑|满足|兼顾|达到|形成|构建|制备|获得|突破|改善|提升|提高|降低"
)


def _clean_text(value: Any) -> str:
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    # PDF 抽取常在汉字之间留空格，展示前收紧
    text = re.sub(r"(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])", "", text)
    return text.strip("“”\"'‘’ ")


def _strip_title_prefix(text: str) -> str:
    value = text.strip(" ，,：:")
    while True:
        updated = _GAP_TITLE_PREFIX_RE.sub("", value).strip(" ，,：:")
        if updated == value or not updated:
            return value
        value = updated


def _is_noise_gap(sentence: str, matched: List[str]) -> bool:
    """排除价值性套话、仅凭“未提及未来计划”的推断，以及没有具体动作的空泛方向。"""
    if any(re.search(pattern, sentence) for pattern in GAP_BOILERPLATE_PATTERNS):
        return True
    if any(re.search(pattern, sentence) for pattern in GAP_MISSING_PLAN_PATTERNS):
        return True
    if matched == ["future work"] and not re.search(GAP_CONCRETE_NEED_PATTERN, sentence):
        return True
    return False


def _core_clause(sentence: str) -> str:
    parts = [part.strip(" ，,：:") for part in re.split(r"[，,；;。！？!?\n]", sentence)]
    parts = [part for part in parts if part]
    if not parts:
        return sentence.strip()
    for part in parts:
        candidate = _strip_title_prefix(part)
        if _GAP_CUE_RE.search(candidate):
            return candidate
    return _strip_title_prefix(parts[0])


def _finish_question(core: str) -> str:
    core = re.sub(r"[？?]+$", "", core.strip(" ，,：:；;。？?\"“”"))
    if not core:
        return ""
    if len(core) > 30:
        core = core[:29].rstrip("，,；;、的") + "…"
    if re.match(r"^(如何|怎样|为什么|为何)", core):
        return f"{core}？"
    return f"如何{core}？"


def _gap_question(sentence: str, matched_type: str) -> str:
    """把摘录句子提炼成简短、具体的问题标题（规则化，可离线复现）。"""
    clause = _core_clause(sentence)
    clause = re.sub(r"^(由于|因为|鉴于|随着)[^，,]{0,30}$", "", clause).strip(" ，,：:")
    clause = re.sub(r"(等(问题|挑战|瓶颈|局限|不足)?|的现象|现象|等方面)+$", "", clause).strip(" ，,：: ")
    if not clause:
        clause = _strip_title_prefix(sentence)
    # 1) “X 难以/无法/不能 Y” → “如何（让 X）Y？”
    hits = list(re.finditer(r"难以|无法|不能|未能", clause))
    if hits:
        hit = hits[-1]
        link = hit.group(0)
        prefix = clause[:hit.start()].strip(" ，,：:、的")
        tail = clause[hit.end():].strip(" ，,：:、的")
        if prefix:
            local = re.split(r"[、，,；;]", prefix)[-1].strip(" ，,：:、的")
            if not local:
                local = prefix
            local = re.sub(r"(?:仍然|仍|依然|还|也|却)+$", "", local).strip(" ，,：:、的")
            split = re.split(r"(?:仍存在|存在|仍面临|面临|仍是|依然是|成为|是)", local)
            if len(split) > 1:
                subject = split[0].strip(" ，,：:、的")
                focus = split[-1].strip(" ，,：:、的")
                if focus and len(focus + tail) <= 24:
                    return _finish_question(f"如何{tail}{focus}")
                if subject and len(subject) + len(tail) <= 22:
                    return _finish_question(f"如何让{subject}{tail}")
                return _finish_question(f"如何{tail}")
            if re.search(r"(难以|无法|不能|未能)", local):
                return _finish_question(f"如何{tail}")
            if local.endswith(("后", "时", "中", "下", "内", "期间")) and len(local) <= 10:
                return _finish_question(f"如何解决{local}{link}{tail}的问题")
            if len(local) + len(tail) <= 22:
                return _finish_question(f"如何让{local}{tail}")
        return _finish_question(f"如何{tail}")
    # 2) “缺乏 X” → “如何弥补 X 的不足？”
    match = re.search(r"(?:缺乏|缺少|匮乏)(.+)$", clause)
    if match:
        tail = match.group(1).strip(" ，,：:、的")
        if tail and len(tail) <= 20:
            return _finish_question(f"如何弥补{tail}的不足")
    # 3) “尚未/未 + 动作” → “如何 + 动作？”
    match = re.search(rf"(?:尚未|并未|还未|没有|暂无|未)(?:能|可|进一步)?({_GAP_ACTION_VERBS})(.+)$", clause)
    if match:
        verb = match.group(1)
        tail = match.group(2).strip(" ，,：:、的")
        if tail:
            if verb in ("开展", "进行"):
                return _finish_question(f"如何开展{tail}")
            return _finish_question(f"如何{verb}{tail}")
    # 4) “有待/尚需/亟需/需要 X” → “如何 X？”
    match = re.search(
        r"(?:有待|尚需|亟需|急需|亟待|仍需|需要进一步|需要|需(?=[提高开发建立实现解决加强降低减少拓展构建关注开展采用]))(.+)$",
        clause,
    )
    if match:
        tail = re.sub(r"^(进一步|继续|加强)", "", match.group(1).strip(" ，,：:、的"))
        if tail:
            return _finish_question(f"如何{tail}")
    # 5) “X 存在/面临/仍是（局限/挑战/瓶颈…）” → “如何改善/突破 X？”
    match = re.search(
        r"^(.+?)(?:还)?(?:仍存在|存在|仍面临|面临|仍是|依然是|成为|构成)(?:着|了)?"
        r"(?:不少|许多|诸多|一些|一定|明显|严重|较大)?(?:的)?"
        r"(局限|不足|挑战|瓶颈|制约|问题|难题|难点|矛盾|风险|空白|缺口)",
        clause,
    )
    if match:
        subject = match.group(1).strip(" ，,：:的")
        kind = match.group(2)
        if subject and len(subject) <= 24:
            if kind in ("挑战", "瓶颈", "制约", "难题", "难点"):
                return _finish_question(f"如何突破{subject}")
            if kind in ("问题", "矛盾", "风险"):
                return _finish_question(f"如何解决{subject}存在的{kind}")
            if kind in ("空白", "缺口"):
                return _finish_question(f"如何填补{subject}的{kind}")
            return _finish_question(f"如何改善{subject}")
    # 6) “受限于 X” / “限制了 Y”
    match = re.search(r"受限(?:于|于)?(.+)$", clause)
    if match:
        return _finish_question(f"如何突破{match.group(1).strip(' ，,：:的')}的限制")
    match = re.search(r"(?:限制了|制约了|影响了)(.+)$", clause)
    if match:
        return _finish_question(f"如何解决{match.group(1).strip(' ，,：:的')}受限的问题")
    # 7) 兜底：保留具体问题短语
    fallback = re.sub(r"^(问题|关键|难点|瓶颈|挑战|矛盾)在于", "", clause)
    fallback = re.sub(r"^(仍|依然|还|也|都|存在|面临|有)+", "", fallback).strip(" ，,：:的")
    return _finish_question(f"如何解决{fallback}")


def _gap_summary(sentence: str, matched_type: str) -> str:
    """紧凑卡片的一句话说明：去套话后的浓缩陈述，不复述整段原文。"""
    text = _strip_title_prefix(_clean_text(sentence))
    text = re.sub(r"^(由于|因为)[^，,]{1,30}[，,]", "", text)
    label = GAP_TYPE_LABELS.get(matched_type, "研究线索")
    body = text.rstrip("。；;，, ")
    if len(body) > 52:
        body = body[:50].rstrip("，,；;、 ") + "…"
    return f"{label}：{body}。" if not body.endswith("…") else f"{label}：{body}"


def _norm_quote(value: Any) -> str:
    return re.sub(r"[\s，,。；;：:、（）()“”\"'‘’·\-—]+", "", str(value or ""))


def _append_evidence(items: List[Dict[str, Any]], seen: List[str], item: Dict[str, Any]) -> bool:
    """同一段原文只保留一次：去空白标点后相同或互相包含的摘录视为重复。"""
    quote = _clean_text(item.get("quote"))
    key = _norm_quote(quote)
    if len(key) < 6:
        return False
    if any(key in existing or existing in key for existing in seen):
        return False
    seen.append(key)
    record = dict(item)
    record["quote"] = quote
    items.append(record)
    return True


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
    lines = ["# 文献综述素材包", "", "> 由真实导入数据生成；AI 结果仅供科研参考，正式引用时请以原始文献为准。", ""]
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
    """融合摘要、聚类主题与 AI 精读结果，输出至多 5 条候选研究方向；证据不足时返回 0 条。"""
    if len(documents) < 2:
        return []
    reports = reports or {}
    candidates: List[Dict[str, Any]] = []
    seen: set[str] = set()
    seen_titles: set[str] = set()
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
            (_clean_text(sentence), "摘要")
            for sentence in re.split(r"[。；;！？\n]", doc.get("abstract", "") or "")
        ]
        for key in ("limitations", "future_work"):
            value = _clean_text(fields.get(key))
            if value and value != "未提及":
                label = GAP_FIELD_LABELS.get(key, f"AI精读·{key}")
                for sentence in re.split(r"[。；;！？\n]", value):
                    sentence = sentence.strip()
                    if sentence:
                        materials.append((sentence, label))

        for sentence, origin in materials:
            if len(sentence) < 8:
                continue
            matched = [name for name, pattern in GAP_PATTERNS.items() if re.search(pattern, sentence)]
            if not matched or _is_noise_gap(sentence, matched):
                continue
            key = sentence[:40]
            if key in seen:
                continue
            title = _gap_question(sentence, matched[0])
            if not title or title in seen_titles:
                continue
            seen.add(key)
            seen_titles.add(title)
            patterns = [GAP_PATTERNS[name] for name in matched]
            match_count = sum(
                1 for other in documents
                if any(re.search(pattern, other.get("abstract", "") or "") for pattern in patterns)
            )
            support: List[Dict[str, Any]] = []
            seen_quotes: List[str] = []
            _append_evidence(support, seen_quotes, {
                "doc_id": doc["id"],
                "paper_id": doc.get("paper_id") or doc["id"],
                "title": doc["title"],
                "quote": sentence,
                "locator": origin,
                "page": 0,
            })
            for evidence in report.get("evidence") or []:
                if evidence.get("field") not in ("limitations", "future_work"):
                    continue
                page = int(evidence.get("page") or 0)
                label = GAP_FIELD_LABELS.get(str(evidence.get("field")), "AI精读证据")
                locator = f"第{page}页 · {label}" if page else label
                _append_evidence(support, seen_quotes, {
                    "doc_id": doc["id"],
                    "paper_id": doc.get("paper_id") or doc["id"],
                    "title": doc["title"],
                    "quote": evidence.get("quote"),
                    "locator": locator,
                    "page": page,
                })
                if len(support) >= 6:
                    break
            counter: List[Dict[str, Any]] = []
            counter_quotes: List[str] = []
            for other in documents:
                if other["id"] == doc["id"]:
                    continue
                other_report = reports.get(other["id"]) or {}
                for evidence in other_report.get("evidence") or []:
                    if evidence.get("field") in ("results", "conclusion") and evidence.get("quote"):
                        page = int(evidence.get("page") or 0)
                        label = GAP_FIELD_LABELS.get(str(evidence.get("field")), "AI精读证据")
                        locator = f"第{page}页 · {label}" if page else label
                        _append_evidence(counter, counter_quotes, {
                            "doc_id": other["id"],
                            "paper_id": other.get("paper_id") or other["id"],
                            "title": other["title"],
                            "quote": evidence.get("quote"),
                            "locator": locator,
                            "page": page,
                        })
                        break
                if len(counter) >= 2:
                    break
            topic_id = doc.get("topic_id") or topic_of.get(doc["id"])
            support_docs = {item.get("doc_id") for item in support if item.get("doc_id")}
            signals = max(len(support_docs), match_count)
            level = "高" if signals >= 3 else "中" if signals == 2 else "低"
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
                "name": title,
                "summary": _gap_summary(sentence, matched[0]),
                "progress": _clean_text(fields.get("overview") or doc.get("abstract", ""))[:200],
                "unresolved": sentence,
                "support_evidence": support[:6],
                "counter_evidence": counter,
                "potential_direction": directions.get(matched[0], "结合原文进一步验证"),
                "evidence_level": level,
                "human_status": "待人工核验",
                "search_scope": f"{len(documents)} 篇文献" + (
                    f" · {topic_labels.get(topic_id, '')}" if topic_id else ""),
            })
    candidates.sort(
        key=lambda item: (len({e.get("doc_id") for e in item["support_evidence"]}), item["match_count"]),
        reverse=True,
    )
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
