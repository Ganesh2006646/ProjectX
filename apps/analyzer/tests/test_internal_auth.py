from unittest.mock import MagicMock

from analyzer.main import app
from fastapi.testclient import TestClient


def test_internal_routes_require_secret(monkeypatch):
    monkeypatch.setenv("ANALYZER_API_KEY", "test-only-analyzer-key-123456789012")
    client = TestClient(app)
    assert client.get("/health").status_code == 200
    for route in (
        "/analyze/diff",
        "/embed/readme",
        "/similarity/winnowing",
        "/ai/vaporware-audit",
        "/ai/viva-questions",
    ):
        assert client.post(route, json={}).status_code == 401
        assert (
            client.post(
                route, json={}, headers={"X-Analyzer-Api-Key": "invalid"}
            ).status_code
            == 401
        )
        assert (
            client.post(
                route,
                json={},
                headers={"X-Analyzer-Api-Key": "test-only-analyzer-key-123456789012"},
            ).status_code
            == 422
        )


def test_readme_embedding_checks_course_before_loading_a_model(monkeypatch):
    secret = "test-only-analyzer-key-123456789012"
    monkeypatch.setenv("ANALYZER_API_KEY", secret)
    monkeypatch.setenv("DATABASE_URL", "postgresql://unused.example/test")
    monkeypatch.setenv("ENABLE_LOCAL_EMBEDDINGS", "true")
    connection = MagicMock()
    connection.__enter__.return_value.execute.return_value.fetchone.return_value = None
    connect = MagicMock(return_value=connection)
    model = MagicMock()
    monkeypatch.setattr("analyzer.main.psycopg.connect", connect)
    monkeypatch.setattr("analyzer.main._get_embedding_model", model)
    response = TestClient(app).post(
        "/embed/readme",
        json={"team_id": "team-a", "course_id": "course-b", "text": "README content"},
        headers={"X-Analyzer-Api-Key": secret},
    )
    assert response.status_code == 404
    assert connection.__enter__.return_value.execute.call_args.args[1] == (
        "README content",
        "team-a",
        "course-b",
    )
    model.assert_not_called()
