import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from src.clients.llm import LLMClient
from src.db import Database
from src.models import ComparisonMatrix
from src.services.gaps import identify_gaps
from tests.base import make_papers, make_settings


class TestGaps(unittest.TestCase):
    def test_gap_candidates_have_evidence_and_status(self):
        with TemporaryDirectory() as tmp:
            settings = make_settings(Path(tmp))
            db = Database(settings.db_path)
            llm = LLMClient(settings, db)
            papers = make_papers(4)
            interpretations = {}
            for paper in papers:
                interpretations[paper.paper_id] = {
                    "paper_id": paper.paper_id,
                    "fields": {
                        "局限": ["水洗耐久性不足"],
                        "未来方向": ["改进界面结合与多模态融合"],
                    },
                    "evidence": [{
                        "field": "局限", "quote": "水洗耐久性不足", "locator": "p.2"
                    }],
                    "version": "v1",
                }
            comparison = ComparisonMatrix(topic="智能纺织", disagreements=["实验条件不一致"])
            result = identify_gaps("智能纺织", papers, interpretations, comparison,
                                   settings, llm, consent=True)
            self.assertGreater(len(result.candidates), 0)
            self.assertTrue(all(gap.human_status == "待人工核验" for gap in result.candidates))
            self.assertTrue(all(gap.support_evidence for gap in result.candidates))
            scores = [gap.priority_score for gap in result.candidates]
            self.assertEqual(scores, sorted(scores, reverse=True))

    def test_insufficient_studies_returns_lead_only(self):
        with TemporaryDirectory() as tmp:
            settings = make_settings(Path(tmp))
            llm = LLMClient(settings, Database(settings.db_path))
            result = identify_gaps("主题", make_papers(1), {}, ComparisonMatrix(topic="主题"),
                                   settings, llm, consent=True)
            self.assertEqual(len(result.candidates), 0)
            self.assertTrue(any("研究线索" in note for note in result.notes))


if __name__ == "__main__":
    unittest.main()
