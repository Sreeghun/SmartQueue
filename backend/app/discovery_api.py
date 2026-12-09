"""Public business descriptions, account-private favorites, and verified numeric feedback."""
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, Query, Request
from pydantic import AwareDatetime, Field, StringConstraints, field_validator, model_validator
from sqlalchemy import func, select, true

from .appointment_closures import appointment_block_for_slot
from .appointment_offers import live_offer_for_slot
from .models import (
    BusinessBranch, BusinessProfile, BusinessResource, FavoriteBusiness, Professional, ScheduleBooking,
    ScheduleSlot, Service, Tenant, VerifiedRating,
)
from .schemas import ApiSchema
from .staff_api import audit


ClockText = Annotated[str, StringConstraints(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]


class OpeningInterval(ApiSchema):
    weekday: int = Field(ge=0, le=6, strict=True)  # Monday = 0
    opens_at: ClockText
    closes_at: ClockText

    @model_validator(mode="after")
    def check_order(self) -> "OpeningInterval":
        if self.opens_at >= self.closes_at:
            raise ValueError("Opening time must be before closing time on the same day.")
        return self


class ProfileInput(ApiSchema):
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
    locality: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
    opening_hours: list[OpeningInterval] = Field(default_factory=list, max_length=7)

    @field_validator("opening_hours")
    @classmethod
    def order_opening_hours(cls, hours: list[OpeningInterval]) -> list[OpeningInterval]:
        if len({entry.weekday for entry in hours}) != len(hours):
            raise ValueError("Only one interval per weekday can be published.")
        return sorted(hours, key=lambda entry: entry.weekday)


class PublicProfile(ProfileInput):
    id: UUID
    name: str
    category: str
    timezone: str
    rating: float | None
    rating_count: int


class PublicBranch(ApiSchema):
    name: str
    timezone: str
    next_appointment: AwareDatetime


class FavoriteInput(ApiSchema):
    saved: bool = Field(strict=True)


class FavoriteView(ApiSchema):
    id: UUID
    name: str
    category: str


class RatingInput(ApiSchema):
    stars: int = Field(ge=1, le=5, strict=True)


def install_discovery_routes(app: FastAPI) -> None:
    from .main import ApiError, Database, Principal, SERVICE_ERRORS, TenantSelector, advisory_lock, digest, service_role

    @app.get("/api/v1/businesses/{business_id}/profile", responses=SERVICE_ERRORS)
    def profile(business_id: UUID, db: Database) -> PublicProfile:
        tenant = db.scalar(select(Tenant).where(Tenant.id == business_id, Tenant.status == "active"))
        if tenant is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        data = db.get(BusinessProfile, business_id)
        average, count = db.execute(select(func.avg(VerifiedRating.stars), func.count()).where(
            VerifiedRating.tenant_id == business_id, ~VerifiedRating.hidden)).one()
        return PublicProfile(id=tenant.id, name=tenant.name, category=tenant.category, timezone=tenant.timezone,
                             description=data.description if data else "", locality=data.locality if data else "",
                             opening_hours=[OpeningInterval.model_validate(entry) for entry in data.opening_hours]
                             if data else [],
                             rating=round(float(average), 1) if count else None, rating_count=count)

    @app.get("/api/v1/businesses/{business_id}/branches", responses=SERVICE_ERRORS)
    def public_branches(
        business_id: UUID, db: Database, name: Annotated[str | None, Query(min_length=1, max_length=120)] = None,
    ) -> list[PublicBranch]:
        # Project only operationally eligible, published appointments; no inventory identifiers leave this endpoint.
        now = datetime.now(UTC)
        active_resource = select(BusinessResource.id).where(
            BusinessResource.id == ScheduleSlot.resource_id, BusinessResource.tenant_id == business_id,
            BusinessResource.branch_id == BusinessBranch.id, BusinessResource.active,
        ).correlate(ScheduleSlot, BusinessBranch).exists()
        booked = select(ScheduleBooking.id).where(
            ScheduleBooking.slot_id == ScheduleSlot.id,
            ScheduleBooking.status.not_in(("cancelled", "no_show", "skipped")),
        ).correlate(ScheduleSlot).exists()
        eligible_slots = (
            select(ScheduleSlot.starts_at)
            .join(Tenant, Tenant.id == ScheduleSlot.tenant_id)
            .join(Service, Service.id == ScheduleSlot.service_id)
            .join(Professional, Professional.id == ScheduleSlot.professional_id)
            .where(
                ScheduleSlot.tenant_id == business_id, ScheduleSlot.branch_id == BusinessBranch.id,
                Tenant.status == "active", Service.tenant_id == business_id, Professional.tenant_id == business_id,
                ScheduleSlot.published, ScheduleSlot.allocation == "appointment", ScheduleSlot.starts_at > now,
                Service.active, Service.mode != "queue_only", Professional.active,
                ~booked, ~live_offer_for_slot(now), ~appointment_block_for_slot(),
                ScheduleSlot.resource_id.is_(None) | active_resource,
            )
            .order_by(ScheduleSlot.starts_at)
            .limit(1)
            .correlate(BusinessBranch)
            .lateral()
        )
        query = (
            select(BusinessBranch.name, BusinessBranch.timezone, eligible_slots.c.starts_at)
            .join(eligible_slots, true())
            .where(BusinessBranch.tenant_id == business_id, BusinessBranch.active)
            .order_by(BusinessBranch.name_key)
            .limit(100)
        )
        if name is not None:
            query = query.where(BusinessBranch.name == name)
        return [PublicBranch(name=label, timezone=zone, next_appointment=starts_at)
                for label, zone, starts_at in db.execute(query)]

    @app.post("/api/v1/businesses/profile", responses=SERVICE_ERRORS)
    def save_profile(payload: ProfileInput, user_id: Principal, db: Database,
                     tenant_id: TenantSelector) -> ProfileInput:
        if service_role(db, tenant_id, user_id) not in {"owner", "manager"}:
            raise ApiError(403, "PERMISSION_DENIED", "Permission denied.")
        row = db.get(BusinessProfile, tenant_id)
        if row is None:
            db.add(BusinessProfile(tenant_id=tenant_id, **payload.model_dump()))
        else:
            row.description, row.locality = payload.description, payload.locality
            if "opening_hours" in payload.model_fields_set:
                row.opening_hours = [entry.model_dump() for entry in payload.opening_hours]
            else:
                payload.opening_hours = [OpeningInterval.model_validate(entry) for entry in row.opening_hours]
        audit(db, tenant_id, user_id, "business_profile_updated", tenant_id, {})
        db.commit()
        return payload

    @app.get("/api/v1/account/favorites", responses=SERVICE_ERRORS)
    def favorites(user_id: Principal, db: Database) -> list[FavoriteView]:
        rows = db.scalars(select(Tenant).join(FavoriteBusiness).where(
            FavoriteBusiness.user_id == user_id).order_by(Tenant.id).limit(100))
        return [FavoriteView(id=r.id, name=r.name if r.status == "active" else "Unavailable business",
                             category=r.category if r.status == "active" else "unavailable") for r in rows]

    @app.post("/api/v1/account/favorites/{business_id}", responses=SERVICE_ERRORS)
    def save_favorite(request: Request, business_id: UUID, payload: FavoriteInput,
                      user_id: Principal, db: Database) -> FavoriteInput:
        advisory_lock(db, [digest(request, "favorites", str(user_id))])
        row = db.get(FavoriteBusiness, (user_id, business_id))
        if not payload.saved:
            if row is not None:
                db.delete(row)
        elif row is None:
            tenant = db.scalar(select(Tenant.id).where(Tenant.id == business_id, Tenant.status == "active"))
            if tenant is None:
                raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
            count = db.scalar(select(func.count()).select_from(FavoriteBusiness).where(
                FavoriteBusiness.user_id == user_id)) or 0
            if count >= 100:
                raise ApiError(409, "FAVORITE_LIMIT", "Saved business limit reached.")
            db.add(FavoriteBusiness(user_id=user_id, tenant_id=business_id))
        db.commit()
        return payload

    from .rating_moderation import install_rating_moderation_routes
    from .rating_disputes import install_rating_dispute_routes

    install_rating_moderation_routes(app)
    install_rating_dispute_routes(app)

    @app.get("/api/v1/account/ratings/{booking_id}", responses=SERVICE_ERRORS)
    def my_rating(booking_id: UUID, user_id: Principal, db: Database) -> dict[str, int | None]:
        booking = db.scalar(select(ScheduleBooking.id).where(ScheduleBooking.id == booking_id,
            ScheduleBooking.customer_id == user_id, ScheduleBooking.status == "completed"))
        if booking is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        row = db.get(VerifiedRating, booking_id)
        return {"stars": row.stars if row else None}

    @app.post("/api/v1/account/ratings/{booking_id}", responses=SERVICE_ERRORS)
    def rate(booking_id: UUID, payload: RatingInput, user_id: Principal, db: Database) -> RatingInput:
        # No customer/tenant supplied by the client. The completed booking is the proof.
        tenant_id = db.scalar(select(ScheduleBooking.tenant_id).where(ScheduleBooking.id == booking_id,
            ScheduleBooking.customer_id == user_id, ScheduleBooking.status == "completed"))
        if tenant_id is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        # Match scheduling mutation order: tenant first, then reservation.
        tenant = db.scalar(select(Tenant.id).where(Tenant.id == tenant_id).with_for_update())
        booking = db.scalar(select(ScheduleBooking).where(ScheduleBooking.id == booking_id,
            ScheduleBooking.tenant_id == tenant_id, ScheduleBooking.customer_id == user_id,
            ScheduleBooking.status == "completed").with_for_update())
        if tenant is None or booking is None:
            raise ApiError(404, "RESOURCE_NOT_FOUND", "Resource unavailable.")
        row = db.get(VerifiedRating, booking_id)
        if row is None:
            db.add(VerifiedRating(booking_id=booking_id, tenant_id=booking.tenant_id, stars=payload.stars))
        elif row.stars != payload.stars:
            row.stars = payload.stars
            row.review_version += 1
        db.commit()
        return payload
