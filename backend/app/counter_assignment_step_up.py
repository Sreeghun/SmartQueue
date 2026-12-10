"""Deployment-inactive authenticator gate for granting a counter assignment."""
import hashlib
import os
import re
from uuid import UUID

from sqlalchemy.engine import Engine

from .environment import runtime_environment
from .privileged_mfa_adapter import SealedSeeds, TotpVerifier
from .privileged_mfa_store import PostgreSQLStepUpStore
from .privileged_step_up import Action, Binding, StepUp

FLAG = "SMARTQUEUE_TEST_REQUIRE_COUNTER_ASSIGNMENT_STEP_UP"
_HEX_KEY = re.compile(r"[0-9a-fA-F]{64}")


def counter_assignment_step_up_enabled() -> bool:
    return FLAG in os.environ and os.environ[FLAG] != "false"


def counter_assignment_test_service(engine: Engine) -> StepUp:
    from .main import ApiError

    seed = os.environ.get("SMARTQUEUE_MFA_TEST_KEY", "")
    grant = os.environ.get("SMARTQUEUE_MFA_TEST_STAFF_GRANT_KEY", "")
    url = engine.url
    if (
        os.environ.get(FLAG) != "true" or runtime_environment() != "test"
        or url.host not in {"127.0.0.1", "::1"} or url.database != "smartqueue_test" or url.query
        or os.environ.get("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST") != "true"
        or not _HEX_KEY.fullmatch(seed) or not _HEX_KEY.fullmatch(grant) or seed.lower() == grant.lower()
    ):
        raise ApiError(503, "STAFF_STEP_UP_UNAVAILABLE", "Counter assignment approval is unavailable.")
    vault = SealedSeeds("test1", {"test1": bytes.fromhex(seed)})
    return StepUp(PostgreSQLStepUpStore(engine, exclusive_tenant=True), TotpVerifier(vault), bytes.fromhex(grant))


def counter_assignment_binding(user_id: UUID, session_id: UUID, tenant_id: UUID,
                               counter_id: UUID, member_id: UUID) -> Binding:
    # This category is owner-only. The operation domain separates assignments
    # from other staff grants; the two UUIDs are canonically encoded.
    target = hashlib.sha256(b"winterfell/staff/assign-counter/v1\x00" + counter_id.bytes + member_id.bytes).hexdigest()
    return Binding(user_id, session_id, tenant_id, Action.MANAGE_STAFF, target)
