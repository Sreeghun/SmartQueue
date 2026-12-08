"""Staff configuration for opt-in, versioned directed branch travel policy."""
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, Query, Response
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .branch_travel_policy import MAX_BRANCH_TRAVEL_MINUTES, BusinessBranchTravel
from .models import BusinessBranch
from .schemas import ApiSchema
from .staff_api import audit

MAX_VERSION = 2_147_483_647
TravelState = Literal["active", "disabled", "branch_inactive", "needs_reconfirmation"]


class PutBranchTravel(ApiSchema):
    expected_version: int = Field(strict=True, ge=0, le=MAX_VERSION)
    expected_origin_branch_version: int = Field(strict=True, ge=1, le=MAX_VERSION)
    expected_destination_branch_version: int = Field(strict=True, ge=1, le=MAX_VERSION)
    minutes: int = Field(strict=True, ge=0, le=MAX_BRANCH_TRAVEL_MINUTES)
    enabled: bool = Field(strict=True)


class BranchTravelView(ApiSchema):
    origin_branch_id: UUID
    destination_branch_id: UUID
    minutes: int
    enabled: bool
    version: int
    configured_origin_branch_version: int
    configured_destination_branch_version: int
    origin_branch_version: int
    destination_branch_version: int
    state: TravelState


class BranchTravelPage(ApiSchema):
    items: list[BranchTravelView]
    next_destination: UUID | None


def _view(route: BusinessBranchTravel, origin: BusinessBranch, destination: BusinessBranch) -> BranchTravelView:
    state: TravelState = "active"
    if not route.enabled:
        state = "disabled"
    elif not origin.active or not destination.active:
        state = "branch_inactive"
    elif route.origin_branch_version != origin.version or route.destination_branch_version != destination.version:
        state = "needs_reconfirmation"
    return BranchTravelView(
        origin_branch_id=origin.id, destination_branch_id=destination.id, minutes=route.minutes,
        enabled=route.enabled, version=route.version, origin_branch_version=origin.version,
        destination_branch_version=destination.version, configured_origin_branch_version=route.origin_branch_version,
        configured_destination_branch_version=route.destination_branch_version, state=state,
    )


def _audit_policy(route: BusinessBranchTravel) -> dict[str, object]:
    return {
        "version": route.version,
        "origin_branch_version": route.origin_branch_version,
        "destination_branch_version": route.destination_branch_version,
        "minutes": route.minutes,
        "enabled": route.enabled,
    }


def install_branch_travel_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    def authorize(db: Session, tenant_id: UUID, user_id: UUID, *, lock: bool) -> None:
        if service_role(db, tenant_id, user_id, lock=lock) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may configure branch travel.")

    def locate(db: Session, tenant_id: UUID, branch_id: UUID) -> BusinessBranch:
        branch = db.scalar(select(BusinessBranch).where(BusinessBranch.tenant_id == tenant_id,
                                                        BusinessBranch.id == branch_id))
        if branch is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Branch unavailable.")
        return branch

    @app.get("/api/v1/branch-travel/{origin_branch_id}", responses=SERVICE_ERRORS)
    def list_branch_travel(origin_branch_id: UUID, response: Response, user_id: Principal, db: Database,
                           tenant_id: TenantSelector, limit: Annotated[int, Query(ge=1, le=100)] = 25,
                           after_destination: UUID | None = None) -> BranchTravelPage:
        response.headers["Cache-Control"] = "no-store"
        authorize(db, tenant_id, user_id, lock=False)
        origin = locate(db, tenant_id, origin_branch_id)
        statement = select(BusinessBranchTravel, BusinessBranch).join(
            BusinessBranch, (BusinessBranch.tenant_id == BusinessBranchTravel.tenant_id)
            & (BusinessBranch.id == BusinessBranchTravel.destination_branch_id),
        ).where(
            BusinessBranchTravel.tenant_id == tenant_id, BusinessBranchTravel.origin_branch_id == origin.id,
        )
        if after_destination is not None:
            statement = statement.where(BusinessBranchTravel.destination_branch_id > after_destination)
        rows = db.execute(statement.order_by(BusinessBranchTravel.destination_branch_id).limit(limit + 1)).tuples().all()
        return BranchTravelPage(
            items=[_view(route, origin, destination) for route, destination in rows[:limit]],
            next_destination=rows[limit - 1][0].destination_branch_id if len(rows) > limit else None,
        )

    @app.put("/api/v1/branch-travel/{origin_branch_id}/{destination_branch_id}", responses=SERVICE_ERRORS)
    def put_branch_travel(origin_branch_id: UUID, destination_branch_id: UUID, payload: PutBranchTravel,
                          response: Response, user_id: Principal, db: Database,
                          tenant_id: TenantSelector) -> BranchTravelView:
        response.headers["Cache-Control"] = "no-store"
        # service_role locks tenant first, then membership; branch edits take the same tenant lock.
        authorize(db, tenant_id, user_id, lock=True)
        origin = locate(db, tenant_id, origin_branch_id)
        destination = locate(db, tenant_id, destination_branch_id)
        if origin.id == destination.id:
            raise ApiError(422, "INVALID_TRAVEL_ROUTE", "Choose two different branches.")
        if not origin.active or not destination.active:
            raise ApiError(409, "BRANCH_INACTIVE", "Both branches must be active.")
        if (origin.version != payload.expected_origin_branch_version
                or destination.version != payload.expected_destination_branch_version):
            raise ApiError(409, "STALE_BRANCH_VERSION", "Refresh both branches before confirming travel.")
        route = db.get(BusinessBranchTravel, (tenant_id, origin.id, destination.id))
        if (route.version if route is not None else 0) != payload.expected_version:
            raise ApiError(409, "STALE_VERSION", "Refresh this travel direction before retrying.")
        before = _audit_policy(route) if route is not None else None
        if route is None:
            if not payload.enabled:
                raise ApiError(422, "INVALID_TRAVEL_ROUTE", "Enable a direction when configuring it for the first time.")
            route = BusinessBranchTravel(
                tenant_id=tenant_id, origin_branch_id=origin.id, destination_branch_id=destination.id, version=1,
                minutes=payload.minutes, enabled=True, origin_branch_version=origin.version,
                destination_branch_version=destination.version,
            )
            db.add(route)
        elif (route.minutes, route.enabled, route.origin_branch_version, route.destination_branch_version) != (
            payload.minutes, payload.enabled, origin.version, destination.version,
        ):
            if route.version == MAX_VERSION:
                raise ApiError(409, "TRAVEL_VERSION_EXHAUSTED", "This direction is no longer editable.")
            route.minutes, route.enabled = payload.minutes, payload.enabled
            route.origin_branch_version, route.destination_branch_version = origin.version, destination.version
            route.version += 1
        after = _audit_policy(route)
        if before != after:
            audit(db, tenant_id, user_id, "branch_travel_configured", origin.id, {
                "destination_branch_id": str(destination.id),
                "before": before,
                "after": after,
            })
        result = _view(route, origin, destination)
        db.commit()
        return result
