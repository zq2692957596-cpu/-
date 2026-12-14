"""离线演示数据。仅在 OPENALEX_MOCK=1 或 LLM_MOCK=1 时使用，结果会显式标注「模拟」。"""
from __future__ import annotations

from typing import Any, Dict, List

MOCK_PAPERS: List[Dict[str, Any]] = [
    {
        "title": "Flexible electronic textiles for wearable sensing: a review",
        "authors": ["Li Y.", "Zhang H."],
        "year": 2024,
        "journal": "Textile Research Journal",
        "doi": "10.1000/mock.2024.001",
        "keywords": ["智能纺织", "柔性电子", "可穿戴传感"],
        "abstract": "柔性电子纺织品将导电纤维与织物结构结合，用于生理信号长期监测。现有研究已实现心电、呼吸与应变信号采集，但水洗耐久性与皮肤舒适性仍不足。未来方向包括可降解封装材料与多模态融合。本文综述了材料体系、制备工艺与传感性能。",
    },
    {
        "title": "Conductive fiber-based strain sensors with high durability",
        "authors": ["Wang X.", "Chen L.", "Sun M."],
        "year": 2025,
        "journal": "ACS Applied Materials & Interfaces",
        "doi": "10.1000/mock.2025.002",
        "keywords": ["导电纤维", "应变传感", "耐久性"],
        "abstract": "制备了基于碳纳米管包覆氨纶的导电纤维应变传感器，应变范围是 0.5%–80%，灵敏度 GF 为 12.4。经过 50 次水洗后信号漂移约 18%。作者指出水洗后导电网络断裂是主要局限，未来需改进界面结合。",
    },
    {
        "title": "Washable textile electrodes for long-term ECG monitoring",
        "authors": ["Zhao J.", "Liu Q."],
        "year": 2023,
        "journal": "IEEE Transactions on Biomedical Engineering",
        "doi": "10.1000/mock.2023.003",
        "keywords": ["纺织电极", "心电监测", "水洗耐久性"],
        "abstract": "研究银纤维混纺织物电极在 30 次标准水洗后的心电信号质量，信噪比保持在 24 dB 以上。局限是电极与皮肤接触阻抗受湿度影响较大，且未验证超过 72 小时的连续佩戴。未来工作应关注长期佩戴舒适性。",
    },
    {
        "title": "Moisture-responsive smart textiles for adaptive thermal regulation",
        "authors": ["Huang R.", "Zhou T."],
        "year": 2025,
        "journal": "Advanced Fiber Materials",
        "doi": "10.1000/mock.2025.004",
        "keywords": ["湿度响应", "热管理", "智能纺织"],
        "abstract": "利用湿度响应聚合物纤维实现自适应热调节，在相对湿度 30%–90% 区间导热系数变化 35%。实验未评估多次吸湿脱湿循环后的疲劳性能，也未与商用相变材料做统一条件下的对比。作者建议未来开展标准化循环测试。",
    },
    {
        "title": "Biocompatible fiber sensors for sweat glucose monitoring",
        "authors": ["Sun M.", "Xu K."],
        "year": 2024,
        "journal": "Biosensors and Bioelectronics",
        "doi": "10.1000/mock.2024.005",
        "keywords": ["生物相容", "汗液传感", "葡萄糖", "可穿戴"],
        "abstract": "开发可穿戴纤维葡萄糖传感器，检测限 0.02 mmol/L。局限包括汗液流速对读数影响显著、样本量仅 8 人，且缺乏长期生物相容性数据。未来需在更大队列与真实运动场景中验证。",
    },
    {
        "title": "Energy harvesting textile generators based on triboelectric effect",
        "authors": ["Chen L.", "Wu D."],
        "year": 2022,
        "journal": "Nano Energy",
        "doi": "10.1000/mock.2022.006",
        "keywords": ["摩擦电", "能量收集", "自供电", "纺织"],
        "abstract": "构建摩擦电纺织发电机，输出功率密度 0.8 W/m2。研究未解决织物形变下输出衰减问题，且缺少与柔性电池集成的系统级测试。作者提出未来应关注纺织结构与电输出的耦合建模。",
    },
]

MOCK_INTERPRETATION = {
    "研究目标": "面向可穿戴场景开发高性能纺织传感材料与器件",
    "材料": "导电纤维、银纤维混纺织物、湿度响应聚合物（按论文内容填写）",
    "方法": "材料制备、结构表征、电学/力学性能与传感测试",
    "实验条件": "室温，标准大气压；具体条件见原文",
    "性能": ["灵敏度 GF=12.4（原文示例值）", "水洗 50 次后漂移约 18%"],
    "结论": "所制备器件在特定条件下实现有效信号采集",
    "局限": ["水洗耐久性不足", "长期佩戴验证缺失", "不同研究实验条件不一致"],
    "未来方向": ["界面结合改进", "多模态融合", "标准化循环测试"],
}

MOCK_GAPS = [
    {
        "question": "洗涤-形变耦合条件下纺织传感器的失效机制与寿命预测模型是什么？",
        "type": "系统推断",
        "potential_value": "高：直接决定可穿戴产品可用性",
        "verification_suggestion": "补充洗涤次数与循环形变交叉实验，建立加速老化模型",
        "counter_evidence_note": "部分论文仅报告单一水洗测试，未覆盖耦合条件",
    },
    {
        "question": "统一实验条件下不同湿度响应纤维热管理性能的可比性如何？",
        "type": "系统推断",
        "potential_value": "中：需要标准化测试协议",
        "verification_suggestion": "在同一湿度与温度梯度下复现对比实验",
    },
    {
        "question": "自供电纺织系统与传感模块的集成及长期稳定性如何验证？",
        "type": "系统推断",
        "potential_value": "高：系统级空白",
        "verification_suggestion": "构建织物级能量收集-传感一体化样机并做长期测试",
    },
    {
        "question": "小样本生理信号验证结论在更大人群中的泛化性如何？",
        "type": "系统推断",
        "potential_value": "中：需扩大队列",
        "verification_suggestion": "扩大样本量并纳入不同年龄与运动状态",
    },
]

MOCK_COMPARISON = {
    "consensus": [
        "多数研究采用导电纤维或纺织电极实现可穿戴信号采集",
        "水洗耐久性与长期佩戴验证是共同薄弱点",
    ],
    "disagreements": [
        "不同研究的实验条件与性能指标单位不一致，未做直接排名",
        "部分研究只报告单次水洗结果，部分研究报告 30-50 次循环",
    ],
    "trends": [
        "近三年研究从单一传感向多模态融合与自供电集成发展",
        "生物相容性与可降解封装开始受到关注",
    ],
}

MOCK_REVIEW = {
    "研究现状": "可穿戴智能纺织品研究集中于导电纤维、纺织电极与柔性传感结构，近三年论文数量持续增长。",
    "主要方法": "材料制备以涂覆、纺丝与编织为主；性能评价以电学响应、水洗耐久性与生物相容性为核心。",
    "关键结论": "现有器件在单一性能指标上表现良好，但跨研究可比性有限。",
    "趋势": "多模态融合、自供电集成与可降解封装成为主要方向。",
    "研究不足": "水洗-形变耦合失效机制、统一测试协议与长期人体验证仍不充分。",
}
