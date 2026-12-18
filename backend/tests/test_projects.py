"""项目接口离线测试：创建、列表排序、置顶、设置改名与简介、删除。

使用临时数据库，不读写 backend/data/k04.db，也不访问网络。
"""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend import app as app_module, store


class ProjectTestBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-projects-"))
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
            connection.execute("DELETE FROM projects")
        self.client = TestClient(app_module.app)


class ProjectCrudTest(ProjectTestBase):
    def test_create_project_defaults(self) -> None:
        response = self.client.post("/api/projects", json={"name": "哥本哈根之旅"})
        self.assertEqual(response.status_code, 200)
        project = response.json()
        self.assertTrue(project["id"].startswith("p_"))
        self.assertEqual(project["name"], "哥本哈根之旅")
        self.assertEqual(project["memory_mode"], "default")
        self.assertEqual(project["pinned"], 0)
        self.assertEqual(project["description"], "")

    def test_create_project_with_description(self) -> None:
        response = self.client.post("/api/projects", json={
            "name": "综述", "memory_mode": "project_only", "description": "收集电致发光纤维文献",
        })
        self.assertEqual(response.status_code, 200)
        project = response.json()
        self.assertEqual(project["memory_mode"], "project_only")
        self.assertEqual(project["description"], "收集电致发光纤维文献")

    def test_create_project_rejects_empty_name(self) -> None:
        response = self.client.post("/api/projects", json={"name": "   "})
        self.assertEqual(response.status_code, 400)
        self.assertIn("项目名称不能为空", response.json()["detail"])

    def test_list_projects_puts_pinned_first(self) -> None:
        self.client.post("/api/projects", json={"name": "甲"})
        second = self.client.post("/api/projects", json={"name": "乙"}).json()
        self.client.patch(f"/api/projects/{second['id']}", json={"pinned": True})
        items = self.client.get("/api/projects").json()["items"]
        self.assertEqual([item["name"] for item in items], ["乙", "甲"])

    def test_delete_project(self) -> None:
        project = self.client.post("/api/projects", json={"name": "临时"}).json()
        response = self.client.delete(f"/api/projects/{project['id']}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["deleted"], 1)
        self.assertEqual(self.client.get("/api/projects").json()["items"], [])

    def test_delete_missing_project_returns_404(self) -> None:
        response = self.client.delete("/api/projects/p_notexist")
        self.assertEqual(response.status_code, 404)


class ProjectUpdateTest(ProjectTestBase):
    def setUp(self) -> None:
        super().setUp()
        self.project = self.client.post("/api/projects", json={
            "name": "原始名称", "description": "原始简介",
        }).json()

    def test_rename_project(self) -> None:
        response = self.client.patch(
            f"/api/projects/{self.project['id']}", json={"name": "  新名称  "})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["name"], "新名称")

    def test_update_description(self) -> None:
        response = self.client.patch(
            f"/api/projects/{self.project['id']}", json={"description": "新的简介"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["description"], "新的简介")

    def test_toggle_pinned(self) -> None:
        pinned = self.client.patch(
            f"/api/projects/{self.project['id']}", json={"pinned": True}).json()
        self.assertEqual(pinned["pinned"], 1)
        cleared = self.client.patch(
            f"/api/projects/{self.project['id']}", json={"pinned": False}).json()
        self.assertEqual(cleared["pinned"], 0)

    def test_untouched_fields_keep_previous_value(self) -> None:
        response = self.client.patch(
            f"/api/projects/{self.project['id']}", json={"name": "只改名字"})
        self.assertEqual(response.status_code, 200)
        project = response.json()
        self.assertEqual(project["name"], "只改名字")
        self.assertEqual(project["description"], "原始简介")
        self.assertEqual(project["memory_mode"], "default")

    def test_empty_name_is_rejected(self) -> None:
        response = self.client.patch(f"/api/projects/{self.project['id']}", json={"name": " "})
        self.assertEqual(response.status_code, 400)
        self.assertIn("项目名称不能为空", response.json()["detail"])

    def test_update_missing_project_returns_404(self) -> None:
        response = self.client.patch("/api/projects/p_notexist", json={"name": "x"})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["detail"], "项目不存在")

    def test_project_id_is_not_changed_by_update(self) -> None:
        response = self.client.patch(
            f"/api/projects/{self.project['id']}", json={"name": "改名"})
        self.assertEqual(response.json()["id"], self.project["id"])


if __name__ == "__main__":
    unittest.main()


class ProjectIconColorTest(ProjectTestBase):
    def test_create_with_icon_and_color(self) -> None:
        response = self.client.post("/api/projects", json={
            "name": "图谱项目", "icon": "flask", "color": "#6366f1",
        })
        self.assertEqual(response.status_code, 200)
        project = response.json()
        self.assertEqual(project["icon"], "flask")
        self.assertEqual(project["color"], "#6366f1")

    def test_defaults_are_folder_and_no_color(self) -> None:
        project = self.client.post("/api/projects", json={"name": "默认图标"}).json()
        self.assertEqual(project["icon"], "folder")
        self.assertEqual(project["color"], "")

    def test_invalid_icon_color_fall_back(self) -> None:
        project = self.client.post("/api/projects", json={
            "name": "非法值", "icon": "does-not-exist", "color": "not-a-color",
        }).json()
        self.assertEqual(project["icon"], "folder")
        self.assertEqual(project["color"], "")

    def test_icon_color_persist_after_update_and_list(self) -> None:
        project = self.client.post("/api/projects", json={"name": "持久化"}).json()
        self.client.patch(f"/api/projects/{project['id']}", json={
            "icon": "book", "color": "#10b981",
        })
        listed = self.client.get("/api/projects").json()["items"]
        target = next(item for item in listed if item["id"] == project["id"])
        self.assertEqual(target["icon"], "book")
        self.assertEqual(target["color"], "#10b981")
