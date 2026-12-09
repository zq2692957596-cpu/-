import unittest
from pathlib import Path

from src.services.clustering import cluster_papers
from src.services.retrieval import rank_papers
from tests.base import make_papers, make_settings


class TestClustering(unittest.TestCase):
    def test_clusters_have_labels_and_papers(self):
        settings = make_settings(Path("."))
        papers = rank_papers(make_papers(6), "智能纺织传感器", settings)
        clusters = cluster_papers(papers, settings)
        self.assertGreaterEqual(len(clusters), 1)
        self.assertTrue(all(cluster.label for cluster in clusters))
        self.assertEqual(sum(len(cluster.paper_ids) for cluster in clusters), len(papers))

    def test_single_paper_no_kmeans(self):
        settings = make_settings(Path("."))
        clusters = cluster_papers(make_papers(1), settings)
        self.assertEqual(len(clusters), 1)
        self.assertIn("不足", clusters[0].rationale)


if __name__ == "__main__":
    unittest.main()
