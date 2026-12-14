import unittest

from src.models import GapCandidate, Paper
from src.utils import to_dict


class TestModels(unittest.TestCase):
    def test_paper_serialization(self):
        paper = Paper(paper_id="p1", title="测试文献", authors=["A"], year=2024)
        data = to_dict(paper)
        self.assertEqual(data["title"], "测试文献")
        self.assertIsInstance(data["authors"], list)
        self.assertIn("created_at", data)

    def test_gap_defaults_verification_status(self):
        gap = GapCandidate(gap_id="g1", question="存在研究空白吗？")
        data = to_dict(gap)
        self.assertEqual(data["human_status"], "待人工核验")
        self.assertEqual(data["priority_level"], "低")


if __name__ == "__main__":
    unittest.main()
