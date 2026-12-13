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

    def test_translation_provider_is_configurable_without_retired_models_api(self):
        self.assertIn("ZH_TRANSLATION_PROVIDER", self.workflow)
        self.assertIn("ZH_TRANSLATION_TOKEN", self.workflow)
        self.assertNotIn("models.github.ai", self.workflow)
        self.assertNotIn("models: read", self.workflow)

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
        for expected in (
            "actions/checkout@11d5960a326750d5838078e36cf38b85af677262",
            "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020",
            "actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065",
            "dtolnay/rust-toolchain@e3de266d830a87de7ef0d2a8fd0427848d6e58f1",
            "Swatinem/rust-cache@e9d7b9f1e587218970671bac74e5511ed9506e6a",
        ):
            self.assertIn(expected, uses)
        toolchain = self.root / "rust-toolchain.toml"
        self.assertTrue(toolchain.is_file())
        self.assertIn('channel = "1.100.1"', toolchain.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
