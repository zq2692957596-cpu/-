"""测试公共构造：使用临时目录与模拟模式，不访问网络。"""
from __future__ import annotations

import json
from pathlib import Path

from src.config import ROOT, Settings
from src.models import Paper

EXTRA = json.loads((ROOT / "config" / "settings.example.json").read_text(encoding="utf-8"))


def make_settings(tmp_path: Path) -> Settings:
    data_dir = tmp_path / "data"
    return Settings(
        data_dir=data_dir,
        db_path=data_dir / "app.db",
        openalex_mock=True,
        llm_mock=True,
        extra=EXTRA,
    )


def make_papers(count: int = 4) -> list[Paper]:
    papers = []
    for index in range(count):
        papers.append(Paper(
            paper_id=f"p{index}",
            title=f"智能纺织传感器研究 {index}",
            authors=[f"Author {index}"],
            year=2022 + index,
            journal="Textile Research Journal",
            doi=f"10.1000/test.{index}",
            keywords=["智能纺织", "传感器"],
            abstract=(
                "研究柔性电子纺织品与导电纤维，用于可穿戴生理信号监测。"
                "实验结果显示传感器性能良好。局限是水洗耐久性不足，未来方向是改进界面结合与多模态融合。"
            ),
        ))
    return papers
