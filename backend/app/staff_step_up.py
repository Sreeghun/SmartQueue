"""Explicit test-only authenticator enforcement for staff removal."""
import hashlib
import os
import re
from uuid import UUID

from sqlalchemy.engine import Engine

from .environment import runtime_environment
from .privileged_mfa_adapter import SealedSeeds, TotpVerifier
from .privileged_mfa_store import PostgreSQLStepUpStore
from .privileged_step_up import Action, Binding, StepUp

FLAG = "SMARTQUEUE_TEST_REQUIRE_STAFF_REVOKE_STEP_UP"
_HEX_KEY = re.compile(r"[0-9a-fA-F]{64}")


def staff_revoke_step_up_enabled() -> bool:
    return FLAG in os.environ and os.environ[FLAG] != "false"


def staff_revoke_test_service(engine: Engine) -> StepUp:
    from .main import ApiError

    url = engine.url
    if os.environ.get(FLAG) != "true" or runtime_environment() != "test" or (
        url.host not in {"127.0.0.1", "::1"} or url.database != "smartqueue_test" or url.query
        or os.environ.get("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST") != "true"
    ):
        raise ApiError(503, "STAFF_STEP_UP_UNAVAILABLE", "Staff approval is unavailable.")
    seed = os.environ.get("SMARTQUEUE_MFA_TEST_KEY", "")
    grant = os.environ.get("SMARTQUEUE_MFA_TEST_STAFF_GRANT_KEY", "")
    if not _HEX_KEY.fullmatch(seed) or not _HEX_KEY.fullmatch(grant) or seed.lower() == grant.lower():
        raise ApiError(503, "STAFF_STEP_UP_UNAVAILABLE", "Staff approval is unavailable.")
    vault = SealedSeeds("test1", {"test1": bytes.fromhex(seed)})
    return StepUp(PostgreSQLStepUpStore(engine, exclusive_tenant=True), TotpVerifier(vault), bytes.fromhex(grant))


def staff_revoke_binding(user_id: UUID, session_id: UUID, tenant_id: UUID, member_id: UUID) -> Binding:
    target = hashlib.sha256(b"winterfell/staff/revoke-member/v1\\x00" + member_id.bytes).hexdigest()
    return Binding(user_id, session_id, tenant_id, Action.MANAGE_STAFF, target)
