from __future__ import annotations

import re
import unittest
from pathlib import Path


class WorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.root = Path(__file__).resolve().parent.parent
        cls.workflow = (cls.root / ".github" / "workflows" / "zh-sync.yml").read_text(
            encoding="utf-8"
        )

    def test_translation_uses_module_entrypoint(self):
        self.assertIn("python -m scripts.translate_missing", self.workflow)
        self.assertNotIn("python scripts/translate_missing.py", self.workflow)

    def test_release_job_runs_rust_tests(self):
        self.assertIn(
            "cargo test --manifest-path src-tauri/Cargo.toml --lib",
            self.workflow,
        )

    def test_release_creation_does_not_push_a_dangling_tag(self):
        self.assertNotIn("git tag $env:RELEASE_TAG", self.workflow)
        self.assertNotIn("git push origin $env:RELEASE_TAG", self.workflow)

    def test_actions_and_rust_toolchain_are_pinned(self):
        uses = re.findall(r"uses:\s*([^\s#]+)", self.workflow)
        self.assertTrue(uses)
        for action in uses:
            self.assertRegex(action, r"@[0-9a-f]{40}$", action)
        toolchain = self.root / "rust-toolchain.toml"
        self.assertTrue(toolchain.is_file())
        self.assertIn('channel = "1.100.1"', toolchain.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
