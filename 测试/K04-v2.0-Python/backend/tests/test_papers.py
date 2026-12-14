"""文献库离线测试：上传解析、去重、CRUD、批量删除、PDF 路径校验、AI 分析与在线导入。

全部使用临时数据库与临时 PDF 目录，不读写 backend/data/k04.db，
也不访问真实 OpenAlex / DeepSeek（网络层用 mock）。
"""
from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from typing import Any, Dict
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import ai, app as app_module, literature, papers, store


def _escape_pdf(text: str) -> str:
    return text.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")


def build_pdf_bytes(lines: list[str], info: Dict[str, str] | None = None) -> bytes:
    """构造一个最小但合法的 PDF（Helvetica 文本），避免测试依赖 PyMuPDF/reportlab。"""
    content = "BT /F1 10 Tf 50 750 Td 14 TL\n"
    for line in lines:
        content += f"({_escape_pdf(line)}) Tj T*\n"
    content += "ET"
    info = info or {}
    info_dict = "<< " + " ".join(
        f"/{key} ({_escape_pdf(value)})" for key, value in info.items()
    ) + " >>" if info else ""
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        "/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        f"<< /Length {len(content.encode('latin-1'))} >>\nstream\n{content}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        info_dict,
    ]
    payload = b"%PDF-1.4\n"
    offsets = []
    for index, body in enumerate(objects, start=1):
        offsets.append(len(payload))
        payload += f"{index} 0 obj\n{body}\nendobj\n".encode("latin-1")
    xref_start = len(payload)
    payload += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("latin-1")
    for offset in offsets:
        payload += f"{offset:010d} 00000 n \n".encode("latin-1")
    payload += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R /Info 6 0 R >>\n"
        f"startxref\n{xref_start}\n%%EOF\n"
    ).encode("latin-1")
    return payload


def make_pdf(path: Path, title: str = "Water-wash durability of conductive textile yarns",
             doi: str = "10.1234/test.2024.001") -> bytes:
    lines = [
        title,
        "",
        "Abstract",
        "Conductive textile yarns lose electrical performance after repeated laundering. "
        "This study measures resistance drift of silver-coated yarns after twenty wash cycles "
        "and reports the relationship between twist density and durability. Results indicate "
        "a clear increase of resistance with wash cycle count.",
        "",
        "Keywords: conductive yarn; washing durability; resistance drift",
        "",
        "1. Introduction",
        f"The DOI of this article is {doi} and it was published in 2024.",
    ]
    data = build_pdf_bytes(lines, {"Title": title, "Author": "Zhang San; Li Si",
                                   "Keywords": "conductive yarn, washing durability"})
    path.write_bytes(data)
    return data


class PaperTestBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-papers-"))
        cls.original = {
            "DATA_DIR": store.DATA_DIR,
            "DB_PATH": store.DB_PATH,
            "PDF_DIR": papers.PDF_DIR,
        }
        store.DATA_DIR = cls.tmp
        store.DB_PATH = cls.tmp / "test.db"
        papers.PDF_DIR = cls.tmp / "pdfs"
        store.init()

    @classmethod
    def tearDownClass(cls) -> None:
        store.DATA_DIR = cls.original["DATA_DIR"]
        store.DB_PATH = cls.original["DB_PATH"]
        papers.PDF_DIR = cls.original["PDF_DIR"]
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self) -> None:
        with store.connect() as connection:
            connection.execute("DELETE FROM documents")
            connection.execute("DELETE FROM topics")
            connection.execute("DELETE FROM gaps")
        papers.ensure_dir()
        self.client = TestClient(app_module.app)


class UploadTest(PaperTestBase):
    def test_upload_creates_paper_with_pdf_and_metadata(self) -> None:
        data = make_pdf(self.tmp / "a.pdf")
        outcome = papers.upload_pdf("a.pdf", data, "application/pdf")
        self.assertEqual(outcome["status"], "created")
        document = store.get_document(outcome["document"]["id"])
        self.assertIsNotNone(document)
        self.assertEqual(document.seq, 1)
        self.assertEqual(document.label, "P001")
        self.assertTrue(document.pdf_path.startswith("pdfs/"))
        self.assertTrue((store.DATA_DIR / document.pdf_path).is_file())
        self.assertEqual(document.pdf_size, len(data))
        self.assertIn("Water-wash", document.title)
        self.assertIn("10.1234/test.2024.001", document.doi)
        self.assertIn("conductive yarn", " ".join(document.keywords).lower())
        self.assertIn("Zhang San", document.authors)

    def test_same_pdf_is_reported_as_duplicate(self) -> None:
        data = make_pdf(self.tmp / "b.pdf")
        first = papers.upload_pdf("b.pdf", data, "application/pdf")
        second = papers.upload_pdf("b.pdf", data, "application/pdf")
        self.assertEqual(second["status"], "duplicate")
        self.assertEqual(second["duplicate_of"]["id"], first["document"]["id"])
        self.assertEqual(len(store.list_documents()), 1)

    def test_duplicate_can_be_kept_when_user_confirms(self) -> None:
        data = make_pdf(self.tmp / "c.pdf")
        papers.upload_pdf("c.pdf", data, "application/pdf")
        kept = papers.upload_pdf("c.pdf", data, "application/pdf", keep_duplicate=True)
        self.assertEqual(kept["status"], "created")
        self.assertEqual(len(store.list_documents()), 2)
        self.assertEqual(kept["document"]["seq"], 2)

    def test_invalid_file_is_rejected(self) -> None:
        with self.assertRaises(papers.PaperError):
            papers.upload_pdf("not-pdf.pdf", b"hello", "text/plain")
        with self.assertRaises(papers.PaperError):
            papers.upload_pdf("photo.png", b"%PDF-1.4", "image/png")

    def test_traversal_filename_is_neutralised(self) -> None:
        data = make_pdf(self.tmp / "d.pdf")
        outcome = papers.upload_pdf("../../evil/name.pdf", data, "application/pdf")
        self.assertEqual(outcome["document"]["pdf_name"], "name.pdf")

    def test_upload_endpoint_reports_each_file(self) -> None:
        data = make_pdf(self.tmp / "e.pdf")
        response = self.client.post(
            "/api/papers/upload",
            files=[("files", ("e.pdf", data, "application/pdf")),
                   ("files", ("bad.pdf", b"not a pdf", "application/pdf"))],
        )
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["created"], 1)
        self.assertEqual(len(payload["errors"]), 1)


class MetadataTest(PaperTestBase):
    def setUp(self) -> None:
        super().setUp()
        data = make_pdf(self.tmp / "m.pdf", title="Moisture responsive fibers", doi="10.9999/m.2023.7")
        self.doc_id = papers.upload_pdf("m.pdf", data, "application/pdf")["document"]["id"]

    def test_update_metadata_and_missing_fields(self) -> None:
        outcome = papers.update_metadata(self.doc_id, {
            "title": "Moisture responsive fibers for thermal regulation",
            "journal": "Textile Research Journal",
            "keywords": ["moisture", "thermal"],
            "year": "2023",
        })
        document = outcome["document"]
        self.assertEqual(document["year"], 2023)
        self.assertEqual(document["journal"], "Textile Research Journal")
        self.assertNotIn("期刊", document["missing_fields"])
        self.assertNotIn("关键词", document["missing_fields"])

    def test_invalid_year_is_rejected(self) -> None:
        with self.assertRaises(papers.PaperError):
            papers.update_metadata(self.doc_id, {"year": "两千二四"})

    def test_doi_conflict_is_warned(self) -> None:
        other = papers.upload_pdf("n.pdf", make_pdf(self.tmp / "n.pdf", title="Another paper",
                                                    doi="10.9999/n.2024.9"), "application/pdf")
        outcome = papers.update_metadata(other["document"]["id"], {"doi": "10.9999/m.2023.7"})
        self.assertTrue(outcome["warnings"])


class ListAndFilterTest(PaperTestBase):
    def setUp(self) -> None:
        super().setUp()
        self.first = papers.upload_pdf("f.pdf", make_pdf(self.tmp / "f.pdf", title="Alpha fiber study",
                                                         doi="10.1/a"), "application/pdf")
        self.second = papers.upload_pdf("g.pdf", make_pdf(self.tmp / "g.pdf", title="Beta coating study",
                                                          doi="10.1/b"), "application/pdf")
        papers.update_metadata(self.second["document"]["id"], {"ai_status": None})

    def counts(self) -> Dict[str, int]:
        return self.client.get("/api/papers?category=all").json()["counts"]

    def test_counts_and_categories(self) -> None:
        counts = self.counts()
        self.assertEqual(counts["all"], 2)
        self.assertEqual(counts["imported"], 2)
        self.assertEqual(counts["parsed"], 2)
        self.assertEqual(counts["pending_ai"], 2)

    def test_search_and_pagination(self) -> None:
        payload = self.client.get("/api/papers?q=alpha").json()
        self.assertEqual(payload["total"], 1)
        self.assertIn("Alpha", payload["items"][0]["title"])
        page = self.client.get("/api/papers?page=1&page_size=1").json()
        self.assertEqual(len(page["items"]), 1)
        self.assertEqual(page["total"], 2)

    def test_invalid_category_is_rejected(self) -> None:
        self.assertEqual(self.client.get("/api/papers?category=nope").status_code, 400)


class PdfAccessTest(PaperTestBase):
    def setUp(self) -> None:
        super().setUp()
        data = make_pdf(self.tmp / "p.pdf")
        self.document = papers.upload_pdf("p.pdf", data, "application/pdf")["document"]

    def test_pdf_is_downloadable(self) -> None:
        response = self.client.get(f"/api/papers/{self.document['id']}/pdf")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["content-type"], "application/pdf")
        self.assertTrue(response.content.startswith(b"%PDF"))

    def test_path_outside_pdf_dir_is_rejected(self) -> None:
        store.update_paper(self.document["id"], {"pdf_path": "../../backend/app.py"})
        document = store.get_document(self.document["id"])
        with self.assertRaises(papers.PaperError):
            papers.pdf_abs_path(document)
        self.assertEqual(self.client.get(f"/api/papers/{self.document['id']}/pdf").status_code, 400)

    def test_delete_attachment_updates_status(self) -> None:
        response = self.client.delete(f"/api/papers/{self.document['id']}/pdf")
        self.assertEqual(response.status_code, 200)
        document = store.get_document(self.document["id"])
        self.assertEqual(document.pdf_path, "")
        self.assertEqual(document.parse_status, "未上传")


class DeleteTest(PaperTestBase):
    def setUp(self) -> None:
        super().setUp()
        first = papers.upload_pdf("x.pdf", make_pdf(self.tmp / "x.pdf", title="Delete me", doi="10.2/x"),
                                  "application/pdf")
        second = papers.upload_pdf("y.pdf", make_pdf(self.tmp / "y.pdf", title="Keep me", doi="10.2/y"),
                                   "application/pdf")
        self.first_id = first["document"]["id"]
        self.second_id = second["document"]["id"]
        self.first_file = store.DATA_DIR / first["document"]["pdf_path"]

    def test_single_delete_moves_to_trash_and_keeps_file(self) -> None:
        response = self.client.delete(f"/api/papers/{self.first_id}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["deleted"], 1)
        # 软删除：库里查不到，但回收站能查到，附件仍在
        self.assertIsNone(store.get_document(self.first_id))
        self.assertIsNotNone(store.find_deleted(self.first_id))
        self.assertTrue(self.first_file.exists())
        self.assertIsNotNone(store.get_document(self.second_id))

    def test_restore_from_trash_keeps_pdf_readable(self) -> None:
        self.client.delete(f"/api/papers/{self.first_id}")
        # 回收站期间附件仍可预览
        self.assertEqual(self.client.get(f"/api/papers/{self.first_id}/pdf").status_code, 200)
        response = self.client.post("/api/library/trash/restore", json={"ids": [self.first_id]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["restored"], 1)
        self.assertIsNotNone(store.get_document(self.first_id))
        self.assertEqual(self.client.get(f"/api/papers/{self.first_id}/pdf").status_code, 200)

    def test_batch_delete_keeps_refs_until_purge(self) -> None:
        from backend.schemas import GapCandidate, Topic

        store.save_topics([Topic(id="t1", label="主题", count=2, keywords=[],
                                 representative_docs=[self.first_id], outlier_docs=[self.second_id], trend=[])])
        store.save_gaps([GapCandidate(id="g1", question="水洗是否失效", type="limitation",
                                      source_doc_id=self.first_id, source_title="Delete me")])
        response = self.client.post("/api/papers/batch-delete", json={"ids": [self.first_id, self.second_id]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["deleted"], 2)
        self.assertEqual(len(store.list_documents()), 0)
        self.assertEqual(len(store.list_deleted()), 2)
        # 回收站期间保留主题引用与线索备注，恢复后仍然一致
        self.assertEqual(store.list_topics()[0].representative_docs, [self.first_id])
        self.assertNotIn("来源文献已删除", store.list_gaps()[0].verification_note)

        # 清空回收站后才真正删文件并清理引用
        emptied = self.client.post("/api/library/trash/empty", json={"all": True})
        self.assertEqual(emptied.status_code, 200)
        self.assertEqual(emptied.json()["purged"], 2)
        self.assertEqual(emptied.json()["files_removed"], 2)
        self.assertEqual(store.list_topics()[0].representative_docs, [])
        self.assertIn("回收站", store.list_gaps()[0].verification_note)
        self.assertEqual(store.list_deleted(), [])

    def test_batch_delete_requires_ids(self) -> None:
        self.assertEqual(self.client.post("/api/papers/batch-delete", json={"ids": []}).status_code, 400)
        self.assertEqual(self.client.delete("/api/papers/not-exist").status_code, 404)


class AnalyzeTest(PaperTestBase):
    @patch.dict(os.environ, {"DEEPSEEK_API_KEY": "offline-test-placeholder"})
    def test_analyze_stores_ai_result(self) -> None:
        data = make_pdf(self.tmp / "z.pdf")
        doc_id = papers.upload_pdf("z.pdf", data, "application/pdf")["document"]["id"]
        fake = {
            "doc_id": doc_id,
            "fields": {"question": "水洗耐久性", "methods": "标准洗涤测试",
                       "findings": "电阻上升", "limitations": "样本量小",
                       "quotable": "resistance increases"},
            "model": "mock-model", "prompt_tokens": 10, "completion_tokens": 5,
            "generated_at": "2026-12-10T12:00:00+08:00",
        }
        with patch.object(papers.ai, "interpret", return_value=fake):
            response = self.client.post(f"/api/papers/{doc_id}/analyze")
        self.assertEqual(response.status_code, 200)
        document = store.get_document(doc_id)
        self.assertEqual(document.ai_status, "已完成")
        self.assertEqual(document.ai_result["fields"]["findings"], "电阻上升")
        self.assertEqual(document.results, "电阻上升")

    @patch.dict(os.environ, {"DEEPSEEK_API_KEY": "offline-test-placeholder"})
    def test_analyze_without_abstract_is_rejected(self) -> None:
        from backend.schemas import Document

        store.save_paper(Document(id="no-abs", title="No abstract", abstract=""))
        response = self.client.post("/api/papers/no-abs/analyze")
        self.assertEqual(response.status_code, 400)

    def test_ai_error_is_mapped(self) -> None:
        data = make_pdf(self.tmp / "ai.pdf")
        doc_id = papers.upload_pdf("ai.pdf", data, "application/pdf")["document"]["id"]
        with patch.object(papers.ai, "interpret", side_effect=ai.AIConfigError("未配置 DEEPSEEK_API_KEY")):
            response = self.client.post(f"/api/papers/{doc_id}/analyze")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(store.get_document(doc_id).ai_status, "未分析")


class OnlineImportTest(PaperTestBase):
    def test_import_metadata_only_when_pdf_unavailable(self) -> None:
        record = {
            "title": "Online record", "doi": "10.5/online", "authors": ["Wang Wu"],
            "year": 2024, "journal": "J", "abstract": "Abstract text", "keywords": ["textile"],
            "pdf_url": "https://example.org/x.pdf", "provider": "OpenAlex",
        }
        with patch.object(literature, "fetch_doi", return_value=record), \
             patch.object(literature, "download_open_pdf", side_effect=literature.LiteratureError("404")):
            outcome = papers.import_search_result({"doi": "10.5/online", "title": "tampered"}, True)
        self.assertEqual(outcome["status"], "created")
        document = store.get_document(outcome["document"]["id"])
        self.assertEqual(document.title, "Online record")
        self.assertEqual(document.pdf_path, "")
        self.assertTrue(any("仅导入题录" in item for item in outcome["warnings"]))
        self.assertEqual(document.parse_status, "仅题录")

    def test_import_with_pdf_download(self) -> None:
        record = {"title": "Open access paper", "doi": "10.6/oa", "authors": ["A"],
                  "year": 2025, "journal": "J", "abstract": "", "keywords": [],
                  "pdf_url": "https://example.org/oa.pdf", "provider": "OpenAlex"}
        pdf_bytes = make_pdf(self.tmp / "oa.pdf", title="Open access paper", doi="10.6/oa")
        with patch.object(literature, "fetch_doi", return_value=record), \
             patch.object(literature, "download_open_pdf", return_value=pdf_bytes):
            outcome = papers.import_search_result({"doi": "10.6/oa"}, True)
        document = store.get_document(outcome["document"]["id"])
        self.assertTrue(document.pdf_path)
        self.assertIn(document.parse_status, ("成功", "部分成功"))
        self.assertTrue(document.abstract)

    def test_import_endpoint_requires_selection(self) -> None:
        self.assertEqual(self.client.post("/api/papers/import", json={"papers": []}).status_code, 400)

    def test_search_endpoint_maps_literature_errors(self) -> None:
        with patch.object(literature, "search", side_effect=literature.LiteratureTimeout("超时")):
            response = self.client.post("/api/papers/search", json={"query_type": "title", "query": "x"})
        self.assertEqual(response.status_code, 504)
        with patch.object(literature, "search", side_effect=literature.LiteratureRateLimited("限流")):
            self.assertEqual(self.client.post("/api/papers/search",
                                              json={"query": "x"}).status_code, 429)


class AttachmentTest(PaperTestBase):
    """仅题录补附件、无文字 PDF、哈希去重与分析依据。"""

    def _metadata_only(self, doi: str = "10.7/attach") -> str:
        record = {"title": "Metadata only record", "doi": doi, "authors": ["Li Si"],
                  "year": 2025, "journal": "Textile Journal", "abstract": "",
                  "keywords": [], "pdf_url": "", "landing_url": f"https://doi.org/{doi}",
                  "provider": "OpenAlex"}
        with patch.object(literature, "fetch_doi", return_value=record):
            outcome = papers.import_search_result({"doi": doi}, True)
        self.assertEqual(outcome["status"], "created")
        return outcome["document"]["id"]

    def test_metadata_only_record_keeps_source_url(self) -> None:
        doc_id = self._metadata_only()
        document = store.get_document(doc_id)
        self.assertEqual(document.parse_status, "仅题录")
        self.assertEqual(document.source_url, "https://doi.org/10.7/attach")
        self.assertIn("在线检索", document.source)

    def test_uploading_pdf_for_existing_doi_attaches_instead_of_duplicating(self) -> None:
        doc_id = self._metadata_only("10.8/attach")
        data = make_pdf(self.tmp / "attach.pdf", title="Metadata only record", doi="10.8/attach")
        outcome = papers.upload_pdf("attach.pdf", data, "application/pdf")
        self.assertEqual(outcome["status"], "attached")
        self.assertEqual(len(store.list_documents()), 1)
        document = store.get_document(doc_id)
        self.assertTrue(document.pdf_path)
        self.assertIn(document.parse_status, ("成功", "部分成功"))
        self.assertTrue(document.abstract)

    def test_same_file_without_doi_is_detected_by_hash(self) -> None:
        data = build_pdf_bytes(["Wash durability of silver coated yarns"], {"Title": ""})
        first = papers.upload_pdf("first.pdf", data, "application/pdf")
        self.assertEqual(first["status"], "created")
        second = papers.upload_pdf("second.pdf", data, "application/pdf")
        self.assertEqual(second["status"], "duplicate")
        self.assertIn("同一文件", second["duplicate_of"]["reason"])
        self.assertEqual(len(store.list_documents()), 1)

    def test_attach_endpoint_adds_pdf_to_metadata_record(self) -> None:
        doc_id = self._metadata_only("10.9/attach")
        data = make_pdf(self.tmp / "manual.pdf", title="Metadata only record", doi="10.9/attach")
        response = self.client.post(f"/api/papers/{doc_id}/attach-pdf",
                                    files={"file": ("manual.pdf", data, "application/pdf")})
        self.assertEqual(response.status_code, 200)
        payload = response.json()["document"]
        self.assertTrue(payload["pdf_path"])
        self.assertIn(payload["parse_status"], ("成功", "部分成功"))

    @patch.dict(os.environ, {"DEEPSEEK_API_KEY": "offline-test-placeholder"})
    def test_scanned_pdf_keeps_record_and_marks_no_text(self) -> None:
        data = build_pdf_bytes([], {"Title": ""})
        outcome = papers.upload_pdf("scanned-paper.pdf", data, "application/pdf")
        self.assertEqual(outcome["status"], "created")
        document = store.get_document(outcome["document"]["id"])
        self.assertEqual(document.title, "scanned-paper")
        self.assertEqual(document.parse_status, "未提取到文本")
        self.assertIn("标题", document.missing_fields)
        response = self.client.post(f"/api/papers/{document.id}/analyze")
        self.assertEqual(response.status_code, 400)
        self.assertIn("未提取到文本", response.json()["detail"])

    @patch.dict(os.environ, {"DEEPSEEK_API_KEY": "offline-test-placeholder"})
    def test_analyze_records_analysis_basis(self) -> None:
        data = make_pdf(self.tmp / "basis.pdf")
        doc_id = papers.upload_pdf("basis.pdf", data, "application/pdf")["document"]["id"]
        fake = {"doc_id": doc_id, "fields": {"methods": "", "findings": ""}, "generated_at": ""}
        with patch.object(papers.ai, "interpret", return_value=fake):
            response = self.client.post(f"/api/papers/{doc_id}/analyze")
        self.assertEqual(response.status_code, 200)
        self.assertIn("摘要", store.get_document(doc_id).analysis_basis)


if __name__ == "__main__":
    unittest.main()
