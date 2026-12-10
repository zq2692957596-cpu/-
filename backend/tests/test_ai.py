"""大模型接入的离线单测：不发起任何网络请求。"""
from __future__ import annotations

import json
import os
import unittest
from unittest.mock import patch

from backend import ai


class ConfigTest(unittest.TestCase):
    def tearDown(self) -> None:
        ai.reload_config()

    def test_status_never_returns_key(self) -> None:
        with patch.dict(os.environ, {"LLM_API_KEY": "sk-should-not-leak", "LLM_MODEL": "qwen-plus"}, clear=False):
            ai.reload_config()
            payload = json.dumps(ai.status(), ensure_ascii=False)
        self.assertIn('"configured": true', payload)
        self.assertNotIn("sk-should-not-leak", payload)

    def test_chat_without_key_raises_config_error(self) -> None:
        with patch.dict(os.environ, {"LLM_API_KEY": ""}, clear=False):
            ai.reload_config()
            with self.assertRaises(ai.AIConfigError):
                ai.chat("hi", "sys")


class ReferenceTest(unittest.TestCase):
    def test_references_are_numbered_and_capped(self) -> None:
        docs = [
            {"id": f"d{index}", "title": f"T{index}", "year": 2000 + index,
             "journal": "J", "doi": "", "abstract": "字" * 900}
            for index in range(25)
        ]
        refs = ai.build_references(docs)
        self.assertEqual(len(refs), 20)
        self.assertEqual(refs[0]["index"], 1)
        self.assertEqual(refs[-1]["index"], 20)
        self.assertEqual(len(refs[0]["abstract"]), 700)

    def test_prompt_keeps_citation_markers_and_verification_wording(self) -> None:
        prompt = ai.build_review_prompt(
            "研究问题",
            [{"label": "主题 A", "count": 3, "keywords": ["传感", "电阻"]}],
            [{"question": "水洗后是否失效？", "source_title": "T1"}],
            [{"index": 1, "title": "T1", "year": 2024, "journal": "J", "doi": "10.1/x", "abstract": "摘要"}],
        )
        self.assertIn("[1]", prompt)
        self.assertIn("候选，待人工核验", prompt)
        self.assertIn("不得出现材料之外的编号", prompt)


class ParseTest(unittest.TestCase):
    def test_fenced_json_is_parsed(self) -> None:
        data = ai._parse_json('```json\n{"methods": "摘要未提及"}\n```')
        self.assertEqual(data["methods"], "摘要未提及")

    def test_plain_text_is_rejected(self) -> None:
        with self.assertRaises(ai.AICallError):
            ai._parse_json("这不是 JSON")


class InterpretTest(unittest.TestCase):
    def test_missing_abstract_is_rejected_before_calling_model(self) -> None:
        with self.assertRaises(ai.AIConfigError):
            ai.interpret({"id": "d1", "title": "无摘要", "abstract": "   "})


if __name__ == "__main__":
    unittest.main()
