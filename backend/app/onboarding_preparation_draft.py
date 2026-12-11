"""Durable non-financial draft rehearsal on a separate synthetic PostgreSQL DB.

Only an explicit, pre-provisioned account/request binding can open or edit the
draft. The test-only HTTP adapter reads and updates existing drafts without
opening new ones. Neither module can change onboarding or business state.
"""

import os
from dataclasses import dataclass
from enum import StrEnum
from uuid import UUID

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, Column, ForeignKeyConstraint, Integer, MetaData, Table, UniqueConstraint, Uuid,
    select, true, update,
)
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection, Engine, Row

DATABASE = "winterfell_onboarding_draft_test"
metadata = MetaData()
bindings = Table(
    "onboarding_preparation_test_bindings", metadata,
    Column("request_id", Uuid, primary_key=True),
    Column("account_id", Uuid, nullable=False),
    Column("active", Boolean, nullable=False, server_default=true()),
    UniqueConstraint("request_id", "account_id"),
)
drafts = Table(
    "onboarding_preparation_drafts", metadata,
    Column("request_id", Uuid, primary_key=True),
    Column("account_id", Uuid, nullable=False),
    Column("steps", Integer, nullable=False),
    Column("revision", BigInteger, nullable=False),
    ForeignKeyConstraint(["request_id", "account_id"], [bindings.c.request_id, bindings.c.account_id]),
    CheckConstraint("steps BETWEEN 0 AND 15"),
    CheckConstraint("revision > 0"),
)


class PreparationStep(StrEnum):
    BUSINESS_BASICS = "business_basics"
    OPERATING_HOURS = "operating_hours"
    SERVICES = "services"
    STAFF_SETUP = "staff_setup"


_STEPS = {step: 1 << index for index, step in enumerate(PreparationStep)}
MAX_REVISION = 2**63 - 1


@dataclass(frozen=True)
class DraftScope:
    """Server-owned identity of an authenticated account and selected request."""

    account_id: UUID
    request_id: UUID


@dataclass(frozen=True)
class PreparationDraft:
    completed_steps: tuple[PreparationStep, ...]
    revision: int


class DraftConflict(ValueError):
    """The expected revision no longer matches; reload before retrying."""


class DisposablePreparationDrafts:
    def __init__(self, engine: Engine):
        url = engine.url
        if (os.environ.get("SMARTQUEUE_ENV") != "test"
                or os.environ.get("SMARTQUEUE_ENABLE_ONBOARDING_DRAFT_TEST") != "true"
                or url.drivername != "postgresql+psycopg" or url.database != DATABASE
                or url.host not in {"127.0.0.1", "::1"} or url.query):
            raise ValueError("Preparation rehearsal requires explicit opt-in and its separate loopback test database")
        self._engine = engine

    @staticmethod
    def _scope_allowed(connection: Connection, scope: DraftScope) -> bool:
        return connection.scalar(select(bindings.c.active).where(
            bindings.c.account_id == scope.account_id, bindings.c.request_id == scope.request_id,
        ).with_for_update()) is True

    @staticmethod
    def _snapshot(row: Row[tuple[int, int]]) -> PreparationDraft:
        return PreparationDraft(tuple(step for step, bit in _STEPS.items() if row[0] & bit), row[1])

    @staticmethod
    def _read(connection: Connection, scope: DraftScope) -> PreparationDraft | None:
        row = connection.execute(select(drafts.c.steps, drafts.c.revision).where(
            drafts.c.request_id == scope.request_id, drafts.c.account_id == scope.account_id,
        )).one_or_none()
        return DisposablePreparationDrafts._snapshot(row) if row is not None else None

    def read(self, scope: DraftScope) -> PreparationDraft | None:
        """Return only the requested draft, without creating it."""
        with self._engine.begin() as connection:
            return self._read(connection, scope) if self._scope_allowed(connection, scope) else None

    def open(self, scope: DraftScope) -> PreparationDraft | None:
        """Initialize a bound request once, returning its unchanged draft on retry."""
        with self._engine.begin() as connection:
            if not self._scope_allowed(connection, scope):
                return None
            connection.execute(insert(drafts).values(request_id=scope.request_id, account_id=scope.account_id, steps=0, revision=1)
                               .on_conflict_do_nothing())
            return self._read(connection, scope)

    def save(
        self, scope: DraftScope, *, expected_revision: int, completed_steps: tuple[PreparationStep, ...],
    ) -> PreparationDraft | None:
        if (type(expected_revision) is not int or not 1 <= expected_revision < MAX_REVISION
                or len(completed_steps) > len(_STEPS)
                or any(not isinstance(step, PreparationStep) for step in completed_steps)
                or len(set(completed_steps)) != len(completed_steps)):
            raise ValueError("Supply a valid revision and distinct preparation checklist steps")
        flags = sum(_STEPS[step] for step in completed_steps)
        with self._engine.begin() as connection:
            if not self._scope_allowed(connection, scope):
                return None
            row = connection.execute(update(drafts).where(
                drafts.c.request_id == scope.request_id, drafts.c.account_id == scope.account_id, drafts.c.revision == expected_revision,
            ).values(steps=flags, revision=drafts.c.revision + 1).returning(drafts.c.steps, drafts.c.revision)).one_or_none()
            if row is not None:
                return self._snapshot(row)
            if self._read(connection, scope) is None:
                return None
            raise DraftConflict("Draft changed; reload before saving")
