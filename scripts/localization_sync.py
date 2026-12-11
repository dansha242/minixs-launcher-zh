from __future__ import annotations

import json
import re
from pathlib import Path


_BASE_VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")


def localized_version(base: str, revision: int) -> str:
    normalized = base.strip().removeprefix("v")
    if not _BASE_VERSION_RE.fullmatch(normalized):
        raise ValueError(f"invalid upstream base version: {base!r}")
    if revision < 1:
        raise ValueError("Chinese localization revision must be >= 1")
    return f"{normalized}-zh.{revision}"


def next_zh_revision(
    existing_tags: list[str], base: str, force: bool
) -> int | None:
    normalized = base.strip().removeprefix("v")
    if not _BASE_VERSION_RE.fullmatch(normalized):
        raise ValueError(f"invalid upstream base version: {base!r}")
    pattern = re.compile(rf"^v?{re.escape(normalized)}-zh\.(\d+)$")
    revisions = [
        int(match.group(1))
        for tag in existing_tags
        if (match := pattern.fullmatch(tag.strip()))
    ]
    if not revisions:
        return 1
    return max(revisions) + 1 if force else None


def rewrite_project_versions(root: Path, version: str) -> None:
    if not re.fullmatch(r"\d+\.\d+\.\d+-zh\.\d+", version):
        raise ValueError(f"invalid Chinese release version: {version!r}")

    for relative in ("package.json", "src-tauri/tauri.conf.json"):
        path = root / relative
        data = json.loads(path.read_text(encoding="utf-8"))
        if "version" not in data:
            raise ValueError(f"{relative} has no version field")
        data["version"] = version
        path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )

    cargo_path = root / "src-tauri" / "Cargo.toml"
    cargo = cargo_path.read_text(encoding="utf-8")
    version_line = re.compile(r'(?m)^version\s*=\s*"[^"]+"$')
    matches = list(version_line.finditer(cargo))
    if len(matches) != 1:
        raise ValueError("src-tauri/Cargo.toml must contain exactly one package version line")
    cargo = version_line.sub(f'version = "{version}"', cargo, count=1)
    cargo_path.write_text(cargo, encoding="utf-8", newline="\n")
