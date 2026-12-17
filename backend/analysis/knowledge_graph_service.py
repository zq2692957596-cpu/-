"""文献知识图谱：只读的多文献关键词网络。

移植自知识图谱独立应用的核心算法（纺织中英同义术语归一 + 句级共现），
数据源改为本项目的文献库：优先使用 PDF 解析出的逐页原文，其次使用 AI 精读报告
里的字段与原文证据，最后退回题录摘要与关键词。

约束：
- 只读：不写数据库、不调用大模型、不发起网络请求；
- 词频与共现只反映文本出现情况，不代表因果或已验证的科研结论；
- 颜色不在后端硬编码，统一交给前端按全站 CSS 变量渲染。
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import unicodedata
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

VERSION = "k04-keyword-graph-v1"

# 同一概念的中英别名表：只做同义归一，不做翻译或推断
GLOSSARY = """
PEDOT:PSS|pedot:pss|pedot/pss|pedot–pss
碲纳米线|tellurium nanowires|tellurium nanowire|te nanowires|te nanowire|te nws|te nw|pc-te nws
湿法纺丝|wet spinning|wet spun|wet-spinning|wet-spun
热电|thermoelectric|thermoelectrics|热电
热电发电器|thermoelectric generator|thermoelectric generators|f-teg|tegs|teg|热电发电器
PEDOT|pedot
PSS|pss
PDDA|pdda
温度|temperature|temperatures|温度
电阻|resistance|电阻
电极|electrode|electrodes|电极
信号|signal|signals|信号
凝胶|gel|gels|凝胶
凝聚体|coacervate|coacervates|凝聚体
输出|output|outputs|输出
塞贝克系数|seebeck coefficient|seebeck coefficients|seebeck系数|塞贝克系数
电导率|electrical conductivity|electric conductivity|电导率|导电率
功率因子|power factor|power factors|功率因子
热导率|thermal conductivity|热导率|导热率
输出功率|output power|输出功率
功率密度|power density|power densities|功率密度
电压|voltage|voltages|电压
电流|electric current|output current|电流
电流密度|current density|电流密度
柔性|flexibility|flexible|柔性
可穿戴|wearable|wearables|可穿戴
织物|fabric|fabrics|织物
纤维|fiber|fibers|fibre|fibres|纤维
复合纤维|composite fiber|composite fibers|composite fibre|composite fibres|复合纤维
双组分纤维|bicomponent fiber|bicomponent fibers|bicomponent fibre|bicomponent fibres|双组分纤维
双模式传感|dual-mode sensing|dual mode sensing|双模式传感|双模传感
核壳结构|core-shell|core–shell|core shell|核壳结构|核壳
湿气发电|moisture-driven electric generator|moisture-driven electricity generation|moisture electricity generation|moisture electric generator|moisture-induced electricity|meg|megs|湿气发电|水伏发电
水凝胶|hydrogel|hydrogels|水凝胶
气凝胶|aerogel|aerogels|气凝胶
离子迁移|ion migration|ionic migration|离子迁移
离子扩散|ion diffusion|ionic diffusion|离子扩散
内建电势|built-in potential|built in potential|内建电势
内建电场|built-in electric field|built in electric field|内建电场
异质结|heterojunction|heterojunctions|异质结
复凝聚|complex coacervation|复凝聚
壳聚糖|chitosan|壳聚糖
海藻酸钠|sodium alginate|naalg|海藻酸钠
碳纳米管|carbon nanotube|carbon nanotubes|cnts|碳纳米管
单壁碳纳米管|single-walled carbon nanotubes|swcnt|swcnts|单壁碳纳米管
石墨烯|graphene|石墨烯
氧化石墨烯|graphene oxide|氧化石墨烯
碳黑|carbon black|炭黑|碳黑
纳米线|nanowire|nanowires|纳米线
纳米纤维|nanofiber|nanofibers|nanofibre|nanofibres|纳米纤维
聚氨酯|polyurethane|聚氨酯
聚酯|polyester|聚酯|涤纶
聚乙烯醇|polyvinyl alcohol|poly(vinyl alcohol)|聚乙烯醇
聚吡咯|polypyrrole|聚吡咯
聚苯胺|polyaniline|聚苯胺
纤维素|cellulose|纤维素
棉|cotton|棉布|棉纤维
羊毛|wool|羊毛
丝素蛋白|silk fibroin|丝素蛋白
MXene|mxene|mxenes
纺丝|spinning|纺丝
静电纺丝|electrospinning|electrospun|静电纺丝
熔融纺丝|melt spinning|melt-spun|熔融纺丝
水热法|hydrothermal|水热法
热处理|heat treatment|thermal treatment|热处理
后处理|post-treatment|post treatment|后处理
交联|crosslinking|cross-linking|交联
涂层|coating|coatings|涂层|包覆
浸涂|dip coating|dip-coating|浸涂
编织|weaving|woven|编织|机织
针织|knitting|knitted|针织
硫酸|sulfuric acid|sulphuric acid|h2so4|硫酸
乙二醇|ethylene glycol|乙二醇
透气性|breathability|air permeability|透气性
耐久性|durability|耐久性
稳定性|stability|稳定性
灵敏度|sensitivity|灵敏度
响应时间|response time|响应时间
拉伸强度|tensile strength|拉伸强度
断裂伸长率|elongation at break|断裂伸长率
应变|strain|应变
弯曲|bending|弯曲
压缩|compression|压缩
温差|temperature difference|temperature gradient|温差|温度梯度
湿度|humidity|relative humidity|湿度
吸湿|moisture absorption|water absorption|吸湿
蒸发|evaporation|蒸发
表面电位|surface potential|表面电位
载流子|charge carriers|charge carrier|载流子
界面|interface|interfaces|界面
能量收集|energy harvesting|能量收集
传感器|sensor|sensors|传感器
压力传感|pressure sensing|压力传感
温度传感|temperature sensing|温度传感
应变传感|strain sensing|应变传感
导电通路|conductive pathway|conductive pathways|导电通路
摩擦电|triboelectric|triboelectricity|摩擦电
压电|piezoelectric|piezoelectricity|压电
抗菌|antibacterial|抗菌
阻燃|flame retardant|flame retardancy|阻燃
防水|waterproof|water repellency|防水
疏水|hydrophobic|hydrophobicity|疏水
亲水|hydrophilic|hydrophilicity|亲水
"""

STOP = set("""
a an and are as at be been being but by can could did do does for from had has have having he her here
how i if in into is it its may might more most much no not of on one or other our out over per
same she should so such than that the their them then there these they this those through to
under up use used using very was we were what when where which while who will with within without would
also all each both among between due via during only therefore thus however respectively obtained
shown show shows results result study studies work paper article research materials material method methods
figure figures fig table tables supplementary supporting information data sample samples different based
high higher highest low lower large small good better excellent novel new reported measured
demonstrated designed developed applied compared performance properties property effect effects
journal copyright rights reserved author authors reference references published doi http https www com
et al vol pp pages page volume issue abstract conclusion conclusions introduction experimental
section sections discussion acknowledgements acknowledgement download downloaded wiley acs nature
advanced functional sensors supplementary american chemical society university online
null none unknown nan value values source ai pdf markdown json
after before during further still well where when most while org mater funct acssensor physic chem
content peak pure system structure device devices found way given part first second third fourth
""".split())

# 报告字段里的结构化键不计入词频，避免把字段名当成术语
SKIP_KEYS = {
    "evidence", "evidence_refs", "quote", "quotes", "source_type", "source_path",
    "file_path", "path", "page", "page_number", "bbox", "boxes", "unit", "value",
    "references", "doi", "authors", "journal", "year", "title", "model", "usage",
    "usage_record_id", "generated_at", "task_id", "report_id", "version", "focus",
}

FIELD_LABELS = {
    "overview": "研究概述", "objective": "研究目标", "materials": "材料体系",
    "methods": "实验方法", "results": "性能结果", "limitations": "研究局限",
    "future_work": "未来方向", "conclusion": "研究结论",
    "summary": "分段摘要", "research_background": "研究背景", "research_objective": "研究目的",
    "performance": "性能数据", "mechanisms": "研究机理", "innovations": "创新点",
    "conclusions": "主要结论", "future_directions": "未来展望", "pdf_text": "PDF 原文",
    "metadata": "题录信息",
}

SOURCE_LABELS = {
    "pdf": "PDF 解析逐页原文（原始文本优先）",
    "extracted": "AI 精读报告条目与原文证据",
    "metadata": "题录摘要与关键词（非原文词频）",
    "empty": "无可用文本",
}

MAX_PAGES = 200
MAX_UNIT_CHARS = 600
REF_HEADING = re.compile(
    r"^\s*(?:#+\s*)?(?:\d+[.、)]\s*)?(?:references|bibliography|参考文献)\s*[:：]?\s*$",
    re.IGNORECASE,
)


class KnowledgeGraphError(ValueError):
    """参数或文献状态不满足建图条件。"""


def normalize(text: str) -> str:
    """统一全角大小写与连字符，并修复英文断词换行。"""
    value = unicodedata.normalize("NFKC", str(text or "")).casefold()
    value = re.sub("[‐‑‒–—−]", "-", value)
    value = re.sub(r"(?<=[a-z])-\s*\n\s*(?=[a-z])", "", value)
    return re.sub(r"\s+", " ", value).strip()


def lexicon(extra: Iterable[str] = ()) -> Dict[str, str]:
    """别名表：别名 → 规范术语。"""
    aliases: Dict[str, str] = {}
    for line in GLOSSARY.strip().splitlines():
        if not line.strip():
            continue
        label, *forms = line.split("|")
        for alias in [label, *forms]:
            aliases[normalize(alias)] = label
    for line in extra or ():
        forms = [part.strip() for part in str(line).split("|") if part.strip()]
        if not forms or any(len(part) > 80 for part in forms) or len(forms) > 12:
            continue
        label = aliases.get(normalize(forms[0]), forms[0])
        for alias in forms:
            aliases.setdefault(normalize(alias), label)
    return aliases


def compile_matcher(extra: Iterable[str] = ()):
    """返回 (别名表, 领域短语匹配器, 英文兜底词匹配器)。"""
    aliases = lexicon(extra)
    alternatives = []
    for alias in sorted(aliases, key=lambda item: (-len(item), item)):
        pattern = re.escape(alias)
        # 拉丁词加边界，避免 "fiber" 命中 "nanofiber"
        if re.match(r"[a-z0-9]", alias):
            pattern = r"(?<![a-z0-9])" + pattern
        if re.search(r"[a-z0-9]$", alias):
            pattern += r"(?![a-z0-9])"
        alternatives.append(pattern)
    joined = "|".join(alternatives) if alternatives else r"(?!)"
    return (
        aliases,
        re.compile(joined),
        re.compile(r"(?<![a-z0-9])[a-z][a-z0-9-]{2,30}(?![a-z0-9])"),
    )


def terms(text: str, matcher) -> Counter:
    """统计一段文本里的术语出现次数：领域术语优先，英文普通词兜底。"""
    aliases, pattern, latin = matcher
    normalized = normalize(text)
    hits: Counter = Counter()

    def replace(match):
        hits[aliases[match.group()]] += 1
        return " "

    rest = pattern.sub(replace, normalized)
    for match in latin.finditer(rest):
        word = match.group().strip("-")
        if len(word) < 3 or word in STOP or not re.search("[a-z]{3}", word):
            continue
        # 英文兜底只做简单单复数归一，不是翻译
        if len(word) > 4 and word.endswith("s") and not word.endswith(("ss", "is", "us")):
            word = word[:-1]
        if word not in STOP:
            hits[word] += 1
    return hits


def _page_units(text: str) -> List[str]:
    """把页面文本切成句子/不超过 600 字符的文本块，用于共现统计。"""
    text = re.sub(r"(?<=[A-Za-z])-\s*\n\s*(?=[A-Za-z])", "", text)
    units: List[str] = []
    for block in re.split(r"\n\s*\n|[。！？；]|(?<=[.!?])\s+(?=[A-Z])", text):
        block = block.strip()
        while len(block) > MAX_UNIT_CHARS:
            split = block.rfind(" ", 0, MAX_UNIT_CHARS)
            split = split if split > 300 else MAX_UNIT_CHARS
            units.append(block[:split])
            block = block[split:].strip()
        if block:
            units.append(block)
    return units


def _unit(text: str, pages: List[int], field: str,
          item_id: Optional[str] = None, refs: Optional[List[str]] = None) -> Dict[str, Any]:
    return {"text": text, "pages": pages, "field": field,
            "item_id": item_id, "refs": refs or []}


def _pdf_pages_from_parsed(doc) -> List[Tuple[int, str]]:
    """读取精读阶段缓存的 PDF 解析结果（逐页原文）。"""
    from .database import pdf_db

    if not doc.document_id:
        return []
    try:
        record = pdf_db.get_parsed(doc.id)
    except Exception:  # pragma: no cover - 数据库异常时退回其它来源
        return []
    if not record:
        return []
    path = Path(str(record.get("result_path") or ""))
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return []
    pages = data.get("pages")
    if not isinstance(pages, list):
        return []
    output: List[Tuple[int, str]] = []
    for page in pages:
        try:
            number = int(page.get("page_number") or 0)
        except (TypeError, ValueError):
            continue
        text = str(page.get("raw_text") or page.get("markdown_text") or "")
        if number > 0 and text.strip():
            output.append((number, text))
    return output[:MAX_PAGES]


def _pdf_pages_from_file(doc) -> List[Tuple[int, str]]:
    """没有解析缓存时，直接从库里存的 PDF 抽取逐页文本。"""
    try:
        from .. import papers as papers_service
    except Exception:  # pragma: no cover
        return []
    try:
        path = papers_service.pdf_abs_path(doc)
    except Exception:
        return []
    if not path:
        return []
    try:
        import pymupdf
    except Exception:  # pragma: no cover
        return []
    pages: List[Tuple[int, str]] = []
    try:
        with pymupdf.open(str(path)) as pdf:
            for index, page in enumerate(pdf):
                if index >= MAX_PAGES:
                    break
                text = page.get_text("text", sort=True)
                if text.strip():
                    pages.append((index + 1, text))
    except Exception:
        return []
    return pages


def _report_units(doc) -> List[Dict[str, Any]]:
    """AI 精读报告里的字段文本与原文证据。"""
    report = doc.ai_result if isinstance(doc.ai_result, dict) else {}
    if not report:
        try:
            from . import literature_report_service
            cached = literature_report_service.get_cached_report(doc.id)
            report = cached or {}
        except Exception:  # pragma: no cover
            report = {}
    units: List[Dict[str, Any]] = []
    fields = report.get("fields") if isinstance(report.get("fields"), dict) else {}
    for key, value in fields.items():
        text = str(value or "").strip()
        if not text or text == "未提及":
            continue
        units.append(_unit(text, [], str(key)))
    evidence = report.get("evidence") if isinstance(report.get("evidence"), list) else []
    for index, item in enumerate(evidence):
        if not isinstance(item, dict):
            continue
        quote = str(item.get("quote") or "").strip()
        if not quote:
            continue
        try:
            page = int(item.get("page") or 0)
        except (TypeError, ValueError):
            page = 0
        units.append(_unit(
            quote,
            [page] if page > 0 else [],
            str(item.get("field") or "evidence"),
            str(index),
            [f"p.{page}"] if page > 0 else [],
        ))
    return units


def _metadata_units(doc) -> List[Dict[str, Any]]:
    """题录摘要与关键词：只作为最后的兜底来源。"""
    parts = [doc.abstract or "", " ".join(doc.keywords or []), doc.title or ""]
    text = " ".join(part for part in parts if part).strip()
    if not text:
        return []
    return [_unit(text, [], "metadata")]


def _paper_units(doc, source_mode: str) -> Tuple[str, List[Dict[str, Any]]]:
    """按来源模式取一篇文献的文本单元。"""
    if source_mode in ("auto", "pdf"):
        pages = _pdf_pages_from_parsed(doc) or _pdf_pages_from_file(doc)
        if pages:
            units: List[Dict[str, Any]] = []
            stop = False
            for number, text in pages:
                selected: List[str] = []
                for line in text.splitlines():
                    if REF_HEADING.fullmatch(line):
                        stop = True
                        break
                    selected.append(line)
                joined = "\n".join(selected)
                for piece in _page_units(joined):
                    units.append(_unit(piece, [number], "pdf_text"))
                if stop:
                    break
            if units:
                return "pdf", units
    if source_mode in ("auto", "extracted"):
        units = _report_units(doc)
        if units:
            return "extracted", units
    units = _metadata_units(doc)
    if units:
        return "metadata", units
    return "empty", []


def _rank(counter: Counter, top: int, domain: set) -> List[str]:
    """领域术语优先，同类内按真实出现次数排序；不足时用英文词补齐。"""
    return sorted(counter, key=lambda term: (term not in domain, -counter[term], term.casefold()))[:top]


def build_graph(doc_ids: List[str], *, top_n: int = 15, min_cooccurrence: int = 2,
                source_mode: str = "auto") -> Dict[str, Any]:
    """构建多文献关键词图谱（只读，不调用大模型）。"""
    from .. import store

    wanted = list(dict.fromkeys(doc_ids or []))
    if not wanted:
        raise KnowledgeGraphError("请至少选择 1 篇文献")
    if len(wanted) > 10:
        raise KnowledgeGraphError("一次最多分析 10 篇文献")
    if type(top_n) is not int or not 5 <= top_n <= 20:
        raise KnowledgeGraphError("每篇关键词数量应为 5～20")
    if type(min_cooccurrence) is not int or not 1 <= min_cooccurrence <= 10:
        raise KnowledgeGraphError("共现阈值应为 1～10")
    if source_mode not in ("auto", "pdf", "extracted"):
        raise KnowledgeGraphError("未知文本来源")

    documents = []
    for doc_id in wanted:
        document = store.get_document(doc_id)
        if not document:
            raise KnowledgeGraphError(f"文献不存在或已移入回收站：{doc_id}")
        documents.append(document)

    matcher = compile_matcher()
    domain = set(matcher[0].values())
    counts_by: Dict[str, Counter] = {}
    keywords_by: Dict[str, List[str]] = {}
    unit_hits: Dict[str, List[Tuple[Dict[str, Any], Counter]]] = {}
    item_hits: Dict[str, List[Tuple[Dict[str, Any], Counter]]] = {}
    papers: List[Dict[str, Any]] = []

    for index, document in enumerate(documents):
        source, units = _paper_units(document, source_mode)
        hits = [(unit, terms(unit["text"], matcher)) for unit in units]
        counter: Counter = Counter()
        for _, hit in hits:
            counter.update(hit)
        unit_hits[document.id] = hits
        # 科研条目（非 PDF 原文）单独留一份，用于点击关键词时回查条目与页码
        item_hits[document.id] = [(unit, hit) for unit, hit in hits if unit["field"] != "pdf_text"]
        counts_by[document.id] = counter
        keywords_by[document.id] = _rank(counter, top_n, domain)
        papers.append({
            "doc_id": document.id,
            "label": f"P{document.seq:03d}" if document.seq else f"R{index + 1}",
            "title": document.title,
            "doi": document.doi or "",
            "journal": document.journal or "",
            "year": document.year,
            "source": source,
            "source_label": SOURCE_LABELS.get(source, SOURCE_LABELS["empty"]),
            "unit_count": len(units),
            "keywords": len(keywords_by[document.id]),
        })

    selected = set()
    for keywords in keywords_by.values():
        selected.update(keywords)

    nodes: List[Dict[str, Any]] = []
    edges: List[Dict[str, Any]] = []
    keyword_ids: Dict[str, str] = {
        term: "k:" + hashlib.sha256(term.encode("utf-8")).hexdigest()[:20]
        for term in sorted(selected)
    }
    for paper in papers:
        nodes.append({
            "id": f"p:{paper['doc_id']}",
            "kind": "paper",
            "label": paper["label"],
            "title": paper["title"],
            "doc_id": paper["doc_id"],
            "reports": [paper["doc_id"]],
            "count": 0,
            "size": 30,
            "series": papers.index(paper),
            "shared": False,
            "source": paper["source_label"],
        })

    max_count = max(
        (max((counter.get(term, 0) for term in selected), default=0)
         for counter in counts_by.values()),
        default=1,
    ) or 1

    for term in sorted(selected):
        reports = [doc_id for doc_id, counter in counts_by.items() if counter.get(term)]
        details: List[Dict[str, Any]] = []
        for doc_id in reports:
            pages = sorted({number for unit, hit in unit_hits[doc_id]
                            if hit.get(term) for number in unit["pages"]})
            examples: List[Dict[str, Any]] = []
            for unit, hit in item_hits.get(doc_id, []):
                if not hit.get(term):
                    continue
                examples.append({
                    "item_id": unit["item_id"],
                    "field": FIELD_LABELS.get(unit["field"], unit["field"]),
                    "pages": unit["pages"],
                    "refs": unit["refs"],
                    "text": unit["text"][:260],
                })
                if len(examples) >= 5:
                    break
            details.append({
                "doc_id": doc_id,
                "count": counts_by[doc_id][term],
                "top_in_paper": term in keywords_by[doc_id],
                "pages": pages,
                "source": next(p["source_label"] for p in papers if p["doc_id"] == doc_id),
                "items": examples,
            })
            edges.append({
                "source": f"p:{doc_id}", "target": keyword_ids[term],
                "type": "belongs", "weight": counts_by[doc_id][term], "reports": [doc_id],
            })
        total = sum(detail["count"] for detail in details)
        nodes.append({
            "id": keyword_ids[term],
            "kind": "keyword",
            "label": term,
            "reports": reports,
            "count": total,
            "size": round(9 + 17 * math.sqrt(max(counts_by[doc_id][term] for doc_id in reports) / max_count), 2),
            "series": papers.index(next(p for p in papers if p["doc_id"] == reports[0])),
            "shared": len(reports) > 1,
            "details": details,
        })

    # 共现：同一句/同一文本块内、且都属于该篇高频词的术语两两配对
    pairs: Dict[Tuple[str, str], Counter] = defaultdict(Counter)
    for doc_id, hits in unit_hits.items():
        allowed = set(keywords_by[doc_id])
        for _, hit in hits:
            for left, right in combinations(sorted(allowed.intersection(hit)), 2):
                pairs[(left, right)][doc_id] += 1
    candidates = sorted(
        ((sum(counter.values()), left, right, counter)
         for (left, right), counter in pairs.items()
         if sum(counter.values()) >= min_cooccurrence),
        key=lambda item: (-item[0], item[1], item[2]),
    )
    degrees: Counter = Counter()
    for weight, left, right, counter in candidates:
        # 每个词最多保留 4 条较强共现边，避免图谱过密
        if degrees[left] >= 4 or degrees[right] >= 4:
            continue
        edges.append({
            "source": keyword_ids[left], "target": keyword_ids[right],
            "type": "cooccurrence", "weight": weight,
            "reports": sorted(counter),
            "per_report": [{"doc_id": doc_id, "blocks": blocks}
                            for doc_id, blocks in sorted(counter.items())],
        })
        degrees[left] += 1
        degrees[right] += 1

    return {
        "version": VERSION,
        "papers": papers,
        "nodes": nodes,
        "edges": edges,
        "top_keywords": [
            {"doc_id": doc_id, "keywords": [
                {"term": term, "count": counts_by[doc_id][term]} for term in keywords]}
            for doc_id, keywords in keywords_by.items()
        ],
        "settings": {"top_n": top_n, "min_cooccurrence": min_cooccurrence, "source_mode": source_mode},
        "notice": "词频来自各自标明的文本来源，不同来源不可直接比较；连线仅表示文献归属或文本共现，"
                  "不代表因果或已验证的科研结论。优先选择纺织专业术语并按真实出现次数排序，"
                  "不足时补充英文词；PDF 文本可能含图表、参考文献残留或解析误差。",
    }
