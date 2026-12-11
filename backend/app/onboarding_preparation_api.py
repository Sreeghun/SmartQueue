"""Read-only Business application checklist rehearsal; never grants access."""

import os
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Request
from sqlalchemy import create_engine, select
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.pool import NullPool

from app.environment import runtime_environment
from app.models import Membership, Tenant
from app.onboarding_preparation_draft import (
    DATABASE,
    DisposablePreparationDrafts,
    DraftScope,
    PreparationStep,
)
from app.schemas import ApiSchema


class DraftSnapshot(ApiSchema):
    application_id: UUID
    revision: int
    completed_steps: tuple[PreparationStep, ...]


def _local_database(url: URL, name: str) -> bool:
    return (url.drivername == "postgresql+psycopg" and url.database == name
            and url.host in {"127.0.0.1", "::1"} and not url.query)


def install_onboarding_preparation_routes(app: FastAPI) -> None:
    from app.main import ApiError, Database, Principal

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def test_database(request: Request) -> URL:
        if (runtime_environment() != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_ONBOARDING_DRAFT_TEST") != "true"
                or not _local_database(request.app.state.engine.url, "smartqueue_test")):
            raise unavailable()
        try:
            url = make_url(os.environ.get("SMARTQUEUE_ONBOARDING_DRAFT_TEST_DATABASE_URL", ""))
            allowed = _local_database(url, DATABASE) and url.port is not None
        except (ArgumentError, ValueError):
            raise unavailable() from None
        if not allowed:
            raise unavailable()
        return url

    @app.get("/api/v1/business-applications/{application_id}/preparation-draft", include_in_schema=False)
    def preparation_draft(
        draft_database: Annotated[URL, Depends(test_database)], user: Principal, db: Database, application_id: UUID,
    ) -> DraftSnapshot:
        membership = select(Membership.user_id).join(Tenant, Tenant.id == Membership.tenant_id).where(
            Membership.tenant_id == application_id, Membership.user_id == user,
            Membership.role == "owner", Membership.status == "active", Tenant.status == "pending",
        )
        if db.scalar(membership) is None:
            raise unavailable()
        pending = db.scalar(select(Tenant.id).where(
            Tenant.id == application_id, Tenant.status == "pending",
        ).with_for_update(read=True))
        if pending is None or db.scalar(membership.with_for_update(read=True, of=Membership)) is None:
            raise unavailable()

        engine = create_engine(
            draft_database, poolclass=NullPool, hide_parameters=True,
            connect_args={"connect_timeout": 2, "options": "-c statement_timeout=2000 -c lock_timeout=1000"},
        )
        try:
            saved = DisposablePreparationDrafts(engine).read(DraftScope(user, application_id))
        finally:
            engine.dispose()
        if saved is None:
            raise unavailable()
        return DraftSnapshot(application_id=application_id, revision=saved.revision,
                             completed_steps=saved.completed_steps)
