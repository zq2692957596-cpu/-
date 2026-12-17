"""性能单位归一化与可比性判断。

移植自第三位队员 TextileResearchAI 的 literature_performance_service（v1.1），
剥离 Streamlit / SQLite 依赖，保留其核心的保守换算原则：

- 只在显式白名单内做等价单位换算，不做推断、不改写数值含义、不排名；
- 用 Decimal 精确换算，避免二进制浮点误差；
- 量纲不匹配、单位缺失、范围/定性值一律保留原样并标注原因。

提供两类能力：
- normalize_value(performance)：结构化 {property, value, unit} -> 归一化结果；
- normalize_text(text)：对精读报告 results 这类自然语言文本做尽力换算（保持旧接口格式）。
"""
from __future__ import annotations

import re
import unicodedata
from decimal import Decimal, InvalidOperation, localcontext
from typing import Any, Dict, List, Optional, Tuple

VERSION = "1.1"
NORMALIZED_SUFFIX = "（原 {original}）"


def metric_key(value: Any) -> str:
    return unicodedata.normalize("NFKC", value).strip().casefold() if isinstance(value, str) else ""


def unit_key(value: Any) -> str:
    """规范化单位键；刻意保留大小写（mV != MV）。"""
    if not isinstance(value, str):
        return ""
    s = unicodedata.normalize("NFKC", value).replace("μ", "µ").replace("−", "-")
    return re.sub(r"\s+", "", s).replace("·", "").replace("⋅", "").replace("^", "")


STANDARDS: Dict[str, str] = {}
UNITS: Dict[str, Tuple[str, Decimal]] = {}
# 原始别名写法（保留 ·、^ 等），供文本级匹配使用：(原文, 规范化 key)
TEXT_ALIASES: List[Tuple[str, str]] = []


def _register_units(dimension: str, standard: str, definitions: List[Tuple[str, List[str]]]) -> None:
    STANDARDS[dimension] = standard
    for factor, aliases in definitions:
        for alias in aliases:
            key = unit_key(alias)
            entry = (dimension, Decimal(factor))
            if key in UNITS and UNITS[key] != entry:
                raise ValueError("Conflicting unit: " + alias)
            UNITS[key] = entry
            TEXT_ALIASES.append((alias, key))


_register_units("electrical_conductivity", "S/m", [
    ("1", ["S/m", "S m-1"]), ("100", ["S/cm", "S cm-1"]),
    ("0.1", ["mS/cm", "mS cm-1"]), ("0.0001", ["µS/cm", "µS cm-1"])])
_register_units("seebeck", "µV/K", [
    ("1", ["µV/K", "µV K-1"]), ("1000", ["mV/K", "mV K-1"]), ("1000000", ["V/K", "V K-1"])])
_register_units("power_factor", "µW/(m·K²)", [
    ("1", ["µW m-1 K-2", "µW/(m K2)", "µW/m/K2"]),
    ("1000", ["mW m-1 K-2", "mW/(m K2)"]), ("1000000", ["W m-1 K-2", "W/(m K2)"])])
_register_units("thermal_conductivity", "W/(m·K)", [
    ("1", ["W m-1 K-1", "W/(m K)", "W/m/K"]), ("0.001", ["mW m-1 K-1", "mW/(m K)"])])
_register_units("voltage", "mV", [("1000", ["V"]), ("1", ["mV"]), ("0.001", ["µV"]), ("0.000001", ["nV"])])
_register_units("current", "mA", [("1000", ["A"]), ("1", ["mA"]), ("0.001", ["µA"]), ("0.000001", ["nA"])])
_register_units("power", "µW", [("1000000", ["W"]), ("1000", ["mW"]), ("1", ["µW"]), ("0.001", ["nW"])])
_register_units("area_power_density", "W/m²", [
    ("1", ["W/m2", "W m-2"]), ("10000", ["W/cm2", "W cm-2"]), ("0.001", ["mW/m2", "mW m-2"]),
    ("10", ["mW/cm2", "mW cm-2"]), ("0.01", ["µW/cm2", "µW cm-2"]), ("0.000001", ["µW/m2", "µW m-2"])])
_register_units("volume_power_density", "W/m³", [
    ("1", ["W/m3", "W m-3"]), ("1000000", ["W/cm3"]), ("1000", ["mW/cm3"]), ("1", ["µW/cm3"])])
_register_units("area_current_density", "A/m²", [
    ("1", ["A/m2", "A m-2"]), ("10000", ["A/cm2", "A cm-2"]), ("0.001", ["mA/m2"]),
    ("10", ["mA/cm2", "mA cm-2"]), ("0.01", ["µA/cm2", "µA cm-2"])])
_register_units("volume_current_density", "A/m³", [
    ("1", ["A/m3", "A m-3"]), ("1000000", ["A/cm3"]), ("1000", ["mA/cm3", "mA cm-3"]), ("1", ["µA/cm3", "µA cm-3"])])
_register_units("stress", "MPa", [("1", ["MPa"]), ("0.001", ["kPa"]), ("0.000001", ["Pa"]), ("1000", ["GPa"])])
_register_units("percent", "%", [("1", ["%"])])
_register_units("mass_fraction", "wt%", [("1", ["wt%"])])
_register_units("duration", "s", [("1", ["s"]), ("0.001", ["ms"]), ("60", ["min"]), ("3600", ["h"])])
_register_units("length", "µm", [("1", ["µm"]), ("1000", ["mm"]), ("0.001", ["nm"]), ("1000000", ["m"])])
_register_units("air_permeability", "mm/s", [("1", ["mm/s", "mm s-1"]), ("1000", ["m/s", "m s-1"])])
_register_units("angle", "°", [("1", ["°"])])
_register_units("temperature_difference", "K", [("1", ["K"])])
_register_units("cycles", "cycles", [("1", ["cycles", "cycle", "次"])])
_register_units("folding_cycles", "folding cycles", [("1", ["folding cycles"])])
_register_units("dimensionless", "1", [("1", ["1", "无量纲"])])
_register_units("ratio", "倍", [("1", ["倍"])])


# 指标白名单：label -> (展示名, 允许的量纲集合, 是否允许省略单位)
METRICS: Dict[str, Tuple[str, Tuple[str, ...], bool]] = {}


def _register_metric(label: str, dimensions: Any, aliases: List[str], unit_optional: bool = False) -> None:
    if isinstance(dimensions, str):
        dimensions = (dimensions,)
    rule = (label, tuple(dimensions), unit_optional)
    for name in [label, *aliases]:
        METRICS[metric_key(name)] = rule


_register_metric("电导率", "electrical_conductivity", ["electrical conductivity"])
_register_metric("电子电导率", "electrical_conductivity", ["electronic conductivity"])
_register_metric("离子电导率", "electrical_conductivity", ["ionic conductivity"])
_register_metric("塞贝克系数", "seebeck", ["Seebeck系数", "Seebeck coefficient", "塞贝克系数（S）"])
_register_metric("功率因子", "power_factor", ["功率因子（PF）", "power factor", "PF"])
_register_metric("归一化功率密度", "power_factor", ["normalized power density"])
_register_metric("热导率", "thermal_conductivity", ["thermal conductivity"])
for _name in ["开路电压", "输出电压", "最大输出电压", "平均输出电压", "表面电位差", "温度响应电压"]:
    _register_metric(_name, "voltage", [] if _name == "温度响应电压" else [
        {"开路电压": ["open circuit voltage", "open-circuit voltage", "Voc"],
         "输出电压": ["output voltage"], "最大输出电压": ["maximum output voltage"],
         "平均输出电压": ["mean output voltage"], "表面电位差": ["surface potential difference"]}.get(_name, [])])
_register_metric("短路电流", "current", ["short-circuit current"])
_register_metric("输出电流", "current", ["output current"])
_register_metric("最大输出功率", "power", ["maximum output power"])
_register_metric("输出功率", "power", ["output power"])
_register_metric("功率密度", ("area_power_density", "volume_power_density"), ["power density"])
_register_metric("最大功率密度", ("area_power_density", "volume_power_density"), ["maximum power density"])
_register_metric("电流密度", ("area_current_density", "volume_current_density"), ["current density"])
_register_metric("体积电流密度", "volume_current_density", ["volumetric current density"])
_register_metric("短路电流密度", ("area_current_density", "volume_current_density"), ["short-circuit current density"])
_register_metric("最大电流密度", ("area_current_density", "volume_current_density"), ["maximum current density"])
_register_metric("拉伸强度", "stress", ["tensile strength"])
_register_metric("断裂伸长率", "percent", ["elongation at break"])
for _name in ["电导率下降率", "电导率变化率", "Seebeck系数变化率", "电压变化率", "自由体积分数",
              "电压提升", "线性相关系数", "电阻变化率（耐久性测试）"]:
    _register_metric(_name, "percent", [])
_register_metric("PC-Te NWs含量", "mass_fraction", [])
_register_metric("ZT值", "dimensionless", ["ZT", "figure of merit (ZT)"], True)
_register_metric("R值（组成比）", "dimensionless", [], True)
_register_metric("均方位移（MSD）比值", "ratio", [])
_register_metric("透气性", "air_permeability", ["air permeability"])
for _name in ["压缩响应时间", "应变恢复时间", "稳定运行时间"]:
    _register_metric(_name, "duration", [])
for _name in ["宽度", "厚度", "平均直径", "粒径"]:
    _register_metric(_name, "length", [])
_register_metric("水接触角", "angle", [])
_register_metric("温度分辨率", "temperature_difference", [])
_register_metric("压缩循环稳定性", "cycles", ["耐压缩循环性"])
_register_metric("机械鲁棒性（折叠循环后性能保持）", "folding_cycles", [])

NUMERIC = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", re.ASCII)
THOUSANDS = re.compile(r"[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?", re.ASCII)


def parse_number(value: Any) -> Optional[Decimal]:
    if type(value) not in (int, float, str):
        return None
    s = str(value).strip().replace("−", "-")
    if THOUSANDS.fullmatch(s):
        s = s.replace(",", "")
    if not NUMERIC.fullmatch(s) or len(s) > 80:
        return None
    try:
        n = Decimal(s)
        if not n.is_finite():
            return None
        if n.is_zero():
            return Decimal(0)
        return n if -100 <= n.adjusted() <= 100 else None
    except InvalidOperation:
        return None


def _decimal_text(converted: Decimal) -> str:
    s = format(converted, "f")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s or "0"


def normalize_value(performance: Dict[str, Any]) -> Dict[str, Any]:
    """结构化归一化：{property, value, unit} -> 归一化结果。

    返回 status 之一：normalized / standardized / missing_value / non_scalar_value /
    unknown_metric / unknown_unit / unit_mismatch。
    """
    original = dict(performance or {})
    name, value, unit = (original.get(k) for k in ("property", "value", "unit"))
    rule = METRICS.get(metric_key(name))
    out: Dict[str, Any] = {
        "original": original, "metric": rule[0] if rule else None, "dimension": None,
        "standard_value": None, "standard_unit": None, "status": None, "note": None,
    }

    def fail(status: str, note: str) -> Dict[str, Any]:
        out.update(status=status, note=note)
        return out

    if value is None or (isinstance(value, str) and not value.strip()):
        return fail("missing_value", "原始数值缺失，不补零")
    n = parse_number(value)
    if n is None:
        return fail("non_scalar_value", "范围、约数、定性文本或异常数字保留原样")
    if rule is None:
        return fail("unknown_metric", "指标不在明确的映射表中")
    if (unit is None or (isinstance(unit, str) and not unit.strip())) and rule[2]:
        entry = ("dimensionless", Decimal(1))
    else:
        entry = UNITS.get(unit_key(unit))
    if entry is None:
        return fail("unknown_unit", "单位缺失或未列入转换规则")
    dim, factor = entry
    if dim not in rule[1]:
        return fail("unit_mismatch", "单位量纲与该指标不匹配")
    with localcontext() as ctx:
        ctx.prec = 100
        converted = n * factor
    out.update(dimension=dim, standard_value=_decimal_text(converted),
               standard_unit=STANDARDS[dim],
               status="normalized" if factor != 1 else "standardized",
               note="单位或表示方式已统一；未验证原文数据与实验条件")
    return out


def condition_text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(unicodedata.normalize("NFC", value).split())


def assess_pair(a: Dict[str, Any], b: Dict[str, Any]) -> str:
    """判断两条归一化性能项是否可横向对比；永不给出排名。"""
    if a.get("report_id") and a.get("report_id") == b.get("report_id"):
        return "same_paper"
    if (a.get("standard_value") is None or b.get("standard_value") is None or
            (a.get("metric"), a.get("dimension"), a.get("standard_unit")) !=
            (b.get("metric"), b.get("dimension"), b.get("standard_unit"))):
        return "not_comparable"
    if "rejected_evidence" in (a.get("evidence_state"), b.get("evidence_state")):
        return "evidence_rejected"
    ca = condition_text((a.get("original") or {}).get("condition"))
    cb = condition_text((b.get("original") or {}).get("condition"))
    sa = condition_text((a.get("original") or {}).get("sample"))
    sb = condition_text((b.get("original") or {}).get("sample"))
    # 结构化 condition/sample 需上游提取；文本路径下缺失时给出提示，不做排名。
    if not ca or not cb or not sa or not sb:
        return "missing_context"
    if ca != cb:
        return "different_reported_conditions"
    return "same_reported_conditions_review_required"


# ---------- 文本级归一化（兼容旧接口，扩大单位覆盖） ----------

def _alias_pattern(alias: str) -> str:
    parts = re.split(r"(\s+)", alias)
    out: List[str] = []
    for part in parts:
        if part.isspace():
            out.append(r"\s+")
        elif part == "µ":
            out.append(r"[µμ]")
        else:
            out.append(re.escape(part))
    return "".join(out)


def _build_text_rules() -> List[str]:
    """用原始别名写法生成匹配规则，长的优先，避免 S/cm 抢先匹配 mS/cm。"""
    patterns: List[str] = []
    seen = set()
    for alias, _key in TEXT_ALIASES:
        pattern = _alias_pattern(alias)
        if pattern in seen:
            continue
        seen.add(pattern)
        patterns.append(pattern)
    patterns.sort(key=len, reverse=True)
    return patterns


_TEXT_RULES = _build_text_rules()
# 文本级只处理边界清晰的简单单位：
# - 数值前不能是数字/小数点/连字符（避免把范围 10-20 的后半段当独立值）；
# - 单位后不能紧跟 / 、( 、字母、上标（避免把复合单位 µW/(m·K²) 中的 µW 当功率换算）。
_TEXT_PATTERN = re.compile(
    r"(?<![\d.\-])(" + NUMERIC.pattern + r")\s*(" + "|".join(f"(?:{p})" for p in _TEXT_RULES) + r")(?![/\(²³\w])",
    re.ASCII,
)


def normalize_text(text: str) -> str:
    """对自然语言文本中的“数值+单位”做等价换算并注明原值。

    保持旧接口：输入整段文本，输出替换后的文本；无法判定的片段原样保留。
    """

    def replace(match: re.Match) -> str:
        raw_num = match.group(1)
        raw_unit = match.group(2)
        entry = UNITS.get(unit_key(raw_unit))
        if entry is None:
            return match.group(0)
        dimension, factor = entry
        n = parse_number(raw_num)
        if n is None:
            return match.group(0)
        with localcontext() as ctx:
            ctx.prec = 100
            converted = n * factor
        std = STANDARDS[dimension]
        return f"{_decimal_text(converted)} {std}{NORMALIZED_SUFFIX.format(original=raw_num + ' ' + raw_unit.strip())}"

    return _TEXT_PATTERN.sub(replace, str(text or ""))
