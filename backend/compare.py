"""勾选文献的主题分组与比较：本地可复现分组 + 同一套 DeepSeek 比较结论。"""
from __future__ import annotations

from typing import Any, Dict, List

from . import ai, algorithms

COMPARE_SYSTEM = (
    "你是纺织科研文献比较助手。只依据给定文献题录与摘要比较，不补全外部知识。"
    "结论中的每句判断必须用 [n] 指向给定文献编号；不确定时写“摘要未提供”。"
    "只输出 JSON 对象：{\"summary\": string, \"dimensions\": [{\"name\": string, \"finding\": string, \"citations\": [integer]}], \"limitations\": string}"
)


def _references(docs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return ai.build_references(docs)


def _prompt(references: List[Dict[str, Any]], groups: List[Dict[str, Any]],
            documents: List[Dict[str, Any]]) -> str:
    lines = ["请比较以下论文（编号即引用标记）：", ""]
    by_id = {doc.get("id"): doc for doc in documents}
    for ref in references:
        lines.append(f"[{ref['index']}] {ref['title']}（{ref['year'] or '年份未知'}）")
        lines.append(f"摘要：{ref['abstract'] or '摘要未提供'}")
        doc = by_id.get(ref["doc_id"], {})
        parsed = " ".join(str(doc.get(field) or "") for field in ("methods", "materials", "results"))
        if parsed.strip():
            lines.append(f"已解析正文要点：{parsed[:800]}")
        if doc.get("ai_result"):
            lines.append(f"已有 AI 分析：{str(doc['ai_result'])[:600]}")
        lines.append("")
    lines.append("本地可复现的主题分组：")
    for group in groups:
        lines.append(f"- {group['label']}：{', '.join(str(i) for i in group['doc_ids'])}")
    return "\n".join(lines)


def compare(documents: List[Dict[str, Any]], nr_topics: int = 4) -> Dict[str, Any]:
    """对勾选文献做分组与 AI 比较；AI 状态单独返回，不影响本地分组。"""
    refs = _references(documents)
    groups_raw = algorithms.cluster_abstracts(documents, nr_topics)
    id_to_ref = {ref["doc_id"]: ref["index"] for ref in refs}
    groups = [{
        "id": group.get("id", ""),
        "label": group.get("label", ""),
        "keywords": group.get("keywords", []),
        "doc_ids": list(group.get("representative_docs") or []),
        "citations": [id_to_ref[doc_id] for doc_id in group.get("representative_docs") or []
                      if doc_id in id_to_ref],
    } for group in groups_raw]

    payload: Dict[str, Any] = {
        "groups": groups,
        "references": refs,
        "ai_status": "ok",
        "ai_message": "",
        "summary": "",
        "dimensions": [],
        "limitations": "",
    }
    if len(documents) < 2:
        payload.update(ai_status="skipped", ai_message="至少需要 2 篇文献才能比较")
        return payload
    if not ai.status().get("configured"):
        payload.update(ai_status="unconfigured", ai_message="请先配置 DeepSeek：缺少 DEEPSEEK_API_KEY")
        return payload

    try:
        outcome = ai.chat(_prompt(refs, groups, documents), COMPARE_SYSTEM, json_mode=True)
        data = ai._parse_json(outcome.content)
        summary = str(data.get("summary") or "").strip()
        dimensions = []
        for item in data.get("dimensions") or []:
            if not isinstance(item, dict):
                continue
            citations = [int(number) for number in item.get("citations") or []
                         if str(number).isdigit() and 1 <= int(number) <= len(refs)]
            finding = str(item.get("finding") or "").strip()
            if finding:
                dimensions.append({"name": str(item.get("name") or "比较维度"),
                                   "finding": finding, "citations": sorted(set(citations))})
        payload.update(summary=summary, dimensions=dimensions,
                       limitations=str(data.get("limitations") or "").strip(),
                       model=outcome.model)
    except (ai.AIConfigError, ai.AICallError) as exc:
        payload.update(ai_status="error", ai_message=str(exc))
    except Exception as exc:
        payload.update(ai_status="error", ai_message=f"比较生成失败：{exc}")
    return payload
