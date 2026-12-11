from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from scripts.localization_sync import (
    localized_version,
    next_zh_revision,
    rewrite_project_versions,
)


class VersionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "src-tauri").mkdir()
        (self.root / "package.json").write_text(
            json.dumps({"name": "minivi-launcher", "version": "0.2.17"}, indent=2) + "\n",
            encoding="utf-8",
        )
        (self.root / "src-tauri" / "Cargo.toml").write_text(
            '[package]\nname = "minivi-launcher"\nversion = "0.2.17"\n',
            encoding="utf-8",
        )
        (self.root / "src-tauri" / "tauri.conf.json").write_text(
            json.dumps({"productName": "MiniXS Launcher", "version": "0.2.17"}, indent=2)
            + "\n",
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self.temp.cleanup()

    def assert_version(self, path: Path, expected: str) -> None:
        if path.suffix == ".json":
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["version"], expected)
        else:
            self.assertIn(f'version = "{expected}"', path.read_text(encoding="utf-8"))

    def test_new_base_starts_at_zh_1(self):
        self.assertEqual(next_zh_revision(["v0.2.16-zh.3"], "0.2.17", False), 1)

    def test_existing_skip_and_force_increment(self):
        tags = ["v0.2.17-zh.1", "v0.2.17-zh.2"]
        self.assertIsNone(next_zh_revision(tags, "0.2.17", False))
        self.assertEqual(next_zh_revision(tags, "0.2.17", True), 3)

    def test_localized_version_uses_zh_revision(self):
        self.assertEqual(localized_version("0.2.17", 3), "0.2.17-zh.3")

    def test_rewrites_all_project_versions(self):
        rewrite_project_versions(self.root, "0.2.17-zh.1")
        self.assert_version(self.root / "package.json", "0.2.17-zh.1")
        self.assert_version(self.root / "src-tauri" / "Cargo.toml", "0.2.17-zh.1")
        self.assert_version(self.root / "src-tauri" / "tauri.conf.json", "0.2.17-zh.1")


if __name__ == "__main__":
    unittest.main()
