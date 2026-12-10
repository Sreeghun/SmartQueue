"""Bounded, read-only local onboarding list. No private records or IDs in rows."""

import base64
import hmac
import json
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, FastAPI, Query, Request
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import and_, or_, select

from .business_verification import verification_requests, verification_test_decisions
from .models import Tenant
from .platform_admin_local import VerificationStatus, require_local_platform_read, verification_bucket
from .platform_admin_policy import PlatformAction
from .schemas import ApiSchema, UtcTimestamp

PATH = "/api/v1/platform/admin/businesses"
CURSOR_TTL_SECONDS = 900


class BusinessRow(ApiSchema):
    name: str
    category: str
    registeredAt: UtcTimestamp
    verification: VerificationStatus


class BusinessPage(ApiSchema):
    items: list[BusinessRow]
    nextCursor: str | None


def cursor_cipher(secret: bytes) -> Fernet:
    return Fernet(base64.urlsafe_b64encode(hmac.digest(secret, b"winterfell:platform-business-cursor:v1", "sha256")))


def install_platform_admin_businesses(app: FastAPI) -> None:
    from .main import BEARER, ApiError, Database

    @app.get(PATH)
    def businesses(
        request: Request, db: Database,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER)],
        status: VerificationStatus | None = None,
        limit: Annotated[int, Query(ge=1, le=50)] = 20,
        cursor: Annotated[str | None, Query(min_length=1, max_length=512)] = None,
    ) -> BusinessPage:
        principal = require_local_platform_read(
            request, db, credentials, flag="SMARTQUEUE_ENABLE_PLATFORM_BUSINESSES_TEST",
            account_setting="SMARTQUEUE_PLATFORM_BUSINESSES_TEST_ACCOUNT_ID",
            action=PlatformAction.READ_ONBOARDING,
        )
        cipher = cursor_cipher(request.app.state.secret)
        bucket = verification_bucket()
        query = (
            select(Tenant.name, Tenant.category, Tenant.created_at, Tenant.id, bucket)
            .outerjoin(verification_requests, verification_requests.c.tenant_id == Tenant.id)
            .outerjoin(verification_test_decisions, verification_test_decisions.c.tenant_id == Tenant.id)
            .order_by(Tenant.created_at.desc(), Tenant.id.desc())
            .limit(limit + 1)
        )
        if status is not None:
            query = query.where(bucket == status)
        if cursor is not None:
            try:
                cursor_account, cursor_status, timestamp, tenant_key = json.loads(
                    cipher.decrypt(cursor.encode("ascii"), ttl=CURSOR_TTL_SECONDS)
                )
                if cursor_account != str(principal.account_id) or cursor_status != status:
                    raise ValueError
                at = datetime.fromisoformat(timestamp)
                tenant_id = UUID(tenant_key)
                if at.tzinfo is None:
                    raise ValueError
            except (InvalidToken, ValueError, TypeError, AttributeError):
                raise ApiError(422, "INVALID_CURSOR", "Invalid business list cursor. Start again from the first page.") from None
            query = query.where(or_(
                Tenant.created_at < at,
                and_(Tenant.created_at == at, Tenant.id < tenant_id),
            ))
        rows = list(db.execute(query))
        page = rows[:limit]
        next_cursor = None
        if len(rows) > limit:
            last = page[-1]
            payload = json.dumps([
                str(principal.account_id), status, last[2].astimezone(UTC).isoformat(), str(last[3]),
            ], separators=(",", ":")).encode("ascii")
            next_cursor = cipher.encrypt(payload).decode("ascii")
        return BusinessPage(items=[
            BusinessRow(name=name, category=category, registeredAt=at, verification=state)
            for name, category, at, _, state in page
        ], nextCursor=next_cursor)
