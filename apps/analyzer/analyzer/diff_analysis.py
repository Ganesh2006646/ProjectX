from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Any

from tree_sitter_language_pack import get_parser

SUPPORTED_LANGUAGES = {
    ".c": "c",
    ".h": "c",
    ".cc": "cpp",
    ".cpp": "cpp",
    ".cxx": "cpp",
    ".hh": "cpp",
    ".hpp": "cpp",
    ".hxx": "cpp",
    ".java": "java",
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".cts": "typescript",
    ".mts": "typescript",
    ".py": "python",
    ".pyi": "python",
    ".ts": "typescript",
    ".tsx": "tsx",
}

LOCK_FILES = {"package-lock.json", "pnpm-lock.yaml", "yarn.lock"}
IGNORED_DIRECTORIES = {
    ".next",
    "build",
    "dist",
    "node_modules",
    "vendor",
}
BINARY_EXTENSIONS = {
    ".7z",
    ".a",
    ".class",
    ".dll",
    ".dylib",
    ".exe",
    ".gif",
    ".gz",
    ".ico",
    ".jar",
    ".jpeg",
    ".jpg",
    ".mp3",
    ".mp4",
    ".o",
    ".pdf",
    ".png",
    ".so",
    ".tar",
    ".ttf",
    ".woff",
    ".woff2",
    ".zip",
}

# Score points per newly added syntax construct.
SCORE_WEIGHTS = {
    "functions": 3.0,
    "controlFlow": 2.0,
    "typesClasses": 1.5,
    "importsHandlers": 1.0,
}

FUNCTION_NODES = {
    "arrow_function",
    "constructor_declaration",
    "function_declaration",
    "function_definition",
    "function_expression",
    "generator_function_declaration",
    "lambda_expression",
    "method_definition",
    "method_declaration",
}
TYPE_NODES = {
    "class_declaration",
    "class_definition",
    "class_specifier",
    "enum_declaration",
    "enum_specifier",
    "interface_declaration",
    "struct_specifier",
}
CONTROL_FLOW_NODES = {
    "catch_clause",
    "conditional_expression",
    "do_statement",
    "for_in_statement",
    "for_statement",
    "if_statement",
    "match_statement",
    "switch_statement",
    "try_statement",
    "while_statement",
}
IMPORT_NODES = {
    "import_declaration",
    "import_from_statement",
    "import_statement",
    "preproc_include",
    "using_declaration",
}
HANDLER_MARKERS = (
    re.compile(
        r"@\s*(?:\w+\.)?(?:get|post|put|patch|delete|route|api_route)\s*\(",
        re.IGNORECASE,
    ),
    re.compile(r"@\s*(?:Get|Post|Put|Patch|Delete|Request)Mapping\b"),
    re.compile(
        r"\b(?:app|router|server|fastify|api)\s*\.\s*(?:get|post|put|patch|delete|use|route)\s*\(",
        re.IGNORECASE,
    ),
)


@dataclass(frozen=True)
class ParsedSource:
    tokens: tuple[str, ...]
    normalized_tokens: tuple[str, ...]
    counts: Counter[str]


def language_for_path(path: str) -> str | None:
    return SUPPORTED_LANGUAGES.get(
        PurePosixPath(path.replace("\\", "/")).suffix.lower()
    )


def is_ignored_path(path: str) -> bool:
    normalized = path.replace("\\", "/").strip("/")
    parts = [part.lower() for part in normalized.split("/") if part]
    if not parts:
        return True
    if parts[-1] in LOCK_FILES:
        return True
    if any(part in IGNORED_DIRECTORIES for part in parts[:-1]):
        return True
    if PurePosixPath(parts[-1]).suffix in BINARY_EXTENSIONS:
        return True
    return False


def _is_binary(text: str) -> bool:
    return "\x00" in text or sum(
        ord(char) < 9 or 13 < ord(char) < 32 for char in text
    ) > max(2, len(text) // 100)


def _walk(node: Any):
    stack = [node]
    while stack:
        current = stack.pop()
        yield current
        stack.extend(reversed(current.children))


def _node_tokens(root: Any) -> tuple[str, ...]:
    tokens: list[str] = []
    stack = [root]
    while stack:
        node = stack.pop()
        if node.type == "comment":
            continue
        if node.children:
            stack.extend(reversed(node.children))
        elif node.is_named or node.type.strip():
            token = node.text.decode("utf-8", errors="replace")
            if token.strip():
                tokens.append(token)
    return tuple(tokens)


def _normalized_node_tokens(root: Any) -> tuple[str, ...]:
    tokens: list[str] = []
    stack = [root]
    while stack:
        node = stack.pop()
        if node.type == "comment":
            continue
        if node.children:
            stack.extend(reversed(node.children))
            continue
        kind = node.type.lower()
        if "identifier" in kind or kind in {"name", "field_name"}:
            tokens.append("<IDENT>")
        elif "string" in kind or "char_literal" in kind:
            tokens.append("<STRING>")
        elif "integer" in kind or "float" in kind or "number" in kind:
            tokens.append("<NUMBER>")
        elif kind in {"true", "false", "null", "none", "nil"}:
            tokens.append("<LITERAL>")
        else:
            token = node.text.decode("utf-8", errors="replace")
            if token.strip():
                tokens.append(token)
    return tuple(tokens)


def _handler_count(root: Any, source: bytes) -> int:
    count = 0
    for node in _walk(root):
        if node.type not in FUNCTION_NODES:
            continue
        ancestor = node
        for _ in range(6):
            if ancestor is None:
                break
            text = source[ancestor.start_byte : ancestor.end_byte].decode(
                "utf-8", errors="replace"
            )
            if any(marker.search(text) for marker in HANDLER_MARKERS):
                count += 1
                break
            ancestor = ancestor.parent
    return count


def parse_source(path: str, text: str) -> ParsedSource | None:
    language = language_for_path(path)
    if language is None or _is_binary(text):
        return None
    source = text.encode("utf-8")
    tree = get_parser(language).parse(source)
    counts: Counter[str] = Counter()
    for node in _walk(tree.root_node):
        kind = node.type
        if kind in FUNCTION_NODES:
            counts["functions"] += 1
        if kind in TYPE_NODES:
            counts["typesClasses"] += 1
        if kind in CONTROL_FLOW_NODES:
            counts["controlFlow"] += 1
        if kind in IMPORT_NODES:
            counts["importsHandlers"] += 1
    counts["importsHandlers"] += _handler_count(tree.root_node, source)
    return ParsedSource(
        _node_tokens(tree.root_node),
        _normalized_node_tokens(tree.root_node),
        counts,
    )


def is_meaningful_change(path: str, before: str, after: str) -> bool:
    if is_ignored_path(path):
        return False
    before_source = parse_source(path, before)
    after_source = parse_source(path, after)
    if before_source is None or after_source is None:
        return False
    return before_source.tokens != after_source.tokens


def _added_tokens(before: tuple[str, ...], after: tuple[str, ...]) -> int:
    previous = Counter(before)
    current = Counter(after)
    return sum(max(0, current[token] - previous[token]) for token in current)


def analyze_changes(
    changes: list[dict[str, Any]],
    commit_count: int | None = None,
    late_commit: bool = False,
    recent_zero_progress_count: int = 0,
) -> dict[str, Any]:
    breakdown = Counter({key: 0 for key in SCORE_WEIGHTS})
    total_additions = 0
    token_additions = 0

    for change in changes:
        path = change["path"]
        if is_ignored_path(path):
            continue
        before_text = change.get("before") or ""
        after_text = change.get("after") or ""
        added = change.get("additions")
        total_additions += max(
            0,
            added
            if added is not None
            else len(after_text.splitlines()) - len(before_text.splitlines()),
        )
        before = parse_source(path, before_text)
        after = parse_source(path, after_text)
        if before is None or after is None or before.tokens == after.tokens:
            continue
        for category in SCORE_WEIGHTS:
            breakdown[category] += max(
                0, after.counts[category] - before.counts[category]
            )
        token_additions += _added_tokens(before.tokens, after.tokens)

    score = round(
        sum(breakdown[key] * weight for key, weight in SCORE_WEIGHTS.items()), 2
    )
    flags: list[str] = []
    if (
        total_additions >= 40
        and score <= 1.0
        and token_additions / max(total_additions, 1) < 0.2
    ):
        flags.append("PADDING_INFLATION")
    if (
        late_commit
        and commit_count is not None
        and commit_count > 1
        and total_additions >= 250
        and score >= 25
    ):
        flags.append("BULK_DUMP")
    if total_additions > 0 and recent_zero_progress_count >= 3 and score == 0:
        flags.append("LOW_SIGNAL_CHURN")
    return {
        "score": float(score),
        "breakdown": {key: int(breakdown[key]) for key in SCORE_WEIGHTS},
        "anomalyFlags": flags,
    }
