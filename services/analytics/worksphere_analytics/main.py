import hmac
import os
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from .metrics import project_health, workload

SERVICE_KEY = os.getenv("ANALYTICS_API_KEY", "local-analytics-key-change-me")
if os.getenv("NODE_ENV") == "production" and SERVICE_KEY == "local-analytics-key-change-me":
    raise RuntimeError("Set ANALYTICS_API_KEY before starting analytics in production")

app = FastAPI(title="WorkSphere Analytics", version="1.0.0")


class Task(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    status: Literal["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]
    created_at: AwareDatetime = Field(alias="createdAt")
    updated_at: AwareDatetime = Field(alias="updatedAt")
    due_at: AwareDatetime | None = Field(default=None, alias="dueAt")
    assignee_id: str | None = Field(default=None, alias="assigneeId")


class ProjectHealthRequest(BaseModel):
    tasks: list[Task] = Field(max_length=10_000)


class WorkloadRequest(BaseModel):
    tasks: list[Task] = Field(max_length=10_000)


async def require_service_key(
    service_key: Annotated[str | None, Header(alias="x-service-key")] = None,
) -> None:
    if not service_key or not hmac.compare_digest(service_key, SERVICE_KEY):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid service credentials",
        )


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
async def readiness() -> dict[str, str]:
    return {"status": "ready"}


@app.post("/v1/project-health", dependencies=[Depends(require_service_key)])
async def get_project_health(payload: ProjectHealthRequest) -> dict[str, object]:
    tasks = [task.model_dump(by_alias=True) for task in payload.tasks]
    return project_health(tasks)


@app.post("/v1/workload", dependencies=[Depends(require_service_key)])
async def get_workload(payload: WorkloadRequest) -> dict[str, dict[str, int]]:
    tasks = [task.model_dump(by_alias=True) for task in payload.tasks]
    return {"workload": workload(tasks)}