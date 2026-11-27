from fastapi.testclient import TestClient

from worksphere_analytics.main import SERVICE_KEY, app

client = TestClient(app)


def test_health_is_public_and_service_route_requires_key() -> None:
    assert client.get("/health").json() == {"status": "ok"}
    assert client.post("/v1/project-health", json={"tasks": []}).status_code == 401


def test_project_health_requires_valid_task_data_and_returns_metrics() -> None:
    task = {
        "status": "DONE",
        "createdAt": "2026-01-08T00:00:00Z",
        "updatedAt": "2026-01-09T00:00:00Z",
        "dueAt": None,
    }

    response = client.post(
        "/v1/project-health",
        headers={"x-service-key": SERVICE_KEY},
        json={"tasks": [task]},
    )

    assert response.status_code == 200
    assert response.json()["completed"] == 1
    invalid = client.post(
        "/v1/project-health",
        headers={"x-service-key": SERVICE_KEY},
        json={"tasks": [{"status": "DONE"}]},
    )
    assert invalid.status_code == 422
    invalid_status = client.post(
        "/v1/project-health",
        headers={"x-service-key": SERVICE_KEY},
        json={"tasks": [{**task, "status": "UNKNOWN"}]},
    )
    assert invalid_status.status_code == 422