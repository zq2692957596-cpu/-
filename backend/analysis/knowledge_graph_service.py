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
import re
import unicodedata
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

VERSION = "k04-keyword-graph-v2"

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
智能纺织|smart textile|smart textiles|智能纺织品
纺织|textile|textiles|纺织品|纺织材料
纺织专业|textile major|textile majors|textile specialty
纺织教育|textile education
高校|college|colleges|university|universities|higher education institution|higher education institutions
课程|course|courses|curriculum|curricula
课程体系|curriculum system|curriculum systems|course system
教学|teaching|instruction|pedagogy
教学改革|teaching reform|teaching reforms
教育改革|education reform|education reforms
工程教育|engineering education
教育|education
实践教学|practical teaching|practice teaching
实验教学|experimental teaching|laboratory teaching
人才培养|talent cultivation|talent training|personnel training
培养模式|training mode|training model|cultivation mode
产教融合|industry-education integration|integration of industry and education
产业|industry|industries
学生|student|students
创新能力|innovation ability|innovation capability|innovative ability
工程实践|engineering practice|engineering practices
钙钛矿|perovskite|perovskites
钙钛矿量子点|perovskite quantum dot|perovskite quantum dots|pqd|pqds
量子点|quantum dot|quantum dots|qd|qds
电致发光|electroluminescence|electroluminescent|electroluminescence device|electroluminescent device
交流电致发光|alternating current electroluminescence|alternating-current electroluminescence|acel
光致发光|photoluminescence|photoluminescent
荧光|fluorescence|fluorescent|fluorescence emission
能量转移|energy transfer|fret|förster resonance energy transfer|forster resonance energy transfer|resonance energy transfer
色纯度|color purity|colour purity
亮度|luminance|brightness
色坐标|cie coordinate|cie coordinates|chromaticity coordinate|chromaticity coordinates|cie chromaticity
半峰宽|fwhm|full width at half maximum
封装|encapsulation|encapsulated|encapsulating
同轴|coaxial
纺丝液|spinning dope|spinning solution|spinning solutions
前驱体|precursor|precursors
凝固浴|coagulation bath
相分离|phase separation
溶剂交换|solvent exchange
硫化锌|zinc sulfide|zinc sulphide|zns
溴化铯|cesium bromide|caesium bromide|csbr
溴化铅|lead bromide|pbbr2
热塑性聚氨酯|thermoplastic polyurethane|tpu
油酸|oleic acid|oa
油胺|oleylamine|oam
二甲基乙酰胺|dimethylacetamide|dmac|dma
尼龙|nylon|polyamide
镀银|silver-plated|silver coated|silver-coated|silver plating
导电纤维|conductive fiber|conductive fibers|conductive fibre|conductive fibres
导电|conductive
导电网络|conductive network|conductive networks
柔性电子|flexible electronics|flexible electronic
智能服装|smart clothing|smart garment|smart garments
显示器|display|displays
照明|lighting|illumination
人机交互|human-computer interaction|human machine interaction|hci
水洗|washing|washed|laundering|laundry
水洗稳定性|washing stability|laundering stability|wash stability
水洗耐久性|washing durability|laundry durability|wash durability|washing fastness|wash fastness
水洗尺寸稳定性|dimensional stability|washing dimensional stability|dimensional change|dimensional changes|shrinkage|缩水
防水透湿|waterproof and breathable|waterproof-breathable|waterproof breathable|waterproof and moisture permeable
透湿性|moisture permeability|water vapor permeability|water-vapor permeability|water vapor transmission|wvtr|moisture vapor transmission
弹性|elasticity|elastic|stretchability|stretchable
聚偏氟乙烯|pvdf|polyvinylidene fluoride
聚丙烯腈|polyacrylonitrile
热管理|thermal management
热舒适性|thermal comfort
力学性能|mechanical properties|mechanical property|mechanical performance
拉伸性能|tensile properties|tensile property|tensile performance
耐磨性|wear resistance|abrasion resistance
x射线衍射|xrd|x-ray diffraction
扫描电镜|sem|scanning electron microscopy|scanning electron microscope
透射电镜|tem|transmission electron microscopy|transmission electron microscope
量子产率|quantum yield|quantum yields|plqy
循环稳定性|cycling stability|cycle stability
热稳定性|thermal stability
机械稳定性|mechanical stability
环境稳定性|environmental stability
可编织性|weavability|knittability
可穿戴显示|wearable display|wearable displays
"""

# 无主题意义的泛词：只说明“在谈课程/教育/行业”这类背景，不作为概念节点展示
GENERIC_LABELS = {
    "纺织", "高校", "大学", "院校", "课程", "课程体系", "教学", "教学改革", "教育改革",
    "工程教育", "教育", "实践教学", "实验教学", "人才培养", "培养模式", "产教融合",
    "产业", "学生", "创新能力", "工程实践", "学校", "专业", "培养", "人才",
}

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
provide provides provided providing offer offers offered offering potential potentials strategy strategies strategic
approach approaches investigate investigated investigation investigations analyze analyzed analyzing
analysis analyses characterize characterized characterizing characterization fabricate fabricated fabricating fabrication
fabrications prepare prepared preparing preparation synthesize synthesized synthesizing synthesis
present presents presented presenting report reports reported reporting describe described describes describing
discuss discussed discusses discussing summarize summarized summarizing introduce introduced introduces introducing
achieved achieve achieves achieving realize realized realizes realizing obtain obtained obtains obtaining
yield yields yielded yielding reveal revealed reveals indicate indicated indicates indicating suggest suggested suggests suggesting
demonstrate demonstrated demonstrates demonstrating enable enables enabled enabling allow allows allowed allowing
remain remains remained remaining intact keep keeps kept stable repeat repeated repeating
cycle cycles cyclic various several many widely recently recent current currently important crucial key major main
typical general generally overall furthermore moreover besides additionally finally firstly secondly thirdly
hence meanwhile although though whereas whether toward towards upon across including includes include included
contain contains contained containing consist consists consisted consisting compose composed comprises comprise comprising
significantly significant excellent outstanding superior facile simple easy effective effectively efficient efficiently
low-cost high-performance well-known direct directly indirect indirectly apply applies application applications
literature literatures review reviews reviewed useful promising novel high-performance
course courses curriculum curricula college colleges university universities student students
teaching education educational industry industries textile textiles major majors school schools
department departments training talent reform reforms exploration explore explores exploring
offering offered based background development construction cultivation innovation innovations
ability abilities skill skills quality level levels class classes undergraduate undergraduates
graduate graduates professional professionals society social economic national international
modern comprehensive systematic effective promising significant valuable practical theoretical
engineering engineer engineers scientific science technology technological technical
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
    value = _surface(text).casefold()
    return re.sub(r"\s+", " ", value).strip()


def _surface(text: str) -> str:
    """保留大小写的规范化文本（用于保留化学式、缩写等原形）。"""
    value = unicodedata.normalize("NFKC", str(text or ""))
    value = re.sub("[‐‑‒–—−]", "-", value)
    value = re.sub(r"(?<=[A-Za-z])-\s*\n\s*(?=[A-Za-z])", "", value)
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
        re.compile(joined, re.IGNORECASE),
        re.compile(r"(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9-]{2,30}(?![A-Za-z0-9])"),
    )


def _display_form(surface: str) -> str:
    """原文术语的展示形式：普通英文词小写，保留缩写、化学式等原形大小写。"""
    value = re.sub(r"\s+", " ", surface).strip()
    if not re.search(r"[A-Za-z]", value):
        return value
    if re.search(r"\d", value) or value.isupper() or re.search(r"[A-Z]", value[1:]):
        return value
    return value.lower()


def _analyze(text: str, matcher) -> Tuple[Counter, Dict[str, Counter]]:
    """统计术语并记录每个概念在原文里出现过的具体写法。"""
    aliases, pattern, latin = matcher
    value = _surface(text)
    hits: Counter = Counter()
    forms: Dict[str, Counter] = defaultdict(Counter)

    def replace(match):
        canonical = aliases[match.group().casefold()]
        if canonical not in GENERIC_LABELS:
            hits[canonical] += 1
            forms[canonical][_display_form(match.group())] += 1
        return " "

    rest = pattern.sub(replace, value)
    for match in latin.finditer(rest):
        token = match.group().strip("-")
        lower = token.lower()
        if len(lower) < 3 or lower in STOP or not re.search("[a-z]{3}", lower):
            continue
        # 保留化学式（含数字的无分隔串，如 CsPbBr3）原始写法；其它英文兜底只做简单单复数归一
        if re.search(r"\d", token) and re.match(r"^[A-Za-z][A-Za-z0-9]*$", token) and len(token) <= 24:
            word = token
        else:
            if len(lower) > 4 and lower.endswith("s") and not lower.endswith(("ss", "is", "us")):
                lower = lower[:-1]
            if lower in STOP:
                continue
            word = lower
        hits[word] += 1
        forms[word][word] += 1
    return hits, forms


def terms(text: str, matcher) -> Counter:
    """统计一段文本里的术语出现次数：领域术语优先，英文普通词兜底。"""
    return _analyze(text, matcher)[0]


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


def _cluster_terms(terms_list: List[str], links: List[Tuple[str, str, float]],
                   counts: Dict[str, int], reports_map: Dict[str, List[str]]):
    """按加权共现网络做确定性贪心模块度聚类，返回 (术语→簇编号, 簇列表)。

    只使用真实共现边，不引入隐含关系；孤立概念各自成簇，簇编号按覆盖文献数、
    词频与名称稳定排序。
    """
    n = len(terms_list)
    index = {term: i for i, term in enumerate(terms_list)}
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    total_degree = [0.0] * n
    between: Dict[Tuple[int, int], float] = {}
    for left, right, weight in links:
        i, j = index.get(left), index.get(right)
        if i is None or j is None or i == j or weight <= 0:
            continue
        total_degree[i] += weight
        total_degree[j] += weight
        key = (i, j) if i < j else (j, i)
        between[key] = between.get(key, 0.0) + float(weight)
    total_weight = sum(total_degree)
    if total_weight > 0:
        while True:
            best = None
            for (a, b), weight in between.items():
                gain = weight - total_degree[a] * total_degree[b] / (2.0 * total_weight)
                if gain > 1e-9:
                    candidate = (gain, -a, -b)
                    if best is None or candidate > best[0]:
                        best = (candidate, a, b)
            if best is None:
                break
            _, a, b = best
            parent[b] = a
            total_degree[a] += total_degree[b]
            total_degree[b] = 0.0
            rebuilt: Dict[Tuple[int, int], float] = {}
            for (x, y), weight in between.items():
                rx = a if x == b else x
                ry = a if y == b else y
                if rx == ry:
                    continue
                key = (rx, ry) if rx < ry else (ry, rx)
                rebuilt[key] = rebuilt.get(key, 0.0) + weight
            between = rebuilt

    grouped: Dict[int, List[str]] = defaultdict(list)
    for position, term in enumerate(terms_list):
        grouped[find(position)].append(term)

    drafts: List[Dict[str, Any]] = []
    for members in grouped.values():
        members.sort(key=lambda term: (-len(reports_map.get(term, [])), -counts.get(term, 0), term))
        papers = sorted({doc_id for term in members for doc_id in reports_map.get(term, [])})
        drafts.append({
            "label": members[0],
            "terms": members,
            "papers": papers,
            "count": sum(counts.get(term, 0) for term in members),
        })
    drafts.sort(key=lambda item: (-len(item["papers"]), -item["count"], -len(item["terms"]), item["label"]))
    cluster_of: Dict[str, int] = {}
    clusters: List[Dict[str, Any]] = []
    for cluster_id, draft in enumerate(drafts):
        for term in draft["terms"]:
            cluster_of[term] = cluster_id
        clusters.append({
            "id": cluster_id,
            "label": draft["label"],
            "terms": draft["terms"],
            "papers": draft["papers"],
            "count": draft["count"],
        })
    return cluster_of, clusters


def build_graph(doc_ids: List[str], *, top_n: int = 15, min_cooccurrence: int = 2,
                source_mode: str = "auto") -> Dict[str, Any]:
    """构建多文献关键词图谱（只读，不调用大模型）。"""
    from .. import eligibility, store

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

    # 来源准入：待补全（仅题录、解析失败、题名待核验等）不进入图谱
    admission = eligibility.admit(documents, minimum=1)
    if admission["shortage"]:
        raise KnowledgeGraphError(eligibility.shortage_message(
            "graph", 1, len(documents), len(admission["admitted"]), admission["excluded"]))
    documents = admission["admitted"]
    excluded = admission["excluded"]

    matcher = compile_matcher()
    domain = set(matcher[0].values())
    counts_by: Dict[str, Counter] = {}
    keywords_by: Dict[str, List[str]] = {}
    forms_by: Dict[str, Dict[str, Counter]] = {}
    unit_hits: Dict[str, List[Tuple[Dict[str, Any], Counter]]] = {}
    item_hits: Dict[str, List[Tuple[Dict[str, Any], Counter]]] = {}
    papers: List[Dict[str, Any]] = []

    for index, document in enumerate(documents):
        source, units = _paper_units(document, source_mode)
        hits = []
        counter: Counter = Counter()
        doc_forms: Dict[str, Counter] = defaultdict(Counter)
        for unit in units:
            hit, forms = _analyze(unit["text"], matcher)
            hits.append((unit, hit))
            counter.update(hit)
            for term, variants in forms.items():
                doc_forms[term].update(variants)
        unit_hits[document.id] = hits
        forms_by[document.id] = doc_forms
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
    ordered_terms = sorted(selected)

    nodes: List[Dict[str, Any]] = []
    keyword_ids: Dict[str, str] = {
        term: "k:" + hashlib.sha256(term.encode("utf-8")).hexdigest()[:20]
        for term in ordered_terms
    }
    for seq, paper in enumerate(papers):
        nodes.append({
            "id": f"p:{paper['doc_id']}",
            "kind": "paper",
            "label": paper["label"],
            "title": paper["title"],
            "doc_id": paper["doc_id"],
            "reports": [paper["doc_id"]],
            "count": 0,
            "size": 24,
            "series": seq,
            "cluster": -1,
            "shared": False,
            "source": paper["source_label"],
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
    cooc_links: List[Tuple[str, str, float]] = []
    cooc_edges: List[Dict[str, Any]] = []
    for weight, left, right, counter in candidates:
        # 每个词最多保留 4 条较强共现边，避免图谱过密
        if degrees[left] >= 4 or degrees[right] >= 4:
            continue
        cooc_edges.append({
            "source": keyword_ids[left], "target": keyword_ids[right],
            "type": "cooccurrence", "weight": weight,
            "reports": sorted(counter),
            "per_report": [{"doc_id": doc_id, "blocks": blocks}
                            for doc_id, blocks in sorted(counter.items())],
        })
        cooc_links.append((left, right, float(weight)))
        degrees[left] += 1
        degrees[right] += 1

    reports_map: Dict[str, List[str]] = {
        term: [doc_id for doc_id, counter in counts_by.items() if counter.get(term)]
        for term in ordered_terms
    }
    counts_total: Dict[str, int] = {
        term: sum(counts_by[doc_id][term] for doc_id in reports_map[term])
        for term in ordered_terms
    }
    # 主题簇：按真实共现网络聚类；不同簇在前端用不同颜色区分
    cluster_of, clusters = _cluster_terms(ordered_terms, cooc_links, counts_total, reports_map)

    belongs_edges: List[Dict[str, Any]] = []
    for term in ordered_terms:
        reports = reports_map[term]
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
            variants = [
                {"term": form, "count": count}
                for form, count in sorted(
                    forms_by[doc_id].get(term, Counter()).items(),
                    key=lambda pair: (-pair[1], pair[0]))[:8]
            ]
            details.append({
                "doc_id": doc_id,
                "count": counts_by[doc_id][term],
                "top_in_paper": term in keywords_by[doc_id],
                "pages": pages,
                "source": next(p["source_label"] for p in papers if p["doc_id"] == doc_id),
                # 原文里实际出现过的中英文写法（同义归并的依据）
                "terms": variants,
                "items": examples,
            })
            belongs_edges.append({
                "source": f"p:{doc_id}", "target": keyword_ids[term],
                "type": "belongs", "weight": counts_by[doc_id][term], "reports": [doc_id],
            })
        coverage = len(reports)
        cluster_id = cluster_of[term]
        nodes.append({
            "id": keyword_ids[term],
            "kind": "keyword",
            "label": term,
            "reports": reports,
            "count": counts_total[term],
            # 节点大小只表达可核查的指标：覆盖的本批文献数（每多覆盖 1 篇半径 +8，封顶 46）
            "size": round(min(46.0, 9 + 8 * coverage), 2),
            "coverage": coverage,
            "series": papers.index(next(p for p in papers if p["doc_id"] == reports[0])),
            "cluster": cluster_id,
            "cluster_label": clusters[cluster_id]["label"],
            "shared": coverage > 1,
            "details": details,
        })

    return {
        "version": VERSION,
        "papers": papers,
        "nodes": nodes,
        "edges": belongs_edges + cooc_edges,
        "clusters": clusters,
        "top_keywords": [
            {"doc_id": doc_id, "keywords": [
                {"term": term, "count": counts_by[doc_id][term]} for term in keywords]}
            for doc_id, keywords in keywords_by.items()
        ],
        "settings": {"top_n": top_n, "min_cooccurrence": min_cooccurrence, "source_mode": source_mode},
        # 实际进入图谱的合格文献与被排除的待补全文献（含原因与下一步操作）
        "scope": eligibility.scope_payload(documents, excluded, wanted),
        "notice": "概念名优先显示中文规范名，已合并中英文同义词并过滤无主题意义的泛词，原文术语见节点详情；"
                  "节点大小表示该概念覆盖的本批文献数。词频来自各自标明的文本来源，不同来源不可直接比较；"
                  "连线仅表示文献归属或文本共现，不代表因果或已验证的科研结论。PDF 文本可能含图表、"
                  "参考文献残留或解析误差。",
    }
