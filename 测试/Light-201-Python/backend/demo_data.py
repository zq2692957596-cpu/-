"""集中管理的演示数据。仅在用户主动加载演示模式时使用，前端会明确标注。"""
from __future__ import annotations

from typing import Any, Dict, List

DEMO_DOCUMENTS: List[Dict[str, Any]] = [
    {"id": "d1", "title": "Flexible strain sensors based on conductive fibers",
     "abstract": "导电纤维应变传感器在可穿戴监测中得到广泛应用。现有研究实现了较高灵敏度，但水洗耐久性不足，长期佩戴稳定性尚未验证。未来方向是改进界面结合。",
     "year": 2023, "doi": "10.1000/demo.2023.001", "authors": ["Li Y."], "journal": "Textile Research Journal",
     "keywords": ["柔性应变传感", "导电纤维"], "source": "演示数据", "missing_fields": []},
    {"id": "d2", "title": "Triboelectric textile generators for self-powered sensing",
     "abstract": "摩擦电纺织发电机实现自供能传感。研究指出织物形变下输出衰减是主要挑战，缺少与柔性电池集成的系统级测试。后续需要建立耦合模型。",
     "year": 2024, "doi": "10.1000/demo.2024.002", "authors": ["Chen L."], "journal": "Nano Energy",
     "keywords": ["能量采集", "自供能"], "source": "演示数据", "missing_fields": []},
    {"id": "d3", "title": "Moisture-responsive fibers for adaptive thermal regulation",
     "abstract": "湿度响应纤维用于自适应热管理，导热系数随湿度显著变化。缺点是循环疲劳性能缺乏评估，且不同研究实验条件不一致。未来应开展标准化测试。",
     "year": 2025, "doi": "10.1000/demo.2025.003", "authors": ["Huang R."], "journal": "Advanced Fiber Materials",
     "keywords": ["热管理", "舒适性"], "source": "演示数据", "missing_fields": []},
    {"id": "d4", "title": "Textile electrodes for long-term ECG monitoring",
     "abstract": "银纤维织物电极用于长期心电监测。局限是接触阻抗受湿度影响较大，尚未验证超过 72 小时连续佩戴。需要扩大人体验证队列。",
     "year": 2024, "doi": "10.1000/demo.2024.004", "authors": ["Zhao J."], "journal": "IEEE TBME",
     "keywords": ["生物信号监测", "纺织电极"], "source": "演示数据", "missing_fields": []},
    {"id": "d5", "title": "Biodegradable fiber substrates for wearable electronics",
     "abstract": "可降解纤维衬底用于柔性电子，可降低环境负担。目前机械强度仍不足，降解周期与器件寿命难以匹配。建议开展材料改性研究。",
     "year": 2025, "doi": "10.1000/demo.2025.005", "authors": ["Sun M."], "journal": "Green Materials",
     "keywords": ["绿色可降解", "柔性电子"], "source": "演示数据", "missing_fields": []},
    {"id": "d6", "title": "Wash durability of conductive textile networks",
     "abstract": "研究导电纺织网络在 50 次水洗后的性能衰减。结果表明信号漂移明显，界面结合不足是主要问题。后续应建立加速老化模型。",
     "year": 2023, "doi": "10.1000/demo.2023.006", "authors": ["Wang X."], "journal": "Textile Research Journal",
     "keywords": ["耐久性", "导电网络"], "source": "演示数据", "missing_fields": []},
    {"id": "d7", "title": "Multimodal sensing textile for physiological signals",
     "abstract": "多模态传感纺织品的出现推动了可穿戴监测发展，但不同模态数据融合方法尚不成熟，缺乏统一验证标准。未来需要跨场景数据集。",
     "year": 2026, "doi": "10.1000/demo.2026.007", "authors": ["Xu K."], "journal": "Advanced Fiber Materials",
     "keywords": ["生物信号监测", "多模态"], "source": "演示数据", "missing_fields": []},
    {"id": "d8", "title": "Energy harvesting and thermal comfort in smart textiles",
     "abstract": "自供能织物与热管理功能开始融合，但系统集成后舒适性下降，尚未解决散热与电输出之间的权衡问题。后续应优化纤维结构。",
     "year": 2025, "doi": "10.1000/demo.2025.008", "authors": ["Zhou T."], "journal": "Nano Energy",
     "keywords": ["能量采集", "热管理"], "source": "演示数据", "missing_fields": []},
]
