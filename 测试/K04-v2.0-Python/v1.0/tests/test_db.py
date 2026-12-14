import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from src.db import Database
from src.models import GapCandidate, KnowledgeCard
from src.utils import hash_password, verify_password
from tests.base import make_papers


class TestDatabase(unittest.TestCase):
    def test_paper_and_gap_crud(self):
        with TemporaryDirectory() as tmp:
            db = Database(Path(tmp) / "app.db")
            db.create_user("admin", hash_password("a-long-password"), "admin")
            user = db.get_user("admin")
            self.assertEqual(user["role"], "admin")
            self.assertTrue(verify_password("a-long-password", user["password_hash"]))

            paper = make_papers(1)[0]
            db.upsert_paper(paper)
            self.assertEqual(len(db.list_papers()), 1)
            self.assertEqual(db.get_paper(paper.paper_id).title, paper.title)

            gap = GapCandidate(gap_id="g1", question="测试空白？", priority_score=0.8)
            db.save_gaps("智能纺织", [gap])
            self.assertEqual(len(db.list_gaps("智能纺织")), 1)
            db.set_gap_status("g1", "已人工核验")
            self.assertEqual(db.list_gaps("智能纺织")[0].human_status, "已人工核验")

            card = KnowledgeCard(card_id="c1", title="知识卡", type="方法", content="内容")
            db.save_card(card)
            self.assertEqual(len(db.list_cards()), 1)

    def test_budget_reservation(self):
        with TemporaryDirectory() as tmp:
            db = Database(Path(tmp) / "app.db")
            self.assertTrue(db.reserve_with_limit(10, 50))
            self.assertTrue(db.reserve_with_limit(40, 50))
            self.assertFalse(db.reserve_with_limit(1, 50))
            db.settle_budget(10, 3)
            self.assertAlmostEqual(db.budget_state()["spent"], 3)


if __name__ == "__main__":
    unittest.main()
