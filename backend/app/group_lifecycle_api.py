"""Owner-only atomic cancellation of the current members of a booking group."""
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import FastAPI, Response
from pydantic import Field
from sqlalchemy import select

from .dependent_profiles import customer_booking_lock
from .models import ScheduleBooking, ScheduleBookingGroup, ScheduleEvent, ScheduleSlot, Tenant
from .schemas import ApiSchema

ACTION = "cancel_group"


class GroupCancellationMember(ApiSchema):
    booking_id: UUID
    expected_version: int = Field(strict=True, ge=1, le=2_147_483_647)


class GroupCancellation(ApiSchema):
    members: list[GroupCancellationMember] = Field(min_length=2, max_length=5)


class CancelledGroupMember(ApiSchema):
    id: UUID
    version: int
    status: Literal["cancelled"] = "cancelled"


class GroupCancellationReceipt(ApiSchema):
    id: UUID
    items: list[CancelledGroupMember]


def install_group_lifecycle_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, advisory_lock

    @app.post("/api/v1/schedule/booking-groups/{group_id}/cancel", responses=SERVICE_ERRORS)
    def cancel_booking_group(group_id: UUID, payload: GroupCancellation,
                             user_id: Principal, db: Database, response: Response) -> GroupCancellationReceipt:
        response.headers["Cache-Control"] = "no-store"
        # Same lock order as checkout and individual customer rescheduling.
        advisory_lock(db, [customer_booking_lock(user_id)])
        tenant_id = db.scalar(select(ScheduleBookingGroup.tenant_id).where(
            ScheduleBookingGroup.id == group_id, ScheduleBookingGroup.customer_id == user_id))
        if tenant_id is None or db.scalar(select(Tenant.id).where(
            Tenant.id == tenant_id, Tenant.status == "active").with_for_update()) is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Booking group unavailable.")

        rows = db.execute(select(ScheduleBooking, ScheduleSlot.starts_at, ScheduleSlot.allocation)
                          .join(ScheduleSlot, (ScheduleSlot.id == ScheduleBooking.slot_id)
                                & (ScheduleSlot.tenant_id == ScheduleBooking.tenant_id))
                          .where(ScheduleBooking.group_id == group_id, ScheduleBooking.tenant_id == tenant_id,
                                 ScheduleBooking.customer_id == user_id)
                          .order_by(ScheduleBooking.group_position)
                          .with_for_update(of=ScheduleBooking)).all()
        versions = {member.booking_id: member.expected_version for member in payload.members}
        if len(versions) != len(payload.members):
            raise ApiError(422, "DUPLICATE_GROUP_MEMBER", "List each group member exactly once.")
        if versions.keys() != {booking.id for booking, _, _ in rows}:
            raise ApiError(409, "STALE_GROUP_MEMBERSHIP", "Refresh the group before trying again.")
        receipt = GroupCancellationReceipt(id=group_id, items=[
            CancelledGroupMember(id=booking.id, version=versions[booking.id] + 1) for booking, _, _ in rows
        ])

        if all(booking.status == "cancelled" and booking.version == versions[booking.id] + 1
               for booking, _, _ in rows):
            events = set(db.execute(select(ScheduleEvent.booking_id, ScheduleEvent.version).where(
                ScheduleEvent.tenant_id == tenant_id, ScheduleEvent.actor_id == user_id,
                ScheduleEvent.action == ACTION, ScheduleEvent.booking_id.in_(versions),
            )).tuples())
            if all((booking.id, booking.version) in events for booking, _, _ in rows):
                return receipt

        if any(booking.version != versions[booking.id] for booking, _, _ in rows):
            raise ApiError(409, "STALE_VERSION", "Refresh the group before trying again.")
        now = datetime.now(UTC)
        if any(booking.status != "confirmed" or booking.actual_start is not None or booking.counter_id is not None
               or starts_at <= now or allocation != "appointment" for booking, starts_at, allocation in rows):
            raise ApiError(409, "GROUP_CANCELLATION_UNAVAILABLE",
                           "Only groups with all appointments confirmed and not yet due can be cancelled together.")

        for booking, _, _ in rows:
            booking.status = "cancelled"
            booking.check_in_digest = booking.check_in_expires_at = booking.check_in_version = None
            booking.version += 1
            db.add(ScheduleEvent(tenant_id=tenant_id, actor_id=user_id, booking_id=booking.id,
                                 action=ACTION, version=booking.version))
        db.commit()
        return receipt
