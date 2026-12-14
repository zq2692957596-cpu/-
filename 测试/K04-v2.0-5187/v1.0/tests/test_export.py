import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from src.models import GapCandidate, ReviewPackage
from src.services.citations import build_citations
from src.services.export import export_gaps_csv, export_markdown
from tests.base import make_papers


class TestExport(unittest.TestCase):
    def test_markdown_contains_sections_and_status(self):
        with TemporaryDirectory() as tmp:
            review = ReviewPackage(
                topic="智能纺织",
                outline=[{"number": "1", "title": "研究现状", "description": "归纳"}],
                sections={"研究现状": "测试段落"},
                citations=build_citations(make_papers(1)),
                gaps=[GapCandidate(gap_id="g1", question="测试空白？")],
            )
            path = export_markdown(review, Path(tmp))
            text = path.read_text(encoding="utf-8")
            self.assertIn("研究现状", text)
            self.assertIn("待人工核验", text)
            self.assertIn("[1]", text)

            second = export_markdown(review, Path(tmp))
            self.assertNotEqual(path.name, second.name)

    def test_gap_csv(self):
        with TemporaryDirectory() as tmp:
            path = export_gaps_csv([GapCandidate(gap_id="g1", question="测试空白？")], Path(tmp))
            self.assertIn("human_status", path.read_text(encoding="utf-8-sig"))


if __name__ == "__main__":
    unittest.main()
