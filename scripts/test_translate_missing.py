from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.translate_missing import (
    _protect_tokens,
    _restore_tokens,
    _should_keep_source,
    build_translation_prompt,
    merge_translation_memory,
    parse_google_translation_response,
    parse_translation_response,
)


class TranslationQueueTests(unittest.TestCase):
    def test_prompt_contains_protected_glossary(self):
        prompt = build_translation_prompt(["Open GPU settings"], ["MiniXS", "GPU"])
        self.assertIn("MiniXS", prompt)
        self.assertIn("GPU", prompt)
        self.assertIn("Open GPU settings", prompt)

    def test_response_requires_every_key(self):
        with self.assertRaises(ValueError):
            parse_translation_response('{"Open settings":"打开设置"}', ["Open settings", "Close"])

    def test_response_accepts_json_fence_and_validates_tokens(self):
        response = """```json
{"Run MiniXS.exe using {path}":"使用 {path} 运行 MiniXS.exe"}
```"""
        parsed = parse_translation_response(
            response,
            ["Run MiniXS.exe using {path}"],
        )
        self.assertEqual(parsed["Run MiniXS.exe using {path}"], "使用 {path} 运行 MiniXS.exe")

    def test_response_rejects_lost_protected_tokens(self):
        with self.assertRaises(ValueError):
            parse_translation_response(
                '{"Run MiniXS.exe using {path}":"运行程序"}',
                ["Run MiniXS.exe using {path}"],
            )

    def test_merge_translation_memory_preserves_existing_entries(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "zh_final.json"
            path.write_text(
                json.dumps({"Existing": "已有", "Second": "第二"}),
                encoding="utf-8",
            )
            merge_translation_memory(path, {"New": "新增"})
            merged = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(merged, {"Existing": "已有", "Second": "第二", "New": "新增"})
            self.assertEqual(list(merged), ["Existing", "Second", "New"])

    def test_module_entrypoint_is_runnable_from_repo_root(self):
        project_root = Path(__file__).resolve().parent.parent
        result = subprocess.run(
            [sys.executable, "-m", "scripts.translate_missing", "--help"],
            cwd=project_root,
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_google_translation_response_joins_segments(self):
        response = '[ [["启动前", "Preload ", null], ["预加载着色器", "Shaders", null]], null, "en" ]'
        self.assertEqual(parse_google_translation_response(response), "启动前预加载着色器")

    def test_google_token_masking_round_trips(self):
        source = "Run MiniXS.exe with {path} and LARP_GPU_MODE on GPU"
        protected, replacements = _protect_tokens(source, ["MiniXS.exe", "GPU"])
        self.assertNotIn("MiniXS.exe", protected)
        self.assertNotIn("{path}", protected)
        self.assertNotIn("LARP_GPU_MODE", protected)
        self.assertEqual(_restore_tokens(protected, replacements), source)

    def test_google_keeps_code_fragments_unchanged(self):
        self.assertTrue(_should_keep_source("Option::is_none"))
        self.assertTrue(_should_keep_source("--set ${prefix}FULLSCREEN=1"))
        self.assertTrue(_should_keep_source("v2.2.0"))
        self.assertFalse(_should_keep_source("Window Borderless Fullscreen"))
        self.assertFalse(_should_keep_source("Stored in ${launcherDataDir}"))


if __name__ == "__main__":
    unittest.main()
