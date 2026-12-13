from __future__ import annotations

import argparse
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from scripts.localization_sync import validate_translation


SCRIPT_DIR = Path(__file__).resolve().parent
PROMPT_PATH = SCRIPT_DIR / "zh_translation_prompt.txt"
DEFAULT_GLOSSARY_PATH = SCRIPT_DIR / "localization_glossary.json"
DEFAULT_GOOGLE_ENDPOINT = "https://translate.googleapis.com/translate_a/single"
DEFAULT_PROVIDER = "google"

_CJK_RE = re.compile(r"[\u3400-\u9fff]")
_GOOGLE_TOKEN_RE = re.compile(
    r"\$\{[^{}]+\}"
    r"|\{[^{}]*\}"
    r"|%[A-Za-z0-9_()]+%"
    r"|\b(?:LARP|VICTORY|MINIVI)_[A-Z0-9_]+\b"
    r"|\b[A-Za-z0-9_.-]+\.(?:exe|dll|asi|json|toml|ini|log|txt|csv|zip|sh|bat|cmd|rs|tsx?|jsx?|css|html)\b"
    r"|(?<![A-Za-z0-9_])(?:[A-Za-z0-9_.-]+)(?:\\[A-Za-z0-9_.%-]+)+"
    r"|(?<![\w-])--[A-Za-z0-9][A-Za-z0-9._-]*"
    r"|\b[A-Za-z_][A-Za-z0-9_]*::[A-Za-z_][A-Za-z0-9_]*\b"
    r"|\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b"
    r"|\bv?\d+(?:\.\d+)+[A-Za-z0-9.+-]*\b",
    re.IGNORECASE,
)
_TECHNICAL_SOURCE_RE = re.compile(
    r"\b(?:pub\s+(?:fn|struct|enum|const)|serde\s*\(|to_owned\s*\(|vec!\s*\[)"
    r"|(?:Option|Result|Vec)\s*<"
    r"|\.padStart\s*\("
    r"|\\n"
)


def _load_glossary(path: Path = DEFAULT_GLOSSARY_PATH) -> list[str]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list) or any(not isinstance(item, str) for item in data):
        raise ValueError("localization glossary must be a JSON string array")
    return data


def build_translation_prompt(strings: list[str], glossary: list[str]) -> str:
    if not strings:
        raise ValueError("translation prompt requires at least one string")
    instructions = PROMPT_PATH.read_text(encoding="utf-8").strip()
    return (
        f"{instructions}\n\n"
        f"Protected glossary:\n{json.dumps(glossary, ensure_ascii=False, indent=2)}\n\n"
        f"UI strings to translate:\n{json.dumps(strings, ensure_ascii=False, indent=2)}"
    )


def parse_translation_response(text: str, expected: list[str]) -> dict[str, str]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start < 0 or end < start:
        raise ValueError("translation response contains no JSON object")
    try:
        parsed = json.loads(cleaned[start : end + 1])
    except json.JSONDecodeError as error:
        raise ValueError(f"invalid translation JSON: {error}") from error
    if not isinstance(parsed, dict):
        raise ValueError("translation response must be a JSON object")
    expected_set = set(expected)
    actual_set = set(parsed)
    if missing := expected_set - actual_set:
        raise ValueError(f"translation response missing keys: {sorted(missing)!r}")
    if extra := actual_set - expected_set:
        raise ValueError(f"translation response has unexpected keys: {sorted(extra)!r}")

    glossary = _load_glossary()
    result: dict[str, str] = {}
    for source in expected:
        target = parsed[source]
        if not isinstance(target, str) or not target.strip():
            raise ValueError(f"translation for {source!r} must be a non-empty string")
        target = target.strip()
        errors = validate_translation(source, target, glossary)
        if errors:
            raise ValueError(f"translation for {source!r} failed validation: {'; '.join(errors)}")
        result[source] = target
    return result


def merge_translation_memory(path: Path, additions: dict[str, str]) -> None:
    current = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if not isinstance(current, dict) or any(
        not isinstance(key, str) or not isinstance(value, str)
        for key, value in current.items()
    ):
        raise ValueError("translation memory must be a JSON string object")
    current.update(additions)
    path.write_text(
        json.dumps(current, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )


def _protect_tokens(source: str, glossary: list[str]) -> tuple[str, dict[str, str]]:
    replacements: dict[str, str] = {}

    def replace(match: re.Match[str]) -> str:
        token = match.group(0)
        sentinel = f"ZXQTOKEN{len(replacements)}QXZ"
        replacements[sentinel] = token
        return sentinel

    tokens = {token for token in glossary if token}
    tokens.update(match.group(0) for match in _GOOGLE_TOKEN_RE.finditer(source))
    if not tokens:
        return source, replacements
    pattern = re.compile(
        "|".join(re.escape(token) for token in sorted(tokens, key=len, reverse=True))
    )
    return pattern.sub(replace, source), replacements


def _restore_tokens(translated: str, replacements: dict[str, str]) -> str:
    restored = translated
    for sentinel, token in replacements.items():
        if sentinel not in restored:
            raise ValueError(f"translation dropped protected token {token!r}")
        restored = restored.replace(sentinel, token)
    return restored


def _should_keep_source(source: str) -> bool:
    text = source.strip()
    if not text or _CJK_RE.search(text):
        return True
    if text in {"Option", "Result", "Vec"} or _GOOGLE_TOKEN_RE.fullmatch(text):
        return True
    if text.startswith(("--", "#[", "Option<", "Result<", "Vec<")):
        return True
    return bool(_TECHNICAL_SOURCE_RE.search(text))


def parse_google_translation_response(text: str) -> str:
    payload = json.loads(text)
    try:
        translated = "".join(
            segment[0]
            for segment in payload[0]
            if isinstance(segment, list) and segment and isinstance(segment[0], str)
        ).strip()
    except (IndexError, TypeError) as error:
        raise RuntimeError(f"unexpected Google Translate response: {payload!r}") from error
    if not translated:
        raise RuntimeError("Google Translate returned no text")
    return translated


def _google_translate_once(
    source: str,
    endpoint: str,
    glossary: list[str],
) -> str:
    if _should_keep_source(source):
        return source

    protected, replacements = _protect_tokens(source, glossary)
    query = urllib.parse.urlencode(
        {
            "client": "gtx",
            "sl": "en",
            "tl": "zh-CN",
            "dt": "t",
            "q": protected,
        }
    )
    separator = "&" if "?" in endpoint else "?"
    request = urllib.request.Request(
        f"{endpoint}{separator}{query}",
        headers={
            "Accept": "application/json",
            "User-Agent": "Mozilla/5.0 MiniXS-Launcher-ZH-Sync/1",
        },
    )
    with urllib.request.urlopen(request, timeout=45) as response:
        translated = parse_google_translation_response(response.read().decode("utf-8"))
    translated = _restore_tokens(translated, replacements)
    errors = validate_translation(source, translated, glossary)
    if errors:
        raise ValueError(
            f"translation for {source!r} failed validation: {'; '.join(errors)}"
        )
    return translated


def request_google_translations(
    strings: list[str],
    glossary: list[str],
    endpoint: str = DEFAULT_GOOGLE_ENDPOINT,
) -> dict[str, str]:
    result: dict[str, str] = {}
    for index, source in enumerate(strings):
        for attempt in range(5):
            try:
                result[source] = _google_translate_once(source, endpoint, glossary)
                break
            except urllib.error.HTTPError as error:
                detail = error.read().decode("utf-8", errors="replace")[:1000]
                if error.code not in {429, 500, 502, 503, 504} or attempt == 4:
                    raise RuntimeError(
                        f"Google Translate HTTP {error.code}: {detail}"
                    ) from error
            except (urllib.error.URLError, TimeoutError) as error:
                if attempt == 4:
                    raise RuntimeError(f"Google Translate request failed: {error}") from error
            time.sleep(1.5 * (attempt + 1))
        if index + 1 < len(strings):
            time.sleep(0.15)
    return result


def request_openai_translations(
    strings: list[str],
    model: str,
    token: str,
    glossary: list[str],
    endpoint: str,
) -> dict[str, str]:
    if not endpoint:
        raise RuntimeError("an OpenAI-compatible translation endpoint is required")
    if not token:
        raise RuntimeError("a translation API token is required")
    prompt = build_translation_prompt(strings, glossary)
    payload = json.dumps(
        {
            "model": model,
            "temperature": 0,
            "messages": [
                {
                    "role": "system",
                    "content": "Return only the requested JSON object. Never add Markdown fences.",
                },
                {"role": "user", "content": prompt},
            ],
        },
        ensure_ascii=False,
    ).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "MiniXS-Launcher-ZH-Sync/1",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            body = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:1000]
        raise RuntimeError(f"translation endpoint HTTP {error.code}: {detail}") from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"translation request failed: {error}") from error
    try:
        content = body["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as error:
        raise RuntimeError(f"unexpected GitHub Models response: {body!r}") from error
    return parse_translation_response(content, strings)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--memory", required=True, type=Path)
    parser.add_argument("--glossary", type=Path, default=DEFAULT_GLOSSARY_PATH)
    parser.add_argument(
        "--provider",
        choices=("google", "openai"),
        default=os.environ.get("ZH_TRANSLATION_PROVIDER", DEFAULT_PROVIDER),
    )
    parser.add_argument(
        "--model",
        default=os.environ.get("ZH_TRANSLATION_MODEL", "gpt-4.1-mini"),
    )
    parser.add_argument(
        "--endpoint",
        default=os.environ.get("ZH_TRANSLATION_ENDPOINT", ""),
    )
    parser.add_argument("--batch-size", type=int, default=40)
    args = parser.parse_args()

    strings = json.loads(args.input.read_text(encoding="utf-8"))
    if not isinstance(strings, list) or any(not isinstance(item, str) for item in strings):
        raise ValueError("--input must be a JSON string array")
    if not strings:
        print("No missing translations.")
        return 0

    glossary = _load_glossary(args.glossary)
    additions: dict[str, str] = {}
    if args.provider == "google":
        endpoint = args.endpoint or DEFAULT_GOOGLE_ENDPOINT
        additions.update(request_google_translations(strings, glossary, endpoint))
    else:
        token = (
            os.environ.get("ZH_TRANSLATION_TOKEN", "").strip()
            or os.environ.get("GITHUB_TOKEN", "").strip()
        )
        for offset in range(0, len(strings), args.batch_size):
            batch = strings[offset : offset + args.batch_size]
            additions.update(
                request_openai_translations(
                    batch,
                    args.model,
                    token,
                    glossary,
                    args.endpoint,
                )
            )
    merge_translation_memory(args.memory, additions)
    print(f"Merged {len(additions)} translated UI strings.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
