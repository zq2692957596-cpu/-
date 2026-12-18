from __future__ import annotations

import sys
import tempfile
import types
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from backend import fulltext_backfill as fb
from backend import papers, store
from backend.schemas import Document


class FulltextBackfillTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(store, "DATA_DIR", temp))
        self.enterContext(patch.object(store, "DB_PATH", temp / "k04.db"))
        self.enterContext(patch.object(papers, "PDF_DIR", temp / "pdfs"))
        self.enterContext(patch.object(papers, "TEXTILE_PDF_DIR", temp / "textile_pdfs"))
        self.enterContext(patch.object(fb, "TEXTILE_PDF_DIR", temp / "textile_pdfs"))
        self.enterContext(patch.dict(fb._JOBS, clear=True))
        store.init()

    def make_doc(self, **kwargs) -> Document:
        payload = {
            "id": kwargs.pop("id", "p-1"),
            "title": kwargs.pop("title", "导电纱线水洗耐久性研究"),
            "authors": kwargs.pop("authors", ["张三"]),
            "year": kwargs.pop("year", 2024),
            "doi": kwargs.pop("doi", ""),
            "parse_status": kwargs.pop("parse_status", "仅题录"),
        }
        payload.update(kwargs)
        document = Document(**payload)
        store.save_paper(document)
        return document

    def test_title_similarity_and_metadata_matches(self) -> None:
        self.assertGreaterEqual(
            fb.title_similarity("导电纱线水洗耐久性", "导电纱线的水洗耐久性研究"), 0.8)
        self.assertLess(fb.title_similarity("导电纱线", "汽车轮胎耐磨性"), 0.5)
        doc = self.make_doc()
        good = {"title": "导电纱线水洗耐久性研究", "authors": ["张三"], "year": 2024}
        self.assertTrue(fb.metadata_matches(doc, good))
        self.assertFalse(fb.metadata_matches(doc, {**good, "title": "汽车轮胎耐磨性"}))
        self.assertFalse(fb.metadata_matches(doc, {**good, "year": 2019}))
        self.assertFalse(fb.metadata_matches(doc, {**good, "authors": ["李四"]}))

    def test_select_candidates_skips_unavailable_and_cooling(self) -> None:
        ready = self.make_doc(id="ready")
        with_pdf = self.make_doc(id="pdf", pdf_path="textile_pdfs/x.pdf")
        interview = self.make_doc(id="news", title="行业访谈：纺织材料趋势")
        future = (datetime.now().astimezone() + timedelta(hours=10)).isoformat(timespec="seconds")
        cooling = self.make_doc(id="cool", fulltext_status="补全失败", fulltext_cooldown_until=future)
        past = (datetime.now().astimezone() - timedelta(hours=10)).isoformat(timespec="seconds")
        expired = self.make_doc(id="expired", fulltext_status="补全失败", fulltext_cooldown_until=past)
        targets, skipped = fb.select_candidates(store.list_documents())
        self.assertEqual({item.id for item in targets}, {"ready", "expired"})
        reasons = {item["id"]: item["reason"] for item in skipped}
        self.assertIn("已有 PDF", reasons["pdf"])
        self.assertIn("新闻", reasons["news"])
        self.assertIn("冷却", reasons["cool"])
        self.assertEqual(fb.select_candidates(store.list_documents(), ["missing"])[1][0]["reason"],
                         "文献不存在或已删除")
        self.assertEqual(ready.parse_status, "仅题录")

    def test_discover_pdf_url_uses_source_order(self) -> None:
        doc = self.make_doc()
        calls: list[str] = []
        unpaywall = MagicMock(side_effect=lambda *_: calls.append("unpaywall") or [])
        arxiv = MagicMock(side_effect=lambda *_: calls.append("arxiv") or ["https://example.org/a.pdf"])
        europe = MagicMock(side_effect=lambda *_: calls.append("europe") or [])
        openaire = MagicMock(side_effect=lambda *_: calls.append("openaire") or [])
        sources = {"Unpaywall": unpaywall, "arXiv": arxiv, "Europe PMC": europe, "OpenAIRE": openaire}
        with patch.object(fb, "SOURCE_FUNCS", sources):
            url, source, _notes = fb.discover_pdf_url(doc, {"doi": "10.1/test"})
        self.assertEqual(url, "https://example.org/a.pdf")
        self.assertEqual(source, "arXiv")
        self.assertEqual(calls, ["unpaywall", "arxiv"])

    def test_discover_pdf_url_continues_after_source_error(self) -> None:
        doc = self.make_doc()
        sources = {
            "Unpaywall": MagicMock(side_effect=fb.BackfillError("未配置邮箱")),
            "arXiv": MagicMock(return_value=["https://example.org/b.pdf"]),
            "Europe PMC": MagicMock(return_value=[]),
            "OpenAIRE": MagicMock(return_value=[]),
        }
        with patch.object(fb, "SOURCE_FUNCS", sources):
            url, source, notes = fb.discover_pdf_url(doc, {})
        self.assertEqual(source, "arXiv")
        self.assertTrue(url.endswith("b.pdf"))
        self.assertTrue(any("未配置邮箱" in item for item in notes))

    def test_validate_pdf_with_pypdf(self) -> None:
        class FakePage:
            def extract_text(self) -> str:
                return "导电纱线水洗耐久性研究\n摘要：本文研究导电纱线。"

        class FakeReader:
            def __init__(self, stream) -> None:
                self.stream = stream
                self.metadata = {"/Title": "导电纱线水洗耐久性研究"}
                self.pages = [FakePage()]

        fake_module = types.SimpleNamespace(PdfReader=FakeReader)
        with patch.dict(sys.modules, {"pypdf": fake_module}):
            result = fb.validate_pdf(b"%PDF-1.4 fake", "导电纱线水洗耐久性研究")
        self.assertEqual(result["pages"], 1)
        self.assertGreaterEqual(result["similarity"], 0.8)

        class MismatchPage:
            def extract_text(self) -> str:
                return "汽车轮胎耐磨性能研究"

        class MismatchReader:
            metadata = {"/Title": "汽车轮胎耐磨性能研究"}
            pages = [MismatchPage()]

            def __init__(self, stream) -> None:
                pass

        with patch.dict(sys.modules, {"pypdf": types.SimpleNamespace(PdfReader=MismatchReader)}):
            with self.assertRaises(fb.BackfillError) as ctx:
                fb.validate_pdf(b"%PDF-1.4 fake", "导电纱线水洗耐久性研究")
        self.assertIn("标题与题录不一致", str(ctx.exception))

    def test_save_pdf_uses_textile_pdfs(self) -> None:
        info = fb.save_pdf("p-1", b"%PDF-1.4 data", "导电纱线.pdf")
        self.assertTrue(info["pdf_path"].startswith("textile_pdfs/"))
        self.assertTrue((fb.TEXTILE_PDF_DIR / f"{info['pdf_sha1']}.pdf").is_file())

    def test_apply_success_and_failure_writeback(self) -> None:
        success_doc = self.make_doc(id="ok")
        pdf_info = {
            "pdf_name": "ok.pdf", "pdf_path": "textile_pdfs/abc.pdf", "pdf_size": 100,
            "pdf_sha1": "abc", "pdf_uploaded_at": "2026-12-18T00:00:00+08:00",
        }
        fb.apply_success(success_doc, pdf_info, {"pages": 3, "similarity": 0.91},
                         "arXiv", "https://example.org/ok.pdf", "题录匹配", 1)
        saved = store.get_document("ok")
        self.assertIsNotNone(saved)
        assert saved is not None
        self.assertEqual(saved.fulltext_status, "PDF可用")
        self.assertEqual(saved.parse_status, "成功")
        self.assertEqual(saved.pdf_path, "textile_pdfs/abc.pdf")
        self.assertEqual(saved.fulltext_attempts, 1)

        failed_doc = self.make_doc(id="bad")
        fb.apply_failure(failed_doc, "四个合法开放源均未提供可用 PDF", 24, 2)
        failed = store.get_document("bad")
        assert failed is not None
        self.assertEqual(failed.fulltext_status, "补全失败")
        self.assertTrue(failed.fulltext_cooldown_until)
        self.assertIn("合法开放源", failed.fulltext_reason)
        self.assertEqual(failed.fulltext_attempts, 2)

    def test_build_markdown_report(self) -> None:
        job = fb.BackfillJob("job-1", total=3)
        job.succeeded = 1
        job.failed = 2
        job.skipped = 1
        job.publish({"type": "progress", "status": "success", "title": "论文A",
                     "source": "arXiv", "pages": 4, "similarity": 0.93})
        job.publish({"type": "progress", "status": "failed", "title": "论文B",
                     "reason": "PDF 标题不一致"})
        job.publish({"type": "progress", "status": "skipped", "title": "行业访谈",
                     "reason": "默认跳过"})
        report = fb.build_markdown_report(job)
        self.assertIn("- 成功：1 篇", report)
        self.assertIn("- 失败：1 篇", report)
        self.assertIn("- 跳过：1 篇", report)
        self.assertIn("PDF 标题不一致", report)
        self.assertIn("Unpaywall / arXiv / Europe PMC / OpenAIRE", report)

    def test_start_job_streams_done_event(self) -> None:
        self.make_doc(id="p-1")

        class SyncThread:
            def __init__(self, target, args=(), daemon=False, name=None) -> None:
                self.target = target
                self.args = args

            def start(self) -> None:
                self.target(*self.args)

        def fake_run(job, targets, skipped, hours, use_institutional_proxy=False) -> None:
            job.total = len(targets) + len(skipped)
            job.done = job.total
            job.succeeded = len(targets)
            job.status = "completed"
            job.report = "# 报告\n完成"
            job.publish({"type": "done", "report": job.report,
                         "summary": {"total": job.total, "done": job.done,
                                     "succeeded": job.succeeded, "failed": 0, "skipped": 0}})

        with patch.object(fb.threading, "Thread", SyncThread), patch.object(fb, "run_job", fake_run):
            started = fb.start_job([], cooldown_hours=6)
        self.assertEqual(started["total"], 1)
        chunks = list(fb.event_stream(started["job_id"]))
        self.assertTrue(any('"type": "done"' in chunk for chunk in chunks))
        self.assertEqual(fb.get_job(started["job_id"]).snapshot()["status"], "completed")


class FulltextBackfillApiTest(unittest.TestCase):
    def setUp(self) -> None:
        temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(store, "DATA_DIR", temp))
        self.enterContext(patch.object(store, "DB_PATH", temp / "k04.db"))
        self.enterContext(patch.object(papers, "PDF_DIR", temp / "pdfs"))
        self.enterContext(patch.object(papers, "TEXTILE_PDF_DIR", temp / "textile_pdfs"))
        self.enterContext(patch.object(fb, "TEXTILE_PDF_DIR", temp / "textile_pdfs"))
        self.enterContext(patch.dict(fb._JOBS, clear=True))
        store.init()
        from backend.app import app
        self.client = self.enterContext(TestClient(app))

    def test_candidates_start_events_and_report(self) -> None:
        store.save_paper(Document(id="api-1", title="导电纱线水洗耐久性研究",
                                  authors=["张三"], year=2024, parse_status="仅题录"))
        candidates = self.client.get("/api/fulltext/backfill/candidates")
        self.assertEqual(candidates.status_code, 200)
        self.assertEqual(candidates.json()[0]["candidate"], True)

        class SyncThread:
            def __init__(self, target, args=(), daemon=False, name=None) -> None:
                self.target, self.args = target, args

            def start(self) -> None:
                self.target(*self.args)

        def fake_run(job, targets, skipped, hours, use_institutional_proxy=False) -> None:
            job.total = len(targets) + len(skipped)
            job.done = job.total
            job.succeeded = len(targets)
            job.status = "completed"
            job.report = "# 测试报告\n成功 1 篇"
            job.publish({"type": "done", "report": job.report,
                         "summary": {"total": job.total, "done": job.done,
                                     "succeeded": job.succeeded, "failed": 0, "skipped": 0}})

        with patch.object(fb.threading, "Thread", SyncThread), patch.object(fb, "run_job", fake_run):
            started = self.client.post("/api/fulltext/backfill/start",
                                       json={"ids": [], "cooldown_hours": 1})
        self.assertEqual(started.status_code, 200)
        job_id = started.json()["job_id"]

        events = self.client.get(f"/api/fulltext/backfill/{job_id}/events")
        self.assertEqual(events.status_code, 200)
        self.assertIn('"type": "done"', events.text)

        status = self.client.get(f"/api/fulltext/backfill/{job_id}")
        self.assertEqual(status.json()["status"], "completed")
        report = self.client.get(f"/api/fulltext/backfill/{job_id}/report")
        self.assertIn("# 测试报告", report.text)
        self.assertEqual(self.client.get("/api/fulltext/backfill/missing").status_code, 404)


if __name__ == "__main__":
    unittest.main()
