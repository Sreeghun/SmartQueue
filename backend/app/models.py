from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Identity, Index, String, UniqueConstraint, false, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class CreatedAt:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class User(CreatedAt, Base):
    __tablename__ = "users"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    identity_digest: Mapped[str] = mapped_column(String(64), unique=True)
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DependentProfile(CreatedAt, Base):
    __tablename__ = "dependent_profiles"
    __table_args__ = (
        UniqueConstraint("owner_id", "id", name="uq_dependent_owner_identity"),
        CheckConstraint("char_length(name) BETWEEN 1 AND 80", name="ck_dependent_name_length"),
        Index("ix_dependents_owner_active", "owner_id", "archived_at"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    name: Mapped[str] = mapped_column(String(80))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Tenant(CreatedAt, Base):
    __tablename__ = "tenants"
    __table_args__ = (CheckConstraint(
        "status IN ('active', 'pending', 'suspended')", name="ck_tenants_status",
    ),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    name: Mapped[str] = mapped_column(String(160))
    slug: Mapped[str] = mapped_column(String(100), unique=True)
    category: Mapped[str] = mapped_column(String(80))
    timezone: Mapped[str] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(String(16), server_default="active")
    last_booking_token: Mapped[int] = mapped_column(BigInteger, server_default="0")


class Membership(CreatedAt, Base):
    __tablename__ = "tenant_memberships"
    __table_args__ = (
        CheckConstraint(
            "role IN ('owner', 'manager', 'receptionist', 'counter_staff')",
            name="ck_tenant_memberships_role",
        ),
        CheckConstraint("status IN ('active', 'inactive')", name="ck_tenant_memberships_status"),
        Index("ix_tenant_memberships_user_status", "user_id", "status", "tenant_id"),
    )
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    role: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), server_default="active")


class OtpChallenge(CreatedAt, Base):
    __tablename__ = "otp_challenges"
    __table_args__ = (
        Index("ix_otp_challenges_identity_created", "identity_digest", "created_at"),
        Index("ix_otp_challenges_requester_created", "requester_digest", "created_at"),
        CheckConstraint("purpose IN ('register', 'login')", name="ck_otp_challenges_purpose"),
        CheckConstraint("attempts >= 0", name="ck_otp_challenges_attempts"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    identity_digest: Mapped[str] = mapped_column(String(64))
    requester_digest: Mapped[str] = mapped_column(String(64))
    purpose: Mapped[str] = mapped_column(String(8))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(server_default="0")


class AccessSession(CreatedAt, Base):
    __tablename__ = "access_sessions"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), index=True)
    token_digest: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Service(CreatedAt, Base):
    __tablename__ = "services"
    __table_args__ = (
        CheckConstraint("duration_min >= 1", name="ck_services_duration"),
        CheckConstraint("capacity >= 1", name="ck_services_capacity"),
        CheckConstraint("mode IN ('hybrid', 'appointment_only', 'queue_only')", name="ck_services_mode"),
        CheckConstraint("mode_version > 0", name="ck_services_mode_version"),
        CheckConstraint("price_minor BETWEEN 0 AND 100000000", name="ck_services_price_minor"),
        CheckConstraint("price_version > 0", name="ck_services_price_version"),
        CheckConstraint("length(trim(name)) > 0", name="ck_services_name"),
        Index("ix_services_tenant_id_id", "tenant_id", "id"),
        UniqueConstraint("tenant_id", "id", name="uq_service_tenant_id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    name: Mapped[str] = mapped_column(String(160))
    duration_min: Mapped[int] = mapped_column()
    capacity: Mapped[int] = mapped_column()
    active: Mapped[bool] = mapped_column(server_default="true")
    mode: Mapped[str] = mapped_column(String(16), server_default="hybrid")
    mode_version: Mapped[int] = mapped_column(server_default="1")
    price_minor: Mapped[int | None] = mapped_column()
    price_version: Mapped[int] = mapped_column(server_default="1")


class BusinessBranch(CreatedAt, Base):
    __tablename__ = "business_branches"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_business_branch_tenant"),
        UniqueConstraint("tenant_id", "name_key", name="uq_business_branch_name"),
        CheckConstraint("length(trim(name)) > 0 AND length(trim(name_key)) > 0 AND length(trim(timezone)) > 0",
                        name="ck_business_branch_values"),
        CheckConstraint("version > 0", name="ck_business_branch_version"),
        CheckConstraint("jsonb_typeof(opening_hours) = 'array'", name="ck_business_branch_hours_array"),
        CheckConstraint("public_address IS NULL OR length(trim(public_address)) > 0",
                        name="ck_business_branch_public_address"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    name: Mapped[str] = mapped_column(String(120))
    name_key: Mapped[str] = mapped_column(String(360))
    timezone: Mapped[str] = mapped_column(String(128))
    opening_hours: Mapped[list[dict[str, object]]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    public_address: Mapped[str | None] = mapped_column(String(240))
    active: Mapped[bool] = mapped_column(server_default="true")
    version: Mapped[int] = mapped_column(server_default="1")


class BusinessResource(CreatedAt, Base):
    __tablename__ = "business_resources"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "branch_id"], ["business_branches.tenant_id", "business_branches.id"]),
        UniqueConstraint("tenant_id", "branch_id", "name_key", name="uq_business_resource_name"),
        UniqueConstraint("tenant_id", "branch_id", "id", name="uq_business_resource_assignment"),
        CheckConstraint("length(trim(name)) > 0 AND length(trim(name_key)) > 0 AND length(trim(kind)) > 0",
                        name="ck_business_resource_values"),
        CheckConstraint("version > 0", name="ck_business_resource_version"),
        Index("ix_business_resources_tenant_id", "tenant_id", "id"),
        Index("ix_business_resources_branch_id", "tenant_id", "branch_id", "id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column()
    branch_id: Mapped[UUID] = mapped_column()
    name: Mapped[str] = mapped_column(String(120))
    name_key: Mapped[str] = mapped_column(String(360))
    kind: Mapped[str] = mapped_column(String(60))
    active: Mapped[bool] = mapped_column(server_default="true")
    version: Mapped[int] = mapped_column(server_default="1")


class AppointmentWaitlist(CreatedAt, Base):
    __tablename__ = "appointment_waitlist"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
        CheckConstraint("status IN ('waiting', 'cancelled', 'fulfilled')", name="ck_appointment_waitlist_status"),
        UniqueConstraint("tenant_id", "id", "service_id", "customer_id", name="uq_appointment_waitlist_offer_identity"),
        CheckConstraint("version > 0", name="ck_appointment_waitlist_version"),
        CheckConstraint("(status = 'cancelled') = (cancelled_at IS NOT NULL)",
                        name="ck_appointment_waitlist_cancelled"),
        Index("uq_appointment_waitlist_active", "customer_id", "service_id", "day", unique=True,
              postgresql_where=text("status = 'waiting'")),
        Index("ix_appointment_waitlist_customer", "customer_id", "created_at", "id"),
        Index("ix_appointment_waitlist_service_day", "tenant_id", "service_id", "day", "status", "created_at", "id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column()
    service_id: Mapped[UUID] = mapped_column()
    customer_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    day: Mapped[date] = mapped_column()
    status: Mapped[str] = mapped_column(String(16), server_default="waiting")
    version: Mapped[int] = mapped_column(server_default="1")
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AppointmentOffer(CreatedAt, Base):
    __tablename__ = "appointment_offers"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "slot_id", "service_id"],
                             ["schedule_slots.tenant_id", "schedule_slots.id", "schedule_slots.service_id"]),
        ForeignKeyConstraint(["tenant_id", "waitlist_id", "service_id", "customer_id"],
                             ["appointment_waitlist.tenant_id", "appointment_waitlist.id",
                              "appointment_waitlist.service_id", "appointment_waitlist.customer_id"]),
        ForeignKeyConstraint(["tenant_id", "created_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        ForeignKeyConstraint(["tenant_id", "slot_id", "customer_id", "booking_id"],
                             ["schedule_bookings.tenant_id", "schedule_bookings.slot_id",
                              "schedule_bookings.customer_id", "schedule_bookings.id"]),
        UniqueConstraint("tenant_id", "created_by", "request_digest", name="uq_appointment_offer_request"),
        UniqueConstraint("tenant_id", "slot_id", "waitlist_id", name="uq_appointment_offer_attempt"),
        UniqueConstraint("booking_id", name="uq_appointment_offer_booking"),
        CheckConstraint("status IN ('offered', 'accepted', 'declined', 'revoked', 'expired')",
                        name="ck_appointment_offer_status"),
        CheckConstraint("version > 0 AND expires_at > created_at", name="ck_appointment_offer_validity"),
        CheckConstraint("(status = 'accepted') = (booking_id IS NOT NULL)", name="ck_appointment_offer_booking"),
        Index("uq_appointment_offer_slot_hold", "tenant_id", "slot_id", unique=True,
              postgresql_where=text("status = 'offered'")),
        Index("uq_appointment_offer_waitlist_hold", "tenant_id", "waitlist_id", unique=True,
              postgresql_where=text("status = 'offered'")),
        Index("ix_appointment_offers_customer", "customer_id", "created_at", "id"),
        Index("ix_appointment_offers_history", "tenant_id", "created_at", "id"),
        Index("ix_appointment_offers_service", "tenant_id", "service_id", "status"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column()
    slot_id: Mapped[UUID] = mapped_column()
    service_id: Mapped[UUID] = mapped_column()
    waitlist_id: Mapped[UUID] = mapped_column()
    customer_id: Mapped[UUID] = mapped_column()
    created_by: Mapped[UUID] = mapped_column()
    request_digest: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), server_default="offered")
    version: Mapped[int] = mapped_column(server_default="1")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    booking_id: Mapped[UUID | None] = mapped_column()
    auto_reoffer: Mapped[bool] = mapped_column(server_default=text("false"))


class Professional(CreatedAt, Base):
    __tablename__ = "schedule_professionals"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_professional_tenant_id"),
        CheckConstraint("length(trim(name)) > 0", name="ck_professional_name"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    name: Mapped[str] = mapped_column(String(120))
    specialty: Mapped[str] = mapped_column(String(120))
    active: Mapped[bool] = mapped_column(server_default="true")


class ProfessionalVerificationRequest(CreatedAt, Base):
    __tablename__ = "test_professional_verification_requests"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "professional_id"], ["schedule_professionals.tenant_id", "schedule_professionals.id"],
            name="fk_test_prof_verif_professional",
        ),
        ForeignKeyConstraint(
            ["tenant_id", "requested_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"],
            name="fk_test_prof_verif_owner",
        ),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    professional_id: Mapped[UUID] = mapped_column(primary_key=True)
    requested_by: Mapped[UUID] = mapped_column()
    name: Mapped[str] = mapped_column(String(120))
    specialty: Mapped[str] = mapped_column(String(120))


class ProfessionalVerificationEvidence(CreatedAt, Base):
    __tablename__ = "test_professional_verification_evidence"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "professional_id"],
            ["test_professional_verification_requests.tenant_id",
             "test_professional_verification_requests.professional_id"],
            name="fk_test_prof_evidence_request",
        ),
        CheckConstraint("registry_reference ~ '^TEST-[A-Z0-9]{8}$'", name="ck_test_prof_evidence_reference"),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    professional_id: Mapped[UUID] = mapped_column(primary_key=True)
    registry_reference: Mapped[str] = mapped_column(String(13))

class ProfessionalVerificationDecision(CreatedAt, Base):
    __tablename__ = "test_professional_verification_decisions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "professional_id"],
            ["test_professional_verification_evidence.tenant_id",
             "test_professional_verification_evidence.professional_id"],
            name="fk_test_prof_decision_evidence",
        ),
        CheckConstraint(
            "(decision = 'approved' AND reason = 'details_confirmed') OR "
            "(decision = 'rejected' AND reason IN ('details_mismatch', 'insufficient_evidence'))",
            name="ck_test_prof_decision_reason",
        ),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    professional_id: Mapped[UUID] = mapped_column(primary_key=True)
    reviewed_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    decision: Mapped[str] = mapped_column(String(8))
    reason: Mapped[str] = mapped_column(String(24))


class AppointmentClosure(Base):
    __tablename__ = "appointment_closures"
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    day: Mapped[date] = mapped_column(primary_key=True)


class ScheduleSlot(CreatedAt, Base):
    __tablename__ = "schedule_slots"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_slot_tenant_id"),
        UniqueConstraint("tenant_id", "id", "service_id", name="uq_schedule_slot_offer_identity"),
        ForeignKeyConstraint(["tenant_id", "professional_id"],
                             ["schedule_professionals.tenant_id", "schedule_professionals.id"]),
        ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
        CheckConstraint("ends_at > starts_at", name="ck_slot_interval"),
        CheckConstraint("duration_min > 0 AND buffer_min >= 0", name="ck_slot_duration"),
        CheckConstraint("allocation IN ('appointment', 'walk_in', 'recovery')", name="ck_slot_allocation"),
        Index("ix_slot_provider_start", "tenant_id", "professional_id", "starts_at"),
        Index("ix_slot_tenant_day", "tenant_id", "starts_at", "id"),
        Index("ix_slot_resource_start", "tenant_id", "resource_id", "starts_at",
              postgresql_where=text("resource_id IS NOT NULL")),
        ForeignKeyConstraint(["tenant_id", "branch_id"], ["business_branches.tenant_id", "business_branches.id"],
                             name="fk_slot_branch"),
        ForeignKeyConstraint(["tenant_id", "branch_id", "resource_id"],
                             ["business_resources.tenant_id", "business_resources.branch_id", "business_resources.id"],
                             name="fk_slot_resource"),
        CheckConstraint("resource_id IS NULL OR branch_id IS NOT NULL", name="ck_slot_resource_branch"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    professional_id: Mapped[UUID] = mapped_column()
    service_id: Mapped[UUID] = mapped_column()
    branch_id: Mapped[UUID | None] = mapped_column()
    resource_id: Mapped[UUID | None] = mapped_column()
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    duration_min: Mapped[int] = mapped_column()
    buffer_min: Mapped[int] = mapped_column()
    allocation: Mapped[str] = mapped_column(String(16))
    published: Mapped[bool] = mapped_column(server_default="false")


class ScheduleBookingGroup(CreatedAt, Base):
    __tablename__ = "schedule_booking_groups"
    __table_args__ = (
        UniqueConstraint("tenant_id", "customer_id", "id", name="uq_booking_group_owner"),
        UniqueConstraint("customer_id", "idempotency_key", name="uq_booking_group_request"),
        Index("ix_booking_group_customer_history", "customer_id", "created_at", "id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    customer_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    idempotency_key: Mapped[str] = mapped_column(String(128))
    request_hash: Mapped[str] = mapped_column(String(64))
    receipt: Mapped[dict[str, object]] = mapped_column(JSONB)
    current_deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ScheduleBooking(CreatedAt, Base):
    __tablename__ = "schedule_bookings"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "slot_id"], ["schedule_slots.tenant_id", "schedule_slots.id"]),
        UniqueConstraint("tenant_id", "actor_id", "idempotency_key", name="uq_booking_request"),
        ForeignKeyConstraint(["customer_id", "dependent_id"], ["dependent_profiles.owner_id", "dependent_profiles.id"],
                             name="fk_booking_dependent_owner"),
        CheckConstraint("dependent_id IS NULL OR (customer_id IS NOT NULL AND source = 'self')",
                        name="ck_booking_dependent_customer"),
        ForeignKeyConstraint(["tenant_id", "customer_id", "group_id"],
                             ["schedule_booking_groups.tenant_id", "schedule_booking_groups.customer_id",
                              "schedule_booking_groups.id"], name="fk_booking_group_owner"),
        CheckConstraint(
            "(group_id IS NULL AND group_position IS NULL) OR "
            "(group_id IS NOT NULL AND group_position IS NOT NULL AND group_position BETWEEN 0 AND 4 "
            "AND customer_id IS NOT NULL AND source = 'self')", name="ck_booking_group_position"),
        Index("uq_booking_group_position", "group_id", "group_position", unique=True,
              postgresql_where=text("group_id IS NOT NULL")),
        UniqueConstraint("tenant_id", "slot_id", "customer_id", "id", name="uq_schedule_booking_offer_identity"),
        UniqueConstraint("tenant_id", "token_number", name="uq_booking_token"),
        ForeignKeyConstraint(["tenant_id", "live_queue_token_id"], ["live_queue_tokens.tenant_id", "live_queue_tokens.id"],
                             name="fk_booking_live_queue_token"),
        ForeignKeyConstraint(["tenant_id", "counter_id"], ["service_counters.tenant_id", "service_counters.id"],
                             name="fk_booking_service_counter"),
        UniqueConstraint("live_queue_token_id", name="uq_booking_live_queue_token"),
        CheckConstraint("(counter_id IS NULL) = (live_queue_token_id IS NULL)", name="ck_booking_dispatch_link"),
        Index("uq_booking_busy_counter", "tenant_id", "counter_id", unique=True,
              postgresql_where=text("counter_id IS NOT NULL AND status IN ('checked_in', 'serving')")),
        CheckConstraint("NOT call_held OR (live_queue_token_id IS NOT NULL AND status = 'checked_in')",
                        name="ck_booking_hold_requires_active_call"),
        CheckConstraint("NOT call_repeated OR live_queue_token_id IS NOT NULL",
                        name="ck_booking_repeat_requires_queue"),
        CheckConstraint("token_number > 0", name="ck_booking_token"),
        CheckConstraint("status IN ('confirmed', 'checked_in', 'serving', 'completed', 'cancelled', 'no_show', 'skipped')",
                        name="ck_booking_status"),
        CheckConstraint("version > 0", name="ck_booking_version"),
        CheckConstraint("source IN ('self', 'reception')", name="ck_booking_source"),
        Index("uq_booking_active_slot", "tenant_id", "slot_id", unique=True,
              postgresql_where=text("status NOT IN ('cancelled', 'no_show', 'skipped')")),
        Index("ix_booking_customer", "customer_id", "tenant_id"),
        Index("uq_booking_check_in_digest", "check_in_digest", unique=True,
              postgresql_where=text("check_in_digest IS NOT NULL")),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    slot_id: Mapped[UUID] = mapped_column()
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    customer_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    dependent_id: Mapped[UUID | None] = mapped_column()
    group_id: Mapped[UUID | None] = mapped_column()
    group_position: Mapped[int | None] = mapped_column()
    source: Mapped[str] = mapped_column(String(16))
    idempotency_key: Mapped[str] = mapped_column(String(128))
    request_hash: Mapped[str] = mapped_column(String(64))
    token_number: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(16), server_default="confirmed")
    live_queue_token_id: Mapped[UUID | None] = mapped_column()
    counter_id: Mapped[UUID | None] = mapped_column()
    call_held: Mapped[bool] = mapped_column(server_default=text("false"))
    call_repeated: Mapped[bool] = mapped_column(server_default=text("false"))
    deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    actual_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    actual_finish: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expected_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(server_default="1")
    check_in_digest: Mapped[str | None] = mapped_column(String(64))
    check_in_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    check_in_version: Mapped[int | None] = mapped_column()


class RescheduleProposal(CreatedAt, Base):
    __tablename__ = "reschedule_proposals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "original_slot_id", "customer_id", "booking_id"],
            ["schedule_bookings.tenant_id", "schedule_bookings.slot_id",
             "schedule_bookings.customer_id", "schedule_bookings.id"],
            name="fk_proposal_original_booking",
        ),
        ForeignKeyConstraint(
            ["tenant_id", "slot_id"], ["schedule_slots.tenant_id", "schedule_slots.id"],
            name="fk_proposal_replacement_slot",
        ),
        CheckConstraint("status IN ('pending', 'accepted', 'declined')", name="ck_proposal_status"),
        CheckConstraint("booking_version > 0", name="ck_proposal_booking_version"),
        Index("ix_proposals_customer_created", "customer_id", "created_at"),
        Index("ix_proposals_booking", "booking_id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column()
    booking_id: Mapped[UUID] = mapped_column()
    original_slot_id: Mapped[UUID] = mapped_column()
    customer_id: Mapped[UUID] = mapped_column()
    slot_id: Mapped[UUID] = mapped_column()
    booking_version: Mapped[int] = mapped_column()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), server_default="pending")


class ScheduleEvent(CreatedAt, Base):
    __tablename__ = "schedule_events"
    __table_args__ = (Index("ix_schedule_events_tenant_sequence", "tenant_id", "sequence", unique=True),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    booking_id: Mapped[UUID] = mapped_column(ForeignKey("schedule_bookings.id"))
    action: Mapped[str] = mapped_column(String(32))
    version: Mapped[int] = mapped_column()
    sequence: Mapped[int] = mapped_column(BigInteger, Identity())


class ScheduleCallReceipt(CreatedAt, Base):
    __tablename__ = "schedule_call_receipts"
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64))
    response: Mapped[dict[str, object]] = mapped_column(JSONB)


class RecurringSchedule(CreatedAt, Base):
    __tablename__ = "schedule_recurring_rules"
    __table_args__ = (
        UniqueConstraint("tenant_id", "professional_id", name="uq_recurring_professional"),
        ForeignKeyConstraint(["tenant_id", "professional_id"],
                             ["schedule_professionals.tenant_id", "schedule_professionals.id"]),
        ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
        Index("ix_recurring_due", "active", "next_refresh_at"),
        ForeignKeyConstraint(["tenant_id", "branch_id"], ["business_branches.tenant_id", "business_branches.id"],
                             name="fk_recurring_branch"),
        ForeignKeyConstraint(["tenant_id", "branch_id", "resource_id"],
                             ["business_resources.tenant_id", "business_resources.branch_id", "business_resources.id"],
                             name="fk_recurring_resource"),
        CheckConstraint("resource_id IS NULL OR branch_id IS NOT NULL", name="ck_recurring_resource_branch"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    professional_id: Mapped[UUID] = mapped_column()
    service_id: Mapped[UUID] = mapped_column()
    branch_id: Mapped[UUID | None] = mapped_column()
    resource_id: Mapped[UUID | None] = mapped_column()
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    stopped_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    policy: Mapped[dict[str, object]] = mapped_column(JSONB)
    active: Mapped[bool] = mapped_column(server_default="true")
    next_refresh_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created: Mapped[int] = mapped_column(server_default="0")
    existing: Mapped[int] = mapped_column(server_default="0")
    conflicts: Mapped[int] = mapped_column(server_default="0")
    skipped_days: Mapped[int] = mapped_column(server_default="0")


class StaffInvitation(CreatedAt, Base):
    __tablename__ = "staff_invitations"
    __table_args__ = (
        CheckConstraint("role IN ('manager', 'receptionist', 'counter_staff')", name="ck_staff_invite_role"),
        CheckConstraint("status IN ('pending', 'accepted', 'revoked')", name="ck_staff_invite_status"),
        Index("ix_staff_invite_identity", "identity_digest", "status", "expires_at"),
        Index("ix_staff_invite_tenant", "tenant_id", "status"),
        Index("uq_staff_invite_pending", "tenant_id", "identity_digest", unique=True,
              postgresql_where=text("status = 'pending'")),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    identity_digest: Mapped[str] = mapped_column(String(64))
    role: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), server_default="pending")
    invited_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class WorkspaceAudit(CreatedAt, Base):
    __tablename__ = "workspace_audit"
    __table_args__ = (
        Index("ix_workspace_audit_tenant_created", "tenant_id", "created_at", "id"),
        Index("ix_workspace_audit_disruption_proposals", "tenant_id", text("(detail ->> 'incident_id')"),
              "created_at", "id", postgresql_where=text("action = 'reschedule_proposal_issued'")),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(48))
    subject_id: Mapped[UUID] = mapped_column()
    detail: Mapped[dict[str, object]] = mapped_column(JSONB)


class BusinessProfile(Base):
    __tablename__ = "business_profiles"
    __table_args__ = (CheckConstraint("jsonb_typeof(opening_hours) = 'array'", name="ck_business_profile_hours_array"),)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    description: Mapped[str] = mapped_column(String(1000))
    locality: Mapped[str] = mapped_column(String(200))
    opening_hours: Mapped[list[dict[str, object]]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))


class FavoriteBusiness(CreatedAt, Base):
    __tablename__ = "favorite_businesses"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)


class VerifiedRating(CreatedAt, Base):
    __tablename__ = "verified_ratings"
    __table_args__ = (
        CheckConstraint("stars BETWEEN 1 AND 5", name="ck_verified_rating_stars"),
        Index("ix_verified_rating_tenant", "tenant_id"),
        UniqueConstraint("review_ref", name="uq_verified_rating_review_ref"),
        CheckConstraint("review_version > 0", name="ck_verified_rating_version"),
    )
    booking_id: Mapped[UUID] = mapped_column(ForeignKey("schedule_bookings.id"), primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    stars: Mapped[int] = mapped_column()
    review_ref: Mapped[UUID] = mapped_column(server_default=func.gen_random_uuid())
    hidden: Mapped[bool] = mapped_column(server_default=false())
    review_version: Mapped[int] = mapped_column(BigInteger, server_default="1")


class RatingTestReviewer(Base):
    __tablename__ = "rating_test_reviewers"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)


class RatingModerationEvent(CreatedAt, Base):
    __tablename__ = "rating_test_moderation_events"
    review_ref: Mapped[UUID] = mapped_column(ForeignKey("verified_ratings.review_ref"), primary_key=True)
    version: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    hidden: Mapped[bool] = mapped_column()
    reason: Mapped[str] = mapped_column(String(32))


class ServiceCounter(CreatedAt, Base):
    __tablename__ = "service_counters"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_counter_tenant_id"),
        UniqueConstraint("tenant_id", "name_key", name="uq_counter_tenant_name"),
        ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
        CheckConstraint("length(trim(name)) > 0", name="ck_counter_name"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    service_id: Mapped[UUID] = mapped_column()
    name: Mapped[str] = mapped_column(String(60))
    name_key: Mapped[str] = mapped_column(String(180))


class CounterAssignment(CreatedAt, Base):
    __tablename__ = "counter_assignments"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "counter_id"], ["service_counters.tenant_id", "service_counters.id"]),
        ForeignKeyConstraint(["tenant_id", "user_id"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        Index("ix_counter_assignments_tenant_staff", "tenant_id", "user_id"),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    counter_id: Mapped[UUID] = mapped_column(primary_key=True)
    user_id: Mapped[UUID] = mapped_column(primary_key=True)


class LiveQueueSession(CreatedAt, Base):
    __tablename__ = "live_queue_sessions"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_live_queue_session_tenant_id"),
        ForeignKeyConstraint(["tenant_id", "service_id"], ["services.tenant_id", "services.id"]),
        CheckConstraint("status IN ('open', 'paused', 'closed')", name="ck_live_queue_session_status"),
        CheckConstraint("version > 0", name="ck_live_queue_session_version"),
        CheckConstraint("(status = 'closed') = (closed_at IS NOT NULL)", name="ck_live_queue_session_closed_at"),
        Index("uq_live_queue_session_active_service", "tenant_id", "service_id", unique=True,
              postgresql_where=text("status IN ('open', 'paused')")),
        Index("ix_live_queue_sessions_tenant_day", "tenant_id", "business_date", "id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    service_id: Mapped[UUID] = mapped_column()
    business_date: Mapped[date] = mapped_column()
    status: Mapped[str] = mapped_column(String(16), server_default="open")
    version: Mapped[int] = mapped_column(server_default="1")
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WaitingRoomGrant(Base):
    __tablename__ = "waiting_room_grants"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "session_id"], ["live_queue_sessions.tenant_id", "live_queue_sessions.id"]),
        UniqueConstraint("key_digest", name="uq_waiting_room_key_digest"),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    session_id: Mapped[UUID] = mapped_column(primary_key=True)
    key_digest: Mapped[str] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class KioskGrant(Base):
    __tablename__ = "kiosk_grants"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "session_id"], ["live_queue_sessions.tenant_id", "live_queue_sessions.id"]),
        ForeignKeyConstraint(["tenant_id", "enabled_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        UniqueConstraint("key_digest", name="uq_kiosk_grant_digest"),
        CheckConstraint("issued_count >= 0 AND issued_count <= 100", name="ck_kiosk_issued_count"),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    session_id: Mapped[UUID] = mapped_column(primary_key=True)
    enabled_by: Mapped[UUID] = mapped_column()
    key_digest: Mapped[str] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    issued_count: Mapped[int] = mapped_column(server_default="0")


class KioskReceipt(Base):
    __tablename__ = "kiosk_receipts"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "session_id"], ["kiosk_grants.tenant_id", "kiosk_grants.session_id"]),
        CheckConstraint("token_number > 0", name="ck_kiosk_receipt_token"),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    session_id: Mapped[UUID] = mapped_column(primary_key=True)
    request_digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    token_number: Mapped[int] = mapped_column(BigInteger)


class WalkInRejoinPolicy(Base):
    __tablename__ = "walk_in_rejoin_policies"
    __table_args__ = (
        CheckConstraint("window_minutes IS NULL OR window_minutes = 0 OR window_minutes BETWEEN 5 AND 120",
                        name="ck_walk_in_rejoin_window"),
        CheckConstraint("version >= 1", name="ck_walk_in_rejoin_version"),
    )

    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True)
    window_minutes: Mapped[int | None] = mapped_column()
    version: Mapped[int] = mapped_column()


class LiveQueueToken(CreatedAt, Base):
    __tablename__ = "live_queue_tokens"
    __table_args__ = (
        ForeignKeyConstraint(["tenant_id", "session_id"], ["live_queue_sessions.tenant_id", "live_queue_sessions.id"]),
        ForeignKeyConstraint(["tenant_id", "issued_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        UniqueConstraint("tenant_id", "token_number", name="uq_live_queue_token_number"),
        UniqueConstraint("ticket_reference_digest", name="uq_live_queue_ticket_reference"),
        UniqueConstraint("tenant_id", "session_id", "issued_by", "idempotency_key", name="uq_live_queue_issue_request"),
        UniqueConstraint("tenant_id", "id", name="uq_live_queue_token_tenant_id"),
        CheckConstraint("status IN ('waiting', 'called', 'cancelled', 'skipped')", name="ck_live_queue_token_status"),
        CheckConstraint("version > 0 AND token_number > 0 AND queue_order >= token_number",
                        name="ck_live_queue_token_positive"),
        CheckConstraint("(status = 'cancelled') = (cancelled_at IS NOT NULL)", name="ck_live_queue_token_cancelled_at"),
        Index("ix_live_queue_token_waiting", "tenant_id", "session_id", "queue_order", "token_number",
              postgresql_where=text("status = 'waiting'")),
        CheckConstraint("NOT priority_pending OR status = 'waiting'", name="ck_live_queue_pending_priority"),
        Index("uq_live_queue_pending_priority", "tenant_id", "session_id", unique=True,
              postgresql_where=text("priority_pending")),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column()
    session_id: Mapped[UUID] = mapped_column()
    issued_by: Mapped[UUID] = mapped_column()
    token_number: Mapped[int] = mapped_column(BigInteger)
    queue_order: Mapped[int] = mapped_column(BigInteger)
    idempotency_key: Mapped[str] = mapped_column(String(128))
    ticket_reference_digest: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), server_default="waiting")
    version: Mapped[int] = mapped_column(server_default="1")
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    skipped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rejoined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    priority_pending: Mapped[bool] = mapped_column(server_default=false())
    priority_bypassed: Mapped[bool] = mapped_column(server_default=false())


class BusinessMedia(CreatedAt, Base):
    __tablename__ = "business_media"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "uploaded_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"],
        ),
        UniqueConstraint("object_id", name="uq_business_media_object_id"),
        UniqueConstraint("tenant_id", "id", name="uq_business_media_tenant_id"),
        Index("ix_business_media_tenant_created", "tenant_id", "created_at", "id"),
        CheckConstraint("object_id ~ '^[a-f0-9]{48}$'", name="ck_business_media_object"),
        CheckConstraint("content_type IN ('image/jpeg', 'image/png')", name="ck_business_media_type"),
        CheckConstraint("purpose IN ('cover', 'gallery')", name="ck_business_media_purpose"),
        CheckConstraint("byte_count BETWEEN 1 AND 2097152", name="ck_business_media_size"),
        CheckConstraint(
            "(status = 'receiving' AND received_at IS NULL AND source_sha256 IS NULL) OR "
            "(status IN ('quarantined', 'withdrawn') AND received_at IS NOT NULL AND source_sha256 IS NOT NULL "
            "AND source_sha256 ~ '^[a-f0-9]{64}$')",
            name="ck_business_media_state",
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column()
    uploaded_by: Mapped[UUID] = mapped_column()
    object_id: Mapped[str] = mapped_column(String(48))
    content_type: Mapped[str] = mapped_column(String(16))
    purpose: Mapped[str] = mapped_column(String(12))
    byte_count: Mapped[int] = mapped_column()
    status: Mapped[str] = mapped_column(String(16))
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    source_sha256: Mapped[str | None] = mapped_column(String(64))


class BusinessTestMediaPurge(Base):
    __tablename__ = "business_test_media_purges"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "media_id"], ["business_media.tenant_id", "business_media.id"],
            name="fk_test_media_purge_original",
        ),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    media_id: Mapped[UUID] = mapped_column(primary_key=True)
    source_root: Mapped[str] = mapped_column(String(90))
    output_root: Mapped[str] = mapped_column(String(90))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class BusinessMediaRate(Base):
    __tablename__ = "business_media_rate"
    __table_args__ = (
        CheckConstraint("attempts BETWEEN 1 AND 12", name="ck_business_media_rate_attempts"),
    )
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column()


class BusinessMediaProcessing(Base):
    __tablename__ = "business_media_processing"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "media_id"], ["business_media.tenant_id", "business_media.id"],
            name="fk_media_processing_tenant_original",
        ),
        UniqueConstraint("artifact_object_id", name="uq_media_processing_artifact"),
        UniqueConstraint("tenant_id", "media_id", "claim_id", name="uq_media_processing_receipt"),
        CheckConstraint("artifact_object_id ~ '^[a-f0-9]{48}$'", name="ck_media_processing_object"),
        CheckConstraint("charged_bytes BETWEEN 0 AND 4194304", name="ck_media_processing_size"),
        CheckConstraint(
            "(state = 'processing' AND charged_bytes = 4194304 AND completed_at IS NULL "
            "AND failure_reason IS NULL AND artifact_sha256 IS NULL) OR "
            "(state = 'ready' AND charged_bytes > 0 AND completed_at IS NOT NULL "
            "AND failure_reason IS NULL AND artifact_sha256 IS NOT NULL "
            "AND artifact_sha256 ~ '^[a-f0-9]{64}$') OR "
            "(state IN ('failed', 'rejected') AND completed_at IS NOT NULL AND artifact_sha256 IS NULL "
            "AND failure_reason IS NOT NULL AND ((state = 'rejected' AND failure_reason = 'malware_detected' "
            "AND charged_bytes = 0) OR (state = 'failed' AND ((failure_reason = 'storage_uncertain' "
            "AND charged_bytes = 4194304) OR (failure_reason IN ('scanner_unavailable', 'source_integrity', "
            "'image_rejected') AND charged_bytes = 0)))))",
            name="ck_media_processing_state",
        ),
    )
    media_id: Mapped[UUID] = mapped_column(primary_key=True)
    tenant_id: Mapped[UUID] = mapped_column()
    claim_id: Mapped[UUID] = mapped_column()
    state: Mapped[str] = mapped_column(String(16))
    charged_bytes: Mapped[int] = mapped_column()
    artifact_object_id: Mapped[str] = mapped_column(String(48))
    artifact_sha256: Mapped[str | None] = mapped_column(String(64))
    failure_reason: Mapped[str | None] = mapped_column(String(24))
    claimed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class BusinessMediaReview(Base):
    __tablename__ = "business_media_reviews"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "media_id", "claim_id"],
            ["business_media_processing.tenant_id", "business_media_processing.media_id",
             "business_media_processing.claim_id"],
            name="fk_media_review_receipt",
        ),
        ForeignKeyConstraint(["tenant_id", "reviewed_by"], ["tenant_memberships.tenant_id", "tenant_memberships.user_id"]),
        CheckConstraint(
            "(revision = 1 AND decision IN ('approve', 'reject')) OR (revision = 2 AND decision = 'revoke')",
            name="ck_media_review_decision",
        ),
        CheckConstraint("artifact_sha256 ~ '^[a-f0-9]{64}$'", name="ck_media_review_digest"),
    )
    tenant_id: Mapped[UUID] = mapped_column(primary_key=True)
    media_id: Mapped[UUID] = mapped_column(primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    claim_id: Mapped[UUID] = mapped_column()
    reviewed_by: Mapped[UUID] = mapped_column()
    decision: Mapped[str] = mapped_column(String(8))
    artifact_sha256: Mapped[str] = mapped_column(String(64))
    reviewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class BusinessCoverPublication(Base):
    __tablename__ = "business_cover_publications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "media_id", "review_revision"],
            ["business_media_reviews.tenant_id", "business_media_reviews.media_id",
             "business_media_reviews.revision"],
            name="fk_business_cover_review",
        ),
        CheckConstraint(
            "version > 0 AND ((media_id IS NULL AND review_revision IS NULL) OR "
            "(media_id IS NOT NULL AND review_revision IS NOT NULL AND review_revision = 1))",
            name="ck_business_cover_publication_pointer",
        ),
    )
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    version: Mapped[int] = mapped_column()
    media_id: Mapped[UUID | None] = mapped_column()
    review_revision: Mapped[int | None] = mapped_column()


class BusinessTestGallery(Base):
    __tablename__ = "business_test_galleries"
    __table_args__ = (CheckConstraint("version > 0", name="ck_business_test_gallery_version"),)

    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"), primary_key=True)
    version: Mapped[int] = mapped_column()


class BusinessTestGalleryItem(Base):
    __tablename__ = "business_test_gallery_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "media_id", "review_revision"],
            ["business_media_reviews.tenant_id", "business_media_reviews.media_id", "business_media_reviews.revision"],
            name="fk_test_gallery_item_review",
        ),
        UniqueConstraint("tenant_id", "media_id", name="uq_test_gallery_media"),
        CheckConstraint("position BETWEEN 0 AND 5 AND review_revision = 1", name="ck_test_gallery_item"),
    )

    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("business_test_galleries.tenant_id"), primary_key=True)
    position: Mapped[int] = mapped_column(primary_key=True)
    media_id: Mapped[UUID] = mapped_column()
    review_revision: Mapped[int] = mapped_column()


class MobilePushRegistration(Base):
    __tablename__ = "mobile_push_registrations"
    session_id: Mapped[UUID] = mapped_column(ForeignKey("access_sessions.id", ondelete="CASCADE"), primary_key=True)
    address_digest: Mapped[str] = mapped_column(String(64), unique=True)
    address_ciphertext: Mapped[str] = mapped_column(String(384))
    enabled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class MobilePushAlert(Base):
    __tablename__ = "mobile_push_alerts"
    __table_args__ = (
        CheckConstraint("kind IN ('proposal', 'waitlist')", name="ck_mobile_push_kind"),
        Index("ix_mobile_push_unclaimed", "expires_at", postgresql_where=text("claimed_at IS NULL")),
    )
    session_id: Mapped[UUID] = mapped_column(
        ForeignKey("mobile_push_registrations.session_id", ondelete="CASCADE"), primary_key=True,
    )
    kind: Mapped[str] = mapped_column(String(10), primary_key=True)
    source_id: Mapped[UUID] = mapped_column(primary_key=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
