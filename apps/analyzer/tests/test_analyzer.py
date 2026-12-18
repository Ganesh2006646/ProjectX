from analyzer.main import (
    DiffRequest,
    SimilarityRequest,
    VaporwareAuditOutput,
    VaporwareAuditRequest,
    VivaQuestionsOutput,
    VivaQuestionsRequest,
    analyze_diff,
    health,
    similarity_winnowing,
    vaporware_audit,
    viva_questions,
)
from analyzer.diff_analysis import (
    SUPPORTED_LANGUAGES,
    analyze_changes,
    is_ignored_path,
    is_meaningful_change,
    parse_source,
)
from analyzer.winnowing import compare_files, normalize_tokens, winnow


def test_filters_lockfiles_build_vendor_and_binary_paths():
    assert is_ignored_path("package-lock.json")
    assert is_ignored_path("packages/web/node_modules/app.js")
    assert is_ignored_path("app/dist/main.ts")
    assert is_ignored_path("src/image.png")
    assert not is_ignored_path("src/app.ts")


def test_tree_sitter_parses_every_required_language():
    samples = {
        ".c": "int run(void) { return 1; }",
        ".cc": "int run() { return 1; }",
        ".cpp": "int run() { return 1; }",
        ".cxx": "int run() { return 1; }",
        ".h": "int run(void);",
        ".hh": "int run() { return 1; }",
        ".hpp": "int run() { return 1; }",
        ".hxx": "int run() { return 1; }",
        ".java": "class Demo { int run() { return 1; } }",
        ".js": "function run() { return 1; }",
        ".jsx": "function run() { return <div />; }",
        ".mjs": "function run() { return 1; }",
        ".cjs": "function run() { return 1; }",
        ".py": "def run():\n    return 1\n",
        ".pyi": "def run() -> int: ...\n",
        ".ts": "function run(): number { return 1; }",
        ".tsx": "function run() { return <div />; }",
        ".mts": "function run(): number { return 1; }",
        ".cts": "function run(): number { return 1; }",
    }
    assert {
        extension for extension in samples if extension not in SUPPORTED_LANGUAGES
    } == set()
    for extension, source in samples.items():
        assert parse_source(f"sample{extension}", source) is not None


def test_comment_and_whitespace_only_edits_are_filtered():
    before = "def greet(name):\n    return name\n"
    after = "def greet(name):  # formatting only\n\n    return name\n"
    assert not is_meaningful_change("greet.py", before, after)


def test_ast_score_uses_requested_weights():
    result = analyze_changes(
        [
            {
                "path": "src/example.py",
                "before": "def existing():\n    return 1\n",
                "after": (
                    "def existing():\n    if True:\n        return 2\n"
                    "\nclass Added:\n    def run(self):\n        return 3\n"
                ),
                "additions": 600,
            }
        ],
        commit_count=1,
        late_commit=False,
    )
    assert result["breakdown"] == {
        "functions": 1,
        "controlFlow": 1,
        "typesClasses": 1,
        "importsHandlers": 0,
    }
    assert result["score"] == 6.5
    assert result["anomalyFlags"] == []


def test_bulk_dump_requires_large_delta_in_a_late_commit():
    after = "\n".join(
        f"def added_{index}():\n    if True:\n        return {index}"
        for index in range(10)
    )
    result = analyze_changes(
        [{"path": "src/example.py", "before": "", "after": after, "additions": 600}],
        commit_count=5,
        late_commit=True,
    )
    assert result["score"] >= 25
    assert "BULK_DUMP" in result["anomalyFlags"]


def test_padding_and_repeated_low_signal_churn_are_flagged():
    result = analyze_changes(
        [
            {
                "path": "src/example.py",
                "before": "def unchanged():\n    return 1\n",
                "after": "def unchanged():\n    return 1\n",
                "additions": 80,
            }
        ],
        recent_zero_progress_count=3,
    )
    assert result["score"] == 0
    assert "PADDING_INFLATION" in result["anomalyFlags"]
    assert "LOW_SIGNAL_CHURN" in result["anomalyFlags"]


def test_winnowing_normalizes_spacing_and_ignores_comments():
    left = "const sum = (a, b) => { return a + b; }; // first"
    right = "const   sum=(a,b)=>{return a+b;}; // second"
    tokens_left = normalize_tokens("sum.js", left)
    tokens_right = normalize_tokens("sum.js", right)
    assert tokens_left == tokens_right
    assert winnow(tokens_left)
    result = compare_files(
        [{"path": "sum.js", "content": left}],
        [{"path": "renamed.js", "content": right}],
    )
    assert result["score"] == 100.0
    assert result["matched_fingerprints"] > 0


def test_winnowing_normalizes_identifiers_and_literals():
    left = normalize_tokens("example.js", "const total = 123; const label = 'one';")
    right = normalize_tokens("example.js", "const count = 456; const title = 'two';")
    assert left == right


def test_health_diff_and_winnowing_request_contracts():
    assert health() == {"status": "ok"}
    diff_response = analyze_diff(
        DiffRequest.model_validate(
            {
                "changes": [
                    {
                        "path": "src/example.py",
                        "before": "",
                        "after": "def added():\n    return 1\n",
                        "additions": 2,
                    }
                ],
                "commit_count": 1,
                "late_commit": False,
                "recent_zero_progress_count": 0,
            }
        ),
    )
    assert diff_response["score"] == 3.0
    similarity_response = similarity_winnowing(
        SimilarityRequest.model_validate(
            {
                "filesA": [{"path": "main.py", "content": "def run():\n return 1"}],
                "filesB": [
                    {"path": "other.py", "content": "def execute():\n return 2"}
                ],
            }
        )
    )
    assert similarity_response["score"] == 100.0


def test_ai_endpoints_use_deterministic_fallback_without_api_key(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    audit_request = VaporwareAuditRequest.model_validate(
        {
            "readmeText": "# Features\n- Supports reports\n- Supports reports",
            "astInventory": {"functions": 2},
            "fileTree": ["src/reports.py"],
        }
    )
    first_audit = vaporware_audit(audit_request).model_dump()
    assert first_audit == vaporware_audit(audit_request).model_dump()
    assert first_audit["modelUsed"] == "mock-fallback"
    assert first_audit["realityScore"] == 0
    assert first_audit["verifiedClaims"] == []
    assert len(first_audit["unverifiedClaims"]) == 2
    assert "Mock fallback" in first_audit["summary"]

    viva = viva_questions(
        VivaQuestionsRequest.model_validate(
            {
                "studentName": "Student",
                "authoredFiles": [
                    {"path": "src/reports.py", "diff": "+def report(): pass"}
                ],
                "astSummary": "one function",
            }
        )
    ).model_dump()
    assert viva["modelUsed"] == "mock-fallback"
    assert len(viva["questions"]) == 4
    assert viva["questions"][0]["fileRef"] == "src/reports.py"
    assert "mock fallback" in viva["questions"][0]["reasoning"].lower()


def test_ai_endpoints_validate_and_return_mocked_gemini_output(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-test-model")
    calls = []

    def fake_generate(output_model, prompt):
        calls.append((output_model, prompt))
        if output_model is VaporwareAuditOutput:
            return output_model.model_validate(
                {
                    "realityScore": 82,
                    "verifiedClaims": [
                        {
                            "claim": "Has reports",
                            "evidence": "src/reports.py defines report()",
                        }
                    ],
                    "unverifiedClaims": [],
                    "summary": "Most claims have implementation evidence.",
                }
            )
        return output_model.model_validate(
            {
                "questions": [
                    {
                        "question": f"Question {index} about report()",
                        "expectedAnswer": "To generate a report.",
                        "difficulty": "medium",
                        "fileRef": "src/reports.py",
                        "reasoning": "The diff adds the report function.",
                    }
                    for index in range(4)
                ],
            }
        )

    monkeypatch.setattr("analyzer.main._generate_gemini_response", fake_generate)
    audit = vaporware_audit(
        VaporwareAuditRequest.model_validate(
            {
                "readmeText": "Reports are supported.",
                "astInventory": {"functions": ["report"]},
                "fileTree": ["src/reports.py"],
            }
        )
    )
    viva = viva_questions(
        VivaQuestionsRequest.model_validate(
            {
                "studentName": "Student",
                "authoredFiles": [
                    {"path": "src/reports.py", "diff": "+def report(): pass"}
                ],
                "astSummary": "report function",
            }
        )
    )

    assert audit.modelUsed == "gemini-test-model"
    assert audit.realityScore == 82
    assert viva.modelUsed == "gemini-test-model"
    assert viva.questions[0].difficulty == "medium"
    assert len(viva.questions) == 4
    assert len(calls) == 2
    assert all("Submitted data:" in prompt for _, prompt in calls)


def test_ai_request_models_reject_oversized_and_unexpected_fields():
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        VaporwareAuditRequest.model_validate(
            {
                "readmeText": "x" * 120_001,
                "astInventory": {},
                "fileTree": [],
            }
        )
    with pytest.raises(ValidationError):
        VivaQuestionsRequest.model_validate(
            {
                "studentName": "Student",
                "authoredFiles": [],
                "astSummary": "",
                "unexpected": True,
            }
        )


def test_ai_endpoint_rejects_invalid_gemini_output(monkeypatch):
    import pytest
    from fastapi import HTTPException

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")

    def invalid_output(output_model, _prompt):
        return output_model.model_validate(
            {
                "realityScore": 101,
                "verifiedClaims": [],
                "unverifiedClaims": [],
                "summary": "Invalid score.",
            }
        )

    monkeypatch.setattr("analyzer.main._generate_gemini_response", invalid_output)
    request = VaporwareAuditRequest.model_validate(
        {
            "readmeText": "A claim.",
            "astInventory": {},
            "fileTree": [],
        }
    )
    with pytest.raises(HTTPException) as error:
        vaporware_audit(request)
    assert error.value.status_code == 502


def test_default_gemini_model_and_unsupported_model_error_handling(monkeypatch):
    import pytest
    from fastapi import HTTPException
    from analyzer.main import DEFAULT_GEMINI_MODEL, _gemini_model

    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    assert DEFAULT_GEMINI_MODEL == "gemini-3.8-flash"
    assert _gemini_model() == "gemini-3.8-flash"

    secret_key = "fake-gemini-secret-should-not-leak"
    monkeypatch.setenv("GEMINI_API_KEY", secret_key)
    monkeypatch.setenv("GEMINI_MODEL", "invalid-model-id")

    class UnsupportedModelError(Exception):
        status_code = 404
        status = "NOT_FOUND"

    def raise_model_error(_output_model, _prompt):
        raise UnsupportedModelError("models/invalid-model-id is not found")

    monkeypatch.setattr("analyzer.main._generate_gemini_response", raise_model_error)
    request = VaporwareAuditRequest.model_validate(
        {
            "readmeText": "A claim.",
            "astInventory": {},
            "fileTree": [],
        }
    )
    with pytest.raises(HTTPException) as error:
        vaporware_audit(request)
    assert error.value.status_code == 502
    assert error.value.detail == "Configured Gemini model is invalid or unsupported"
    assert secret_key not in error.value.detail
