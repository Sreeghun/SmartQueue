from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, func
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
        CheckConstraint("length(trim(name)) > 0", name="ck_services_name"),
        Index("ix_services_tenant_id_id", "tenant_id", "id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("tenants.id"))
    name: Mapped[str] = mapped_column(String(160))
    duration_min: Mapped[int] = mapped_column()
    capacity: Mapped[int] = mapped_column()
    active: Mapped[bool] = mapped_column(server_default="true")
