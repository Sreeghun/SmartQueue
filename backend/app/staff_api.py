"""Identity-bound invitations; no public role elevation or paid delivery."""
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, Request
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .models import CounterAssignment, Membership, StaffInvitation, Tenant, User, WorkspaceAudit
from .schemas import ApiSchema, Identity


class Invite(Identity):
    role: Literal["manager", "receptionist", "counter_staff"]


class MemberView(ApiSchema):
    user_id: UUID
    role: str
    status: str


class InvitationView(ApiSchema):
    id: UUID
    tenant_id: UUID
    business: str
    role: str
    status: str
    expires_at: datetime


class AuditView(ApiSchema):
    id: UUID
    actor_id: UUID
    action: str
    subject_id: UUID
    detail: dict[str, object]
    created_at: datetime


def audit(db: Session, tenant: UUID, actor: UUID, action: str, subject: UUID,
          detail: dict[str, object]) -> None:
    db.add(WorkspaceAudit(tenant_id=tenant, actor_id=actor, action=action, subject_id=subject, detail=detail))


def install_staff_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, digest, service_role

    def owner(db: Session, tenant: UUID, user: UUID) -> None:
        if service_role(db, tenant, user) != "owner":
            raise ApiError(403, "PERMISSION_DENIED", "Only an owner may manage staff access.")

    def unavailable() -> ApiError:
        return ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")

    def view(row: StaffInvitation, business: str) -> InvitationView:
        return InvitationView(id=row.id, tenant_id=row.tenant_id, business=business,
                              role=row.role, status=row.status, expires_at=row.expires_at)

    @app.get("/api/v1/staff/members", responses=SERVICE_ERRORS)
    def members(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[MemberView]:
        owner(db, tenant_id, user_id)
        return [MemberView(user_id=m.user_id, role=m.role, status=m.status) for m in db.scalars(
            select(Membership).where(Membership.tenant_id == tenant_id, Membership.status == "active").order_by(Membership.user_id).limit(100))]

    @app.get("/api/v1/staff/invitations", responses=SERVICE_ERRORS)
    def invitations(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[InvitationView]:
        owner(db, tenant_id, user_id)
        rows = db.execute(select(StaffInvitation, Tenant.name).join(Tenant).where(
            StaffInvitation.tenant_id == tenant_id, StaffInvitation.status == "pending",
            StaffInvitation.expires_at > datetime.now(UTC)).order_by(StaffInvitation.created_at.desc()).limit(100))
        return [view(row, name) for row, name in rows]

    @app.post("/api/v1/staff/invitations", status_code=201, responses=SERVICE_ERRORS)
    def invite(request: Request, payload: Invite, user_id: Principal, db: Database,
               tenant_id: TenantSelector) -> InvitationView:
        owner(db, tenant_id, user_id)
        target = digest(request, "identity", f"{payload.channel}:{payload.identifier}")
        now = datetime.now(UTC)
        existing_user = db.scalar(select(User.id).where(User.identity_digest == target))
        if existing_user is not None:
            membership = db.get(Membership, (tenant_id, existing_user))
            if membership is not None and (membership.status == "active" or membership.role == "owner"):
                raise ApiError(409, "MEMBER_EXISTS", "This identity already has business access.")
        previous = db.scalar(select(StaffInvitation).where(StaffInvitation.tenant_id == tenant_id,
            StaffInvitation.identity_digest == target, StaffInvitation.status == "pending"))
        if previous is not None:
            if previous.expires_at > now:
                raise ApiError(409, "INVITATION_EXISTS", "An active invitation already exists.")
            previous.status = "revoked"
            db.flush()
        pending_count = db.scalar(select(func.count()).select_from(StaffInvitation).where(
            StaffInvitation.tenant_id == tenant_id, StaffInvitation.status == "pending",
            StaffInvitation.expires_at > now)) or 0
        if pending_count >= 100:
            raise ApiError(409, "INVITATION_LIMIT", "Pending invitation limit reached.")
        count = db.scalar(select(func.count()).select_from(StaffInvitation).where(
            StaffInvitation.tenant_id == tenant_id, StaffInvitation.created_at >= now - timedelta(days=1))) or 0
        if count >= 100:
            raise ApiError(429, "INVITATION_LIMIT", "Daily invitation limit reached.", 86400)
        row = StaffInvitation(id=uuid4(), tenant_id=tenant_id, identity_digest=target, role=payload.role,
                              status="pending", invited_by=user_id, expires_at=now + timedelta(days=7))
        db.add(row)
        audit(db, tenant_id, user_id, "staff_invited", row.id, {"role": row.role})
        name = db.scalar(select(Tenant.name).where(Tenant.id == tenant_id))
        assert name is not None
        result = view(row, name)
        db.commit()
        return result

    @app.get("/api/v1/account/invitations", responses=SERVICE_ERRORS)
    def mine(user_id: Principal, db: Database) -> list[InvitationView]:
        identity = db.scalar(select(User.identity_digest).where(User.id == user_id))
        rows = db.execute(select(StaffInvitation, Tenant.name).join(Tenant).where(
            StaffInvitation.identity_digest == identity, StaffInvitation.status == "pending",
            StaffInvitation.expires_at > datetime.now(UTC), Tenant.status == "active")
            .order_by(StaffInvitation.created_at.desc()).limit(100))
        return [view(row, name) for row, name in rows]

    @app.post("/api/v1/account/invitations/{invitation_id}/accept", responses=SERVICE_ERRORS)
    def accept(invitation_id: UUID, user_id: Principal, db: Database) -> dict[str, str]:
        identity = db.scalar(select(User.identity_digest).where(User.id == user_id))
        tenant_id = db.scalar(select(StaffInvitation.tenant_id).where(StaffInvitation.id == invitation_id,
            StaffInvitation.identity_digest == identity))
        if tenant_id is None:
            raise unavailable()
        tenant = db.scalar(select(Tenant).where(Tenant.id == tenant_id, Tenant.status == "active").with_for_update())
        row = db.scalar(select(StaffInvitation).where(StaffInvitation.id == invitation_id,
            StaffInvitation.identity_digest == identity).with_for_update())
        if tenant is None or row is None:
            raise unavailable()
        if row.status != "pending" or row.expires_at <= datetime.now(UTC):
            raise ApiError(409, "INVITATION_CLOSED", "Invitation is no longer available.")
        inviter = db.get(Membership, (tenant_id, row.invited_by))
        if inviter is None or inviter.role != "owner" or inviter.status != "active":
            raise unavailable()
        member = db.get(Membership, (tenant_id, user_id))
        if member is not None and (member.status == "active" or member.role == "owner"):
            raise ApiError(409, "MEMBER_EXISTS", "Existing business access cannot be replaced by an invitation.")
        count = db.scalar(select(func.count()).select_from(Membership).where(
            Membership.tenant_id == tenant_id, Membership.status == "active")) or 0
        if count >= 100:
            raise ApiError(409, "STAFF_LIMIT", "Business staff limit reached.")
        if member is None:
            db.add(Membership(tenant_id=tenant_id, user_id=user_id, role=row.role, status="active"))
        else:
            member.role, member.status = row.role, "active"
        row.status = "accepted"
        audit(db, tenant_id, user_id, "staff_accepted", row.id, {"role": row.role})
        db.commit()
        return {"status": "accepted"}

    @app.post("/api/v1/staff/invitations/{invitation_id}/revoke", responses=SERVICE_ERRORS)
    def revoke_invitation(invitation_id: UUID, user_id: Principal, db: Database,
                          tenant_id: TenantSelector) -> dict[str, str]:
        owner(db, tenant_id, user_id)
        row = db.scalar(select(StaffInvitation).where(StaffInvitation.id == invitation_id,
            StaffInvitation.tenant_id == tenant_id))
        if row is None:
            raise unavailable()
        if row.status != "pending":
            raise ApiError(409, "INVITATION_CLOSED", "Invitation is no longer pending.")
        row.status = "revoked"
        audit(db, tenant_id, user_id, "invitation_revoked", row.id, {})
        db.commit()
        return {"status": "revoked"}

    @app.post("/api/v1/staff/members/{member_id}/revoke", responses=SERVICE_ERRORS)
    def revoke_member(member_id: UUID, user_id: Principal, db: Database,
                      tenant_id: TenantSelector) -> dict[str, str]:
        owner(db, tenant_id, user_id)
        row = db.get(Membership, (tenant_id, member_id))
        if row is None:
            raise unavailable()
        if row.role == "owner":
            raise ApiError(403, "OWNER_PROTECTED", "Owner access cannot be revoked here.")
        if row.status == "active":
            row.status = "inactive"
            # Old counter grants must not reappear if this identity joins again.
            db.execute(delete(CounterAssignment).where(
                CounterAssignment.tenant_id == tenant_id, CounterAssignment.user_id == member_id))
            audit(db, tenant_id, user_id, "staff_revoked", member_id, {"role": row.role})
        db.commit()
        return {"status": "inactive"}

    @app.get("/api/v1/staff/audit", responses=SERVICE_ERRORS)
    def history(user_id: Principal, db: Database, tenant_id: TenantSelector) -> list[AuditView]:
        owner(db, tenant_id, user_id)
        return [AuditView(id=r.id, actor_id=r.actor_id, action=r.action, subject_id=r.subject_id,
                          detail=r.detail, created_at=r.created_at) for r in db.scalars(
            select(WorkspaceAudit).where(WorkspaceAudit.tenant_id == tenant_id)
            .order_by(WorkspaceAudit.created_at.desc(), WorkspaceAudit.id.desc()).limit(100))]
