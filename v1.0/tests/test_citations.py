import unittest

from src.services.citations import build_citations, format_reference, render_references
from tests.base import make_papers


class TestCitations(unittest.TestCase):
    def test_doi_deduplication(self):
        papers = make_papers(3)
        papers[1].doi = papers[0].doi
        citations = build_citations(papers)
        self.assertEqual(len(citations), 2)
        self.assertEqual(citations[0].key, "[1]")
        self.assertEqual(citations[1].key, "[2]")

    def test_three_styles_contain_title(self):
        citation = build_citations(make_papers(1))[0]
        for style in ("GB/T 7714", "APA", "BibTeX"):
            text = format_reference(citation, style)
            self.assertIn("智能纺织传感器研究", text)
        self.assertIn("[1]", render_references(build_citations(make_papers(1))))


if __name__ == "__main__":
    unittest.main()
