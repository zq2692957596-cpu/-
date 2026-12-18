"""Spec C 排序测试：默认导入时间倒序、发表时间、最近阅读、标题（拼音/字母）、缺失值末尾。

使用临时数据库，不触碰真实数据。
"""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend import app as app_module, store
from backend.schemas import Document


def _doc(doc_id: str, title: str, *, created_at: str = "", published_at: str = "",
         year: int | None = 2024, seq: int | None = None) -> Document:
    return Document(id=doc_id, title=title, abstract="摘要", year=year, seq=seq,
                    created_at=created_at, published_at=published_at, source="上传")


class SortingTestBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-sorting-"))
        cls.original = {"DATA_DIR": store.DATA_DIR, "DB_PATH": store.DB_PATH}
        store.DATA_DIR = cls.tmp
        store.DB_PATH = cls.tmp / "test.db"
        store.init()

    @classmethod
    def tearDownClass(cls) -> None:
        store.DATA_DIR = cls.original["DATA_DIR"]
        store.DB_PATH = cls.original["DB_PATH"]
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self) -> None:
        with store.connect() as connection:
            connection.execute("DELETE FROM documents")
        self.client = TestClient(app_module.app)

    def _titles(self, **params) -> list[str]:
        response = self.client.get("/api/papers", params=params)
        self.assertEqual(response.status_code, 200)
        return [item["title"] for item in response.json()["items"]]


class DefaultSortTest(SortingTestBase):
    def test_default_is_import_time_desc(self) -> None:
        store.save_paper(_doc("a", "较早导入", created_at="2026-01-01T10:00:00+08:00", seq=1))
        store.save_paper(_doc("b", "最近导入", created_at="2026-03-01T10:00:00+08:00", seq=2))
        self.assertEqual(self._titles()[:2], ["最近导入", "较早导入"])

    def test_scene1_newly_imported_older_paper_ranks_first(self) -> None:
        # 今天导入的一篇较早发表的论文，在默认排序下应靠前
        store.save_paper(_doc("old", "往年发表", created_at="2026-12-18T09:00:00+08:00",
                              published_at="2015-05-01", year=2015, seq=1))
        store.save_paper(_doc("new", "近期发表", created_at="2026-01-01T09:00:00+08:00",
                              published_at="2026-01-01", year=2026, seq=2))
        self.assertEqual(self._titles()[0], "往年发表")

    def test_created_asc_reverses(self) -> None:
        store.save_paper(_doc("a", "较早导入", created_at="2026-01-01T10:00:00+08:00", seq=1))
        store.save_paper(_doc("b", "最近导入", created_at="2026-03-01T10:00:00+08:00", seq=2))
        self.assertEqual(self._titles(sort="created_asc")[:2], ["较早导入", "最近导入"])


class PublishedSortTest(SortingTestBase):
    def test_scene2_published_desc_newer_first_and_missing_last(self) -> None:
        store.save_paper(_doc("a", "2019年发表", published_at="2019-03-01", created_at="2026-03-01"))
        store.save_paper(_doc("b", "2024年发表", published_at="2024-06-01", created_at="2026-01-01"))
        store.save_paper(_doc("c", "缺发表时间", published_at="", created_at="2026-05-01"))
        self.assertEqual(self._titles(sort="published_desc"),
                         ["2024年发表", "2019年发表", "缺发表时间"])

    def test_published_missing_stays_last_when_reversed(self) -> None:
        store.save_paper(_doc("a", "2019年发表", published_at="2019-03-01", created_at="2026-03-01"))
        store.save_paper(_doc("b", "2024年发表", published_at="2024-06-01", created_at="2026-01-01"))
        store.save_paper(_doc("c", "缺发表时间", published_at="", created_at="2026-05-01"))
        self.assertEqual(self._titles(sort="published_asc"),
                         ["2019年发表", "2024年发表", "缺发表时间"])


class ReadSortTest(SortingTestBase):
    def test_scene3_open_paper_updates_recent_read(self) -> None:
        store.save_paper(_doc("a", "甲文", created_at="2026-01-01"))
        store.save_paper(_doc("b", "乙文", created_at="2026-02-01"))
        # 打开甲文正文 -> 最近阅读应排第一
        self.client.get("/api/papers/a")
        self.assertEqual(self._titles(sort="read_desc")[0], "甲文")

    def test_never_read_goes_last(self) -> None:
        store.save_paper(_doc("a", "甲文", created_at="2026-01-01"))
        store.save_paper(_doc("b", "乙文", created_at="2026-02-01"))
        self.client.get("/api/papers/b")
        order = self._titles(sort="read_desc")
        self.assertEqual(order[0], "乙文")
        self.assertEqual(order[-1], "甲文")


class TitleSortTest(SortingTestBase):
    def test_title_pinyin_and_letter_default_asc(self) -> None:
        store.save_paper(_doc("z", "张", created_at="2026-01-01"))
        store.save_paper(_doc("a", "阿", created_at="2026-01-02"))
        store.save_paper(_doc("l", "李", created_at="2026-01-03"))
        store.save_paper(_doc("e", "  apple ", created_at="2026-01-04"))
        # 默认标题升序：英文按字母（忽略空格大小写）→ 中文按拼音（阿 a、李 l、张 z）
        self.assertEqual(self._titles(sort="title_asc"), ["  apple ", "阿", "李", "张"])

    def test_title_ignores_case_and_surrounding_spaces(self) -> None:
        store.save_paper(_doc("u", "Banana", created_at="2026-01-01"))
        store.save_paper(_doc("l", "  apple ", created_at="2026-01-02"))
        self.assertEqual(self._titles(sort="title_asc"), ["  apple ", "Banana"])

    def test_title_missing_goes_last(self) -> None:
        store.save_paper(_doc("a", "Beta", created_at="2026-01-01"))
        store.save_paper(_doc("m", "   ", created_at="2026-01-02"))
        store.save_paper(_doc("b", "Alpha", created_at="2026-01-03"))
        self.assertEqual(self._titles(sort="title_asc"), ["Alpha", "Beta", "   "])
        self.assertEqual(self._titles(sort="title_desc")[-1], "   ")


class StabilityTest(SortingTestBase):
    def test_same_import_time_keeps_original_order(self) -> None:
        # 同一批导入且时间相同：保持原导入顺序（seq）
        store.save_paper(_doc("a", "第一篇", created_at="2026-01-01T10:00:00+08:00", seq=1))
        store.save_paper(_doc("b", "第二篇", created_at="2026-01-01T10:00:00+08:00", seq=2))
        store.save_paper(_doc("c", "第三篇", created_at="2026-01-01T10:00:00+08:00", seq=3))
        self.assertEqual(self._titles(sort="created_desc"), ["第一篇", "第二篇", "第三篇"])


class CreatedAtImmutableTest(SortingTestBase):
    def test_editing_metadata_does_not_change_created_at(self) -> None:
        store.save_paper(_doc("a", "原标题", created_at="2026-01-01T10:00:00+08:00"))
        self.client.put("/api/papers/a", json={"title": "改后标题"})
        item = self.client.get("/api/papers").json()["items"][0]
        self.assertEqual(item["created_at"], "2026-01-01T10:00:00+08:00")


if __name__ == "__main__":
    unittest.main()
