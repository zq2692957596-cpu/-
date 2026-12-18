"""多文献对比：统一维度、实验条件可比性提示、性能单位归一与证据定位。"""
from __future__ import annotations

import hashlib
import json
from typing import Any, Dict, List, Optional

from .. import eligibility, store
from . import literature_report_service, performance_service

DIMENSIONS: Dict[str, tuple] = {
    "research": ("overview", "objective", "conclusion"),
    "performance": ("results",),
    "conditions": ("materials", "methods"),
}
FIELD_LABELS = {
    "overview": "研究概述", "objective": "研究目的", "conclusion": "结论",
    "results": "性能结果", "materials": "材料体系", "methods": "制备与测试方法",
}

# 对比条目的三种状态：报告已写 / 报告没写 / 这篇只有题录
STATUS_REPORTED = "reported"
STATUS_NOT_REPORTED = "not_reported"
STATUS_BIBLIOGRAPHIC = "bibliographic"


class ComparisonError(ValueError):
    pass


def normalize_performance(text: str) -> str:
    """只做等价单位换算，不改写数值含义，不做性能排名。

    委托给移植自第三位队员的完整归一化服务：白名单指标/单位、Decimal 精确换算，
    覆盖电导率、塞贝克系数、功率因子、热导率、拉伸强度等纺织常用指标。
    """
    return performance_service.normalize_text(text)


def normalize_value(property_name: str, value: Any, unit: Any) -> Dict[str, Any]:
    """结构化性能归一化：返回量纲/标准值/状态，供前端做可比性提示。"""
    return performance_service.normalize_value({"property": property_name, "value": value, "unit": unit})


def _evidence_for(items: List[Dict[str, Any]], field: str) -> List[Dict[str, Any]]:
    return [{
        "field": item.get("field", ""),
        "quote": item.get("quote", ""),
        "page": item.get("page", 0),
        "locator": f"p.{item.get('page', 0)}",
    } for item in items if item.get("field") == field]


def _public_ref(doc: Any) -> str:
    """对外展示用的文献标识：优先公开编号 P001，其次标题前段；不暴露内部 id。"""
    label = str(getattr(doc, "label", "") or "").strip()
    if label:
        return label
    title = str(getattr(doc, "title", "") or "").strip()
    if not title:
        return "未命名文献"
    return title[:18] + "…" if len(title) > 18 else title


def _paper(doc: Any, report: Optional[Dict[str, Any]], info: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    source = (info or {}).get("source") or ("report" if report else "bibliographic")
    return {
        "doc_id": doc.id,
        "paper_id": doc.paper_id or doc.id,
        "label": getattr(doc, "label", "") or "",
        "title": doc.title,
        "doi": doc.doi,
        "year": doc.year,
        "journal": doc.journal,
        "report_id": report.get("report_id", "") if report else "",
        "model": report.get("model", "") if report else "",
        "has_report": bool(report),
        # 精读报告是否带有可回查的原文证据（摘录 + 页码）
        "traceable": bool((info or {}).get("report_ok", bool(report))),
        # 来源类型：精读报告 / 仅解析成功（无精读报告）
        "source": source,
    }


def build_comparison(doc_ids: List[str], dimension: str = "research") -> Dict[str, Any]:
    wanted = list(dict.fromkeys(doc_ids or []))
    if not wanted or len(wanted) > 10:
        raise ComparisonError("请选择 2 至 10 篇不同文献")
    docs = []
    for doc_id in wanted:
        document = store.get_document(doc_id)
        if not document:
            raise ComparisonError(f"文献不存在或已移入回收站：{doc_id}")
        docs.append(document)
    if dimension not in DIMENSIONS:
        raise ComparisonError("未知的比较维度")

    # 来源准入：题名可识别且可追溯到原文；不足 2 篇可分析文献时提示还差几篇
    admission = eligibility.admit(docs, minimum=2)
    if admission["shortage"]:
        raise ComparisonError(eligibility.shortage_message(
            "compare", 2, len(docs), len(admission["admitted"]), admission["excluded"]))
    eligible_docs = admission["admitted"]

    papers: List[Dict[str, Any]] = []
    matrix: Dict[str, List[Dict[str, Any]]] = {name: [] for name in (*DIMENSIONS, "evidence")}
    warnings: List[str] = []
    seen_doi: set[str] = set()

    for doc in eligible_docs:
        report = literature_report_service.get_cached_report(doc.id)
        info = eligibility.assess(doc, report)
        fields = report.get("fields") or {} if report else {}
        evidence = report.get("evidence") or [] if report else []
        papers.append(_paper(doc, report, info))
        ref = _public_ref(doc)
        if doc.doi:
            if doc.doi.lower() in seen_doi:
                warnings.append(f"{ref} 与已有文献 DOI 相同，疑似重复研究")
            seen_doi.add(doc.doi.lower())
        else:
            warnings.append(f"{ref} 缺少 DOI，独立研究身份需人工确认")
        if not fields:
            warnings.append(f"{ref} 尚无 AI 精读报告，对比矩阵中该篇只能标为未报告")

        for name, keys in DIMENSIONS.items():
            items = []
            for key in keys:
                raw = str(fields.get(key) or "").strip()
                value = raw
                if name == "performance" and raw:
                    value = normalize_performance(raw)
                items.append({
                    "field": key,
                    "label": FIELD_LABELS.get(key, key),
                    "content": value,
                    # 报告写了这个维度 / 报告没写（含尚无精读报告）
                    "status": STATUS_REPORTED if raw else STATUS_NOT_REPORTED,
                    "evidence": _evidence_for(evidence, key),
                })
            matrix[name].append({"doc_id": doc.id, "paper_id": doc.paper_id or doc.id, "items": items})
        matrix["evidence"].append({
            "doc_id": doc.id,
            "paper_id": doc.paper_id or doc.id,
            "items": [{
                "field": item.get("field", ""),
                "quote": item.get("quote", ""),
                "page": item.get("page", 0),
                "locator": f"p.{item.get('page', 0)}",
            } for item in evidence],
        })

    missing_conditions = sum(
        1 for row in matrix["conditions"]
        if all(item["status"] != STATUS_REPORTED for item in row["items"])
    )
    if missing_conditions:
        warnings.append(f"{missing_conditions} 篇缺少材料/方法描述，实验条件不可直接横向排名")
    # 归一化覆盖统计：换算了几处数值（按“（原 …）”标记计数），让用户可感知归一化生效
    normalized_count = sum(
        item["content"].count("（原 ")
        for row in matrix["performance"] for item in row["items"]
    )
    if normalized_count:
        warnings.append(f"性能对比已按白名单统一 {normalized_count} 处单位（括号内为原值）；"
                        "白名单外的指标与复合单位保留原样，未做换算")
    warnings.append("单位换算仅为等价展示；实验条件不同的数据不直接排名，请以原始文献为准。")

    result = {
        "schema_version": "1.0",
        "dimension": dimension,
        "paper_count": len(papers),
        "papers": papers,
        "comparison_matrix": matrix,
        "normalization": {
            "engine": f"whitelist-v{performance_service.VERSION}",
            "converted_count": normalized_count,
            "metric_count": len(performance_service.METRICS),
            "unit_count": len(performance_service.UNITS),
        },
        "quality_warnings": warnings,
        # 本次实际进入对比的合格文献与被排除的待补全文献（含原因与下一步操作）
        "scope": eligibility.scope_payload(eligible_docs, admission["excluded"], wanted),
    }
    result["comparison_id"] = hashlib.sha256(
        json.dumps(result, sort_keys=True, ensure_ascii=False, allow_nan=False).encode("utf-8")
    ).hexdigest()
    return result
