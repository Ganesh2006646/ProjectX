from __future__ import annotations

import hashlib
import re
from typing import Any

from .diff_analysis import is_ignored_path, language_for_path, parse_source

TOKEN_PATTERN = re.compile(r"[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[^\s]", re.UNICODE)
GENERIC_COMMENT_PATTERN = re.compile(r"/\*.*?\*/|//[^\r\n]*|#[^\r\n]*", re.DOTALL)
K_GRAM = 5
WINDOW = 4
MAX_FILES_PER_SIDE = 500
MAX_FILE_CHARS = 500_000
MAX_TOTAL_CHARS = 4_000_000


def normalize_tokens(path: str, content: str) -> tuple[str, ...]:
    if is_ignored_path(path):
        return ()
    parsed = parse_source(path, content) if language_for_path(path) else None
    if parsed is not None:
        return parsed.normalized_tokens
    without_comments = GENERIC_COMMENT_PATTERN.sub(" ", content)
    return tuple(TOKEN_PATTERN.findall(without_comments))


def _token_hash(token: str) -> int:
    return int.from_bytes(hashlib.sha256(token.encode("utf-8")).digest()[:8], "big")


def _rolling_hashes(tokens: tuple[str, ...]) -> list[int]:
    token_hashes = [_token_hash(token) for token in tokens]
    mask = (1 << 64) - 1
    outgoing_factor = pow(257, K_GRAM - 1, 1 << 64)
    current = 0
    for token_hash in token_hashes[:K_GRAM]:
        current = (current * 257 + token_hash) & mask
    hashes = [current]
    for index in range(K_GRAM, len(token_hashes)):
        current = (
            (current - token_hashes[index - K_GRAM] * outgoing_factor) * 257
            + token_hashes[index]
        ) & mask
        hashes.append(current)
    return hashes


def winnow(tokens: tuple[str, ...]) -> set[int]:
    if len(tokens) < K_GRAM:
        return set()
    hashes = _rolling_hashes(tokens)
    if len(hashes) <= WINDOW:
        return {min(hashes)}
    fingerprints: set[int] = set()
    previous_minimum = -1
    for start in range(len(hashes) - WINDOW + 1):
        window = hashes[start : start + WINDOW]
        minimum = min(window)
        # Select the rightmost occurrence to make ties deterministic.
        index = start + max(i for i, value in enumerate(window) if value == minimum)
        if index != previous_minimum:
            fingerprints.add(minimum)
            previous_minimum = index
    return fingerprints


def _side_fingerprints(
    files: list[dict[str, str]],
) -> tuple[set[int], dict[str, set[int]]]:
    all_fingerprints: set[int] = set()
    by_path: dict[str, set[int]] = {}
    for item in files:
        path = item["path"]
        if is_ignored_path(path):
            continue
        fingerprints = winnow(normalize_tokens(path, item["content"]))
        by_path[path] = fingerprints
        all_fingerprints.update(fingerprints)
    return all_fingerprints, by_path


def compare_files(
    files_a: list[dict[str, str]], files_b: list[dict[str, str]]
) -> dict[str, Any]:
    all_a, by_path_a = _side_fingerprints(files_a)
    all_b, by_path_b = _side_fingerprints(files_b)
    matched = all_a & all_b
    union = all_a | all_b
    score = 100 * len(matched) / len(union) if union else 0.0

    per_file: list[dict[str, Any]] = []
    for path_a, fingerprints_a in by_path_a.items():
        for path_b, fingerprints_b in by_path_b.items():
            count = len(fingerprints_a & fingerprints_b)
            if count:
                per_file.append(
                    {"pathA": path_a, "pathB": path_b, "matched_fingerprints": count}
                )
    return {
        "score": round(score, 2),
        "matched_fingerprints": len(matched),
        "details": {
            "fingerprintsA": len(all_a),
            "fingerprintsB": len(all_b),
            "fileMatches": per_file,
        },
    }


def validate_files(files: list[dict[str, str]]) -> None:
    if len(files) > MAX_FILES_PER_SIDE:
        raise ValueError(f"Each side can include at most {MAX_FILES_PER_SIDE} files")
    total = 0
    for item in files:
        if len(item["content"]) > MAX_FILE_CHARS:
            raise ValueError(f"File exceeds {MAX_FILE_CHARS} characters")
        total += len(item["content"])
    if total > MAX_TOTAL_CHARS:
        raise ValueError(f"Combined file content exceeds {MAX_TOTAL_CHARS} characters")
