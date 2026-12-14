import unittest

from src.models import Paper, SearchQuery
from src.services.retrieval import deduplicate_papers, rank_papers, screen_topic
from tests.base import make_settings, make_papers


class TestRetrieval(unittest.TestCase):
    def setUp(self):
        self.settings = make_settings(__import__("pathlib").Path("."))

    def test_relevance_and_screen(self):
        paper = make_papers(1)[0]
        label, score, basis = screen_topic(paper, "智能纺织传感器", self.settings)
        self.assertIn(label, {"相关", "潜在交叉", "关联弱", "无法判断"})
        self.assertGreaterEqual(score, 0.0)
        self.assertIn("相关度", basis)

    def test_deduplicate_by_doi(self):
        papers = make_papers(2)
        papers[1].doi = papers[0].doi
        result, notes = deduplicate_papers(papers)
        self.assertEqual(len(result), 1)
        self.assertEqual(len(notes), 1)

    def test_rank(self):
        papers = make_papers(3)
        ranked = rank_papers(papers, "智能纺织", self.settings)
        self.assertEqual(len(ranked), 3)
        self.assertGreaterEqual(ranked[0].relevance_score, ranked[-1].relevance_score)

    def test_build_filters_note(self):
        from src.clients.openalex import build_filters
        query = SearchQuery(topic="纺织", should=["导电纤维", "柔性电子"], must_not=["综述"])
        filters, search, note = build_filters(query)
        self.assertTrue(any("title.search" in item for item in filters))
        self.assertEqual(search, "纺织")
        self.assertIn("OR", note)


if __name__ == "__main__":
    unittest.main()
