"""Private customer-decision projection of proposals issued from one disruption."""
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, Query
from sqlalchemy import String, and_, literal_column, select
from sqlalchemy.orm import aliased

from .models import RescheduleProposal, ScheduleBooking, ScheduleSlot, WorkspaceAudit
from .schedule_disruptions import ScheduleDisruption
from .schemas import ApiSchema, UtcTimestamp

ProposalStatus = Literal["pending", "accepted", "declined", "expired", "superseded"]


def effective_proposal_status(
    persisted_status: str, expires_at: datetime, booking_version: int, proposal_version: int,
    booking_status: str, original_starts_at: datetime, now: datetime,
) -> ProposalStatus:
    if persisted_status == "accepted":
        return "accepted"
    if persisted_status == "declined":
        return "declined"
    if expires_at <= now:
        return "expired"
    if booking_version != proposal_version or booking_status != "confirmed" or original_starts_at <= now:
        return "superseded"
    return "pending"


class IncidentProposal(ApiSchema):
    proposal_id: UUID
    token_number: int
    status: ProposalStatus
    original_starts_at: UtcTimestamp
    proposed_starts_at: UtcTimestamp
    expires_at: UtcTimestamp


class IncidentProposals(ApiSchema):
    items: list[IncidentProposal]
    has_more: bool


def install_incident_proposal_status_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, service_role

    @app.get("/api/v1/schedule/disruptions/{incident_id}/proposals", responses=SERVICE_ERRORS)
    def incident_proposals(
        incident_id: UUID, user_id: Principal, db: Database, tenant_id: TenantSelector,
        limit: Annotated[int, Query(ge=1, le=50)] = 20, offset: Annotated[int, Query(ge=0, le=10000)] = 0,
    ) -> IncidentProposals:
        if service_role(db, tenant_id, user_id, lock=False) not in {"owner", "manager", "receptionist"}:
            raise ApiError(403, "PERMISSION_DENIED", "Permission denied.")
        if db.get(ScheduleDisruption, (tenant_id, incident_id)) is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        audit, proposal, booking = WorkspaceAudit, RescheduleProposal, ScheduleBooking
        original, replacement = aliased(ScheduleSlot), aliased(ScheduleSlot)
        # Fixed SQL constants match the partial index even under generic prepared plans.
        # Only the tenant and UUID values are bound request inputs.
        issue = literal_column("'reschedule_proposal_issued'", String())
        incident = literal_column("(workspace_audit.detail ->> 'incident_id')", String())
        rows = db.execute(
            select(proposal.id, booking.token_number, proposal.status, proposal.expires_at,
                   booking.version, proposal.booking_version, booking.status, original.starts_at, replacement.starts_at)
            .select_from(audit)
            .join(proposal, and_(proposal.id == audit.subject_id, proposal.tenant_id == audit.tenant_id))
            .join(booking, and_(booking.id == proposal.booking_id, booking.tenant_id == proposal.tenant_id))
            .join(original, and_(original.id == proposal.original_slot_id, original.tenant_id == proposal.tenant_id))
            .join(replacement, and_(replacement.id == proposal.slot_id, replacement.tenant_id == proposal.tenant_id))
            .where(audit.tenant_id == tenant_id, audit.action == issue, incident == str(incident_id))
            .order_by(audit.created_at.desc(), audit.id.desc())
            .offset(offset).limit(limit + 1)
        ).all()
        now = datetime.now(UTC)
        return IncidentProposals(has_more=len(rows) > limit, items=[
            IncidentProposal(
                proposal_id=ident, token_number=number, expires_at=expires,
                original_starts_at=start, proposed_starts_at=proposed,
                status=effective_proposal_status(status, expires, version, proposal_version, booking_status, start, now),
            ) for ident, number, status, expires, version, proposal_version, booking_status, start, proposed in rows[:limit]
        ])
