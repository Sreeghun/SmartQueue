"""Tenant-private inventory; branches and resources do not change booking capacity."""
import base64
import binascii
import hmac
from typing import Annotated, ClassVar, Self
from unicodedata import category, normalize
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import FastAPI, Query, Request
from pydantic import AfterValidator, BeforeValidator, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from .models import BusinessBranch, BusinessResource
from .opening_hours import OpeningHours
from .schemas import ApiSchema
from .staff_api import audit


def _label(value: object) -> object:
    if not isinstance(value, str):
        return value
    value = normalize("NFKC", value.strip())
    if any(category(char).startswith("C") for char in value):
        raise ValueError("Use visible text without control characters.")
    return value


def _timezone(value: str) -> str:
    try:
        ZoneInfo(value)
    except (ValueError, ZoneInfoNotFoundError) as exc:
        raise ValueError("Use an IANA timezone.") from exc
    return value


def _public_address(value: object) -> object:
    if isinstance(value, str) and (
        len(value) > 240 or any(category(char).startswith("C") or category(char) in {"Zl", "Zp"} for char in value)
    ):
        raise ValueError("Use a single line of public address text, at most 240 characters.")
    return _label(value)


Name = Annotated[str, StringConstraints(strict=True, min_length=1, max_length=120), BeforeValidator(_label)]
PublicAddress = Annotated[str, StringConstraints(strict=True, min_length=1, max_length=240),
                          BeforeValidator(_public_address)]
Kind = Annotated[str, StringConstraints(strict=True, min_length=1, max_length=60), BeforeValidator(_label)]
Timezone = Annotated[str, StringConstraints(strict=True, min_length=1, max_length=128), AfterValidator(_timezone)]
Active = Annotated[bool, Field(strict=True)]
Limit = Annotated[int, Query(ge=1, le=100)]
Cursor = Annotated[str | None, Query(max_length=64)]


class NewBranch(ApiSchema):
    name: Name
    timezone: Timezone


class BranchView(NewBranch):
    opening_hours: OpeningHours
    public_address: PublicAddress | None
    id: UUID
    active: bool
    version: int
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class NewResource(ApiSchema):
    name: Name
    branch_id: UUID
    kind: Kind


class ResourceView(NewResource):
    id: UUID
    active: bool
    version: int
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class InventoryChange(ApiSchema):
    nullable_updates: ClassVar[frozenset[str]] = frozenset()
    expected_version: int = Field(strict=True, ge=1, le=2147483647)
    name: Name | None = None
    active: Active | None = None

    @model_validator(mode="after")
    def has_changes(self) -> Self:
        fields = self.model_fields_set - {"expected_version"}
        if not fields or any(getattr(self, key) is None for key in fields - self.nullable_updates):
            raise ValueError("Provide at least one non-null field to change.")
        return self


class ChangeBranch(InventoryChange):
    nullable_updates: ClassVar[frozenset[str]] = frozenset({"public_address"})
    public_address: PublicAddress | None = None
    timezone: Timezone | None = None
    opening_hours: OpeningHours | None = None


class ChangeResource(InventoryChange):
    kind: Kind | None = None


class BranchPage(ApiSchema):
    items: list[BranchView]
    next_cursor: str | None


class ResourcePage(ApiSchema):
    items: list[ResourceView]
    next_cursor: str | None


def install_location_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, digest, service_role

    def authorize(db: Session, tenant_id: UUID, user_id: UUID, *, lock: bool) -> None:
        if service_role(db, tenant_id, user_id, lock=lock) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Only owners and managers may configure locations.")

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def duplicate() -> ApiError:
        return ApiError(409, "LOCATION_NAME_CONFLICT", "This name is already used in this inventory.")

    def stale() -> ApiError:
        return ApiError(409, "STALE_VERSION", "Refresh the inventory entry before retrying.")

    def cursor_for(request: Request, scope: str, user_id: UUID, tenant_id: UUID, last_id: UUID) -> str:
        signature = digest(request, "location-cursor", f"{scope}:{user_id}:{tenant_id}:{last_id}")
        return base64.urlsafe_b64encode(last_id.bytes + bytes.fromhex(signature)).decode("ascii")

    def cursor_id(request: Request, scope: str, user_id: UUID, tenant_id: UUID, cursor: str) -> UUID:
        try:
            raw = base64.b64decode(cursor, altchars=b"-_", validate=True)
            last_id = UUID(bytes=raw[:16])
            if len(raw) != 48 or not hmac.compare_digest(cursor, cursor_for(request, scope, user_id, tenant_id, last_id)):
                raise ValueError("Invalid inventory cursor.")
        except (ValueError, binascii.Error) as exc:
            raise ApiError(422, "INVALID_CURSOR", "Pagination cursor is invalid.") from exc
        return last_id

    def branch_for(db: Session, tenant_id: UUID, branch_id: UUID) -> BusinessBranch:
        branch = db.scalar(select(BusinessBranch).where(BusinessBranch.id == branch_id,
                                                        BusinessBranch.tenant_id == tenant_id))
        if branch is None:
            raise unavailable()
        return branch

    def check_branch_name(db: Session, tenant_id: UUID, key: str, ignore: UUID | None = None) -> None:
        stmt = select(BusinessBranch.id).where(BusinessBranch.tenant_id == tenant_id, BusinessBranch.name_key == key)
        if ignore is not None:
            stmt = stmt.where(BusinessBranch.id != ignore)
        if db.scalar(stmt) is not None:
            raise duplicate()

    def check_resource_name(db: Session, tenant_id: UUID, branch_id: UUID, key: str,
                            ignore: UUID | None = None) -> None:
        stmt = select(BusinessResource.id).where(BusinessResource.tenant_id == tenant_id,
            BusinessResource.branch_id == branch_id, BusinessResource.name_key == key)
        if ignore is not None:
            stmt = stmt.where(BusinessResource.id != ignore)
        if db.scalar(stmt) is not None:
            raise duplicate()

    @app.get("/api/v1/branches", responses=SERVICE_ERRORS)
    def list_branches(request: Request, user_id: Principal, db: Database, tenant_id: TenantSelector,
                      limit: Limit = 25, cursor: Cursor = None) -> BranchPage:
        authorize(db, tenant_id, user_id, lock=False)
        scope = "branch"
        stmt = select(BusinessBranch).where(BusinessBranch.tenant_id == tenant_id)
        if cursor is not None:
            stmt = stmt.where(BusinessBranch.id > cursor_id(request, scope, user_id, tenant_id, cursor))
        rows = list(db.scalars(stmt.order_by(BusinessBranch.id).limit(limit + 1)))
        return BranchPage(items=[BranchView.model_validate(row) for row in rows[:limit]],
            next_cursor=cursor_for(request, scope, user_id, tenant_id, rows[limit - 1].id) if len(rows) > limit else None)

    @app.post("/api/v1/branches", status_code=201, responses=SERVICE_ERRORS)
    def create_branch(payload: NewBranch, user_id: Principal, db: Database, tenant_id: TenantSelector) -> BranchView:
        authorize(db, tenant_id, user_id, lock=True)
        key = payload.name.casefold()
        check_branch_name(db, tenant_id, key)
        row = BusinessBranch(id=uuid4(), tenant_id=tenant_id, name=payload.name, name_key=key,
                             timezone=payload.timezone, opening_hours=[], active=True, version=1)
        db.add(row)
        audit(db, tenant_id, user_id, "branch_created", row.id, {"version": 1})
        result = BranchView.model_validate(row)
        db.commit()
        return result

    @app.patch("/api/v1/branches/{branch_id}", responses=SERVICE_ERRORS)
    def update_branch(branch_id: UUID, payload: ChangeBranch, user_id: Principal, db: Database,
                      tenant_id: TenantSelector) -> BranchView:
        authorize(db, tenant_id, user_id, lock=True)
        row = branch_for(db, tenant_id, branch_id)
        if row.version != payload.expected_version:
            raise stale()
        if payload.active is False and row.active and db.scalar(select(exists().where(
            BusinessResource.tenant_id == tenant_id, BusinessResource.branch_id == branch_id, BusinessResource.active,
        ))):
            raise ApiError(409, "BRANCH_HAS_ACTIVE_RESOURCES", "Deactivate the branch's active resources first.")
        if payload.public_address is not None and (not row.active or payload.active is False):
            raise ApiError(409, "BRANCH_INACTIVE", "Publish an address only for an active branch.")
        changes: list[str] = []
        if payload.active is False and row.public_address is not None:
            row.public_address = None
            changes.append("public_address")
        elif "public_address" in payload.model_fields_set and payload.public_address != row.public_address:
            row.public_address = payload.public_address
            changes.append("public_address")
        if payload.name is not None and payload.name != row.name:
            key = payload.name.casefold()
            check_branch_name(db, tenant_id, key, row.id)
            row.name, row.name_key = payload.name, key
            changes.append("name")
        if payload.timezone is not None and payload.timezone != row.timezone:
            row.timezone = payload.timezone
            changes.append("timezone")
        if payload.active is not None and payload.active != row.active:
            row.active = payload.active
            changes.append("active")
        if payload.opening_hours is not None:
            hours = [entry.model_dump() for entry in payload.opening_hours]
            if hours != row.opening_hours:
                row.opening_hours = hours
                changes.append("opening_hours")
        if changes:
            row.version += 1
            audit(db, tenant_id, user_id, "branch_updated", row.id, {"fields": changes, "version": row.version})
        result = BranchView.model_validate(row)
        db.commit()
        return result

    @app.get("/api/v1/resources", responses=SERVICE_ERRORS)
    def list_resources(request: Request, user_id: Principal, db: Database, tenant_id: TenantSelector,
                       branch_id: UUID | None = None, limit: Limit = 25, cursor: Cursor = None) -> ResourcePage:
        authorize(db, tenant_id, user_id, lock=False)
        scope = f"resource:{branch_id}"
        stmt = select(BusinessResource).where(BusinessResource.tenant_id == tenant_id)
        if branch_id is not None:
            branch_for(db, tenant_id, branch_id)
            stmt = stmt.where(BusinessResource.branch_id == branch_id)
        if cursor is not None:
            stmt = stmt.where(BusinessResource.id > cursor_id(request, scope, user_id, tenant_id, cursor))
        rows = list(db.scalars(stmt.order_by(BusinessResource.id).limit(limit + 1)))
        return ResourcePage(items=[ResourceView.model_validate(row) for row in rows[:limit]],
            next_cursor=cursor_for(request, scope, user_id, tenant_id, rows[limit - 1].id) if len(rows) > limit else None)

    @app.post("/api/v1/resources", status_code=201, responses=SERVICE_ERRORS)
    def create_resource(payload: NewResource, user_id: Principal, db: Database, tenant_id: TenantSelector) -> ResourceView:
        authorize(db, tenant_id, user_id, lock=True)
        branch = branch_for(db, tenant_id, payload.branch_id)
        if not branch.active:
            raise ApiError(409, "BRANCH_INACTIVE", "This branch is inactive.")
        key = payload.name.casefold()
        check_resource_name(db, tenant_id, branch.id, key)
        row = BusinessResource(id=uuid4(), tenant_id=tenant_id, branch_id=branch.id, name=payload.name,
                               name_key=key, kind=payload.kind, active=True, version=1)
        db.add(row)
        audit(db, tenant_id, user_id, "resource_created", row.id, {"branch_id": str(branch.id), "version": 1})
        result = ResourceView.model_validate(row)
        db.commit()
        return result

    @app.patch("/api/v1/resources/{resource_id}", responses=SERVICE_ERRORS)
    def update_resource(resource_id: UUID, payload: ChangeResource, user_id: Principal, db: Database,
                        tenant_id: TenantSelector) -> ResourceView:
        authorize(db, tenant_id, user_id, lock=True)
        row = db.scalar(select(BusinessResource).where(BusinessResource.tenant_id == tenant_id,
                                                        BusinessResource.id == resource_id))
        if row is None:
            raise unavailable()
        if row.version != payload.expected_version:
            raise stale()
        if payload.active is True and not branch_for(db, tenant_id, row.branch_id).active:
            raise ApiError(409, "BRANCH_INACTIVE", "This branch is inactive.")
        changes: list[str] = []
        if payload.name is not None and payload.name != row.name:
            key = payload.name.casefold()
            check_resource_name(db, tenant_id, row.branch_id, key, row.id)
            row.name, row.name_key = payload.name, key
            changes.append("name")
        if payload.kind is not None and payload.kind != row.kind:
            row.kind = payload.kind
            changes.append("kind")
        if payload.active is not None and payload.active != row.active:
            row.active = payload.active
            changes.append("active")
        if changes:
            row.version += 1
            audit(db, tenant_id, user_id, "resource_updated", row.id, {"fields": changes, "version": row.version})
        result = ResourceView.model_validate(row)
        db.commit()
        return result
