"""Real HTTP and PostgreSQL coverage using only synthetic MFA credentials."""

import base64
import hashlib
import hmac
import os
import secrets
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pyotp
import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from sqlalchemy.engine import Engine

from app.main import app
from app.models import AccessSession, Membership, Tenant, User
from app.privileged_mfa_adapter import SealedSeeds, TotpVerifier
from app.privileged_mfa_backup_codes import BackupCodes
from app.privileged_mfa_backup_store import backup_codes
from app.privileged_mfa_challenges import challenges
from app.privileged_mfa_enrollment_api import install_privileged_mfa_routes
from app.privileged_mfa_recovery_proofs import recovery_proofs
from app.privileged_mfa_store import PostgreSQLStepUpStore, factors, grants
from app.privileged_step_up import Action, Binding, StepUp, Transaction

BASE = "/api/v1/privileged-mfa"
FIXTURE_KEY = "58" * 32
FIXTURE_SESSION_KEY = "synthetic_session_test_key_not_for_use"
FIXTURE_IDENTITY_CODE = "178582"


class Setup:
    def __init__(self, engine: Engine, client: TestClient) -> None:
        self.engine, self.client = engine, client
        self.user, self.tenant, self.other_tenant = uuid4(), uuid4(), uuid4()
        self.identity = self.user.hex * 2
        self.token, self.other_token = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        self.session, self.other_session = uuid4(), uuid4()
        now = datetime.now(UTC)
        with engine.begin() as conn:
            conn.execute(sa.insert(User).values(
                id=self.user, identity_digest=self.identity, verified_at=now - timedelta(days=7),
            ))
            conn.execute(sa.insert(Tenant), [
                {"id": tenant, "name": "Synthetic", "slug": tenant.hex,
                 "timezone": "UTC", "category": "test"}
                for tenant in (self.tenant, self.other_tenant)
            ])
            conn.execute(sa.insert(Membership), [
                {"tenant_id": tenant, "user_id": self.user, "role": "owner"}
                for tenant in (self.tenant, self.other_tenant)
            ])
            conn.execute(sa.insert(AccessSession), [
                {"id": sid, "user_id": self.user, "expires_at": now + timedelta(minutes=10),
                 "token_digest": hmac.new(
                     FIXTURE_SESSION_KEY.encode(), f"session:{token}".encode(), hashlib.sha256
                 ).hexdigest()}
                for sid, token in [(self.session, self.token), (self.other_session, self.other_token)]
            ])
        self.headers = {"Authorization": "Bearer " + self.token, "X-Tenant-ID": str(self.tenant)}

    def challenge(self, purpose: str = "enroll") -> str:
        response = self.client.post(BASE + "/challenges", headers=self.headers, json={"purpose": purpose})
        assert response.status_code == 202
        return str(response.json()["challenge_id"])


@pytest.fixture
def setup(monkeypatch: pytest.MonkeyPatch) -> Iterator[Setup]:
    raw = os.environ.get("MFA_TEST_DATABASE_URL")
    if not raw:
        pytest.skip("Requires the dedicated local MFA PostgreSQL test cluster")
    url = sa.engine.make_url(raw)
    assert url.drivername == "postgresql+psycopg"
    assert url.host == "127.0.0.1" and url.port == 55463 and not url.query
    assert url.database == "winterfell_privileged_mfa_test"
    monkeypatch.setenv("DATABASE_URL", raw)
    monkeypatch.setenv("SMARTQUEUE_ENV", "test")
    monkeypatch.setenv("SMARTQUEUE_SECRET", FIXTURE_SESSION_KEY)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST", "true")
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", FIXTURE_KEY)
    monkeypatch.delenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", raising=False)
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_IDENTITY_CODE", FIXTURE_IDENTITY_CODE)
    monkeypatch.delenv("SMARTQUEUE_ENABLE_MOCK_OTP", raising=False)
    engine = sa.create_engine(url, hide_parameters=True)
    install_privileged_mfa_routes(app)
    try:
        with TestClient(app, base_url="https://winterfell.test") as client:
            yield Setup(engine, client)
    finally:
        engine.dispose()


def test_active_owner_requires_fresh_identity_and_authenticator_code(setup: Setup) -> None:
    s = setup
    challenge_id = s.challenge()
    code_payload = {"challenge_id": challenge_id, "code": FIXTURE_IDENTITY_CODE}
    assert s.client.post(BASE + "/confirm", headers=s.headers, json=code_payload).status_code == 401
    identity = s.client.post(BASE + "/identity", headers=s.headers, json=code_payload)
    assert identity.status_code == 200 and "no-store" in identity.headers["Cache-Control"]
    setup_key = identity.json()["setup_key"]
    assert s.client.post(BASE + "/identity", headers=s.headers, json=code_payload).status_code == 401
    totp = pyotp.TOTP(setup_key)
    bad = next(code for code in ("000000", "111111", "222222") if code not in {
        totp.now(), totp.at(datetime.now(UTC) - timedelta(seconds=30)),
    })
    assert s.client.post(BASE + "/confirm", headers=s.headers, json={
        **code_payload, "code": bad,
    }).status_code == 401
    with s.engine.connect() as conn:
        assert conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user)) is None
    confirm = s.client.post(BASE + "/confirm", headers=s.headers, json={
        **code_payload, "code": totp.now(),
    })
    assert confirm.status_code == 200 and confirm.json() == {"status": "enrolled"}
    assert s.client.post(BASE + "/confirm", headers=s.headers, json=code_payload).status_code == 401
    assert s.client.post(BASE + "/challenges", headers=s.headers, json={
        "purpose": "enroll",
    }).status_code == 409
    with s.engine.connect() as conn:
        encrypted, counter = conn.execute(sa.select(
            factors.c.sealed_payload, factors.c.last_counter,
        ).where(factors.c.user_id == s.user)).one()
        persisted = conn.execute(sa.select(
            challenges.c.pending_payload, challenges.c.totp_attempts,
        ).where(challenges.c.id == challenge_id)).one()
    assert encrypted.startswith(b"WF1") and base64.b32decode(setup_key) not in encrypted
    assert counter is not None and persisted == (None, 1)


def test_identity_proof_is_bound_to_actual_business_session_and_account_digest(setup: Setup) -> None:
    s = setup
    challenge_id = s.challenge()
    payload = {"challenge_id": challenge_id, "code": FIXTURE_IDENTITY_CODE}
    for headers in [
        {**s.headers, "X-Tenant-ID": str(s.other_tenant)},
        {**s.headers, "Authorization": "Bearer " + s.other_token},
    ]:
        assert s.client.post(BASE + "/identity", headers=headers, json=payload).status_code == 401
    assert s.client.post(BASE + "/identity", headers=s.headers, json={
        **payload, "identity": "claimed-by-client",
    }).status_code == 422
    with s.engine.begin() as conn:
        conn.execute(sa.update(User).where(User.id == s.user).values(identity_digest=uuid4().hex * 2))
    assert s.client.post(BASE + "/identity", headers=s.headers, json=payload).status_code == 401


def test_scoped_reverification_discloses_no_key_and_cannot_enroll(setup: Setup) -> None:
    s = setup
    payload = {"challenge_id": s.challenge("reverify"), "code": FIXTURE_IDENTITY_CODE}
    response = s.client.post(BASE + "/identity", headers=s.headers, json=payload)
    assert response.status_code == 200 and set(response.json()) == {"verified_until"}
    assert s.client.post(BASE + "/identity", headers=s.headers, json=payload).status_code == 401
    assert s.client.post(BASE + "/confirm", headers=s.headers, json=payload).status_code == 401


def test_attempt_limits_expiry_and_lost_owner_permission(setup: Setup) -> None:
    s = setup
    challenge_id = s.challenge()
    payload = {"challenge_id": challenge_id, "code": FIXTURE_IDENTITY_CODE}
    assert s.client.post(BASE + "/challenges", headers=s.headers, json={
        "purpose": "reverify",
    }).status_code == 429
    for _ in range(5):
        assert s.client.post(BASE + "/identity", headers=s.headers, json={
            **payload, "code": "000000",
        }).status_code == 401
    assert s.client.post(BASE + "/identity", headers=s.headers, json=payload).status_code == 401
    with s.engine.begin() as conn:
        conn.execute(sa.update(challenges).where(challenges.c.id == challenge_id).values(
            identity_attempts=0, created_at=sa.func.now() - timedelta(minutes=8),
            expires_at=sa.func.now() - timedelta(minutes=3),
        ))
    assert s.client.post(BASE + "/identity", headers=s.headers, json=payload).status_code == 401
    with s.engine.begin() as conn:
        conn.execute(sa.update(Membership).where(
            Membership.user_id == s.user, Membership.tenant_id == s.tenant,
        ).values(role="manager"))
    assert s.client.post(BASE + "/challenges", headers=s.headers, json={
        "purpose": "reverify",
    }).status_code == 403


def test_web_mutations_require_existing_origin_and_session_reference(setup: Setup) -> None:
    s = setup
    s.client.cookies.set("__Host-wf_session", s.token)
    headers = {
        "X-Tenant-ID": str(s.tenant), "X-Winterfell-Web": "1",
        "X-Winterfell-Session": str(s.session),
    }
    payload = {"purpose": "reverify"}
    assert s.client.post(BASE + "/challenges", headers={**headers, "Origin": "https://wrong.test"},
                         json=payload).status_code == 403
    valid = {**headers, "Origin": "https://winterfell.test"}
    assert s.client.post(BASE + "/challenges", headers={**valid, "X-Winterfell-Session": str(uuid4())},
                         json=payload).status_code == 401
    assert s.client.post(BASE + "/challenges", headers=valid, json=payload).status_code == 202


def test_configuration_fails_closed_without_delivery_key_and_in_production(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = setup
    monkeypatch.delenv("SMARTQUEUE_MFA_TEST_KEY")
    payload = {"purpose": "enroll"}
    first = s.client.post(BASE + "/challenges", headers=s.headers, json=payload)
    assert first.status_code == 503
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_KEY", FIXTURE_KEY)
    monkeypatch.setenv("SMARTQUEUE_ENV", "production")
    denied = s.client.post(BASE + "/challenges", headers=s.headers, json=payload)
    assert denied.status_code == 404


def test_concurrent_identity_submissions_return_setup_once(setup: Setup) -> None:
    s = setup
    payload = {"challenge_id": s.challenge(), "code": FIXTURE_IDENTITY_CODE}
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(
            lambda _: s.client.post(BASE + "/identity", headers=s.headers, json=payload),
            range(4),
        ))
    assert sorted(response.status_code for response in responses) == [200, 401, 401, 401]
    assert sum("setup_key" in response.json() for response in responses) == 1


def test_confirm_issues_backup_codes_once_after_enrollment(
    setup: Setup, monkeypatch: pytest.MonkeyPatch,
) -> None:
    s = setup
    key = "7d" * 32
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", key)
    challenge_id = s.challenge()
    verified = s.client.post(BASE + "/identity", headers=s.headers, json={
        "challenge_id": challenge_id, "code": FIXTURE_IDENTITY_CODE,
    })
    assert verified.status_code == 200 and "backup_codes" not in verified.json()
    proof = {"challenge_id": challenge_id, "code": pyotp.TOTP(verified.json()["setup_key"]).now()}
    invalid_scope = {**s.headers, "X-Tenant-ID": str(s.other_tenant)}
    denied = s.client.post(BASE + "/confirm", headers=invalid_scope, json=proof)
    assert denied.status_code == 401 and "backup_codes" not in denied.json()
    confirmed = s.client.post(BASE + "/confirm", headers=s.headers, json=proof)
    assert confirmed.status_code == 200 and "no-store" in confirmed.headers["Cache-Control"]
    displays = confirmed.json()["backup_codes"]
    assert len(set(displays)) == 8
    with s.engine.connect() as conn:
        version = conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user))
        persisted = set(conn.scalars(sa.select(backup_codes.c.digest).where(backup_codes.c.user_id == s.user)))
    assert all(isinstance(value, bytes) and len(value) == 32 for value in persisted)
    assert persisted == {BackupCodes(bytes.fromhex(key)).digest(s.user, version, code) for code in displays}
    replay = s.client.post(BASE + "/confirm", headers=s.headers, json=proof)
    assert replay.status_code == 401 and "backup_codes" not in replay.json()


def test_backup_code_configuration_rejects_factor_key_reuse(
    setup: Setup, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", FIXTURE_KEY.upper())
    response = setup.client.post(BASE + "/challenges", headers=setup.headers, json={"purpose": "enroll"})
    assert response.status_code == 503 and "no-store" in response.headers["Cache-Control"]


def test_recovery_proof_requires_identity_and_spends_only_one_backup_code(
    setup: Setup, monkeypatch: pytest.MonkeyPatch,
) -> None:
    s = setup
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", "7d" * 32)
    enrollment = s.challenge()
    identity = s.client.post(BASE + "/identity", headers=s.headers, json={
        "challenge_id": enrollment, "code": FIXTURE_IDENTITY_CODE,
    })
    assert identity.status_code == 200
    enrolled = s.client.post(BASE + "/confirm", headers=s.headers, json={
        "challenge_id": enrollment, "code": pyotp.TOTP(identity.json()["setup_key"]).now(),
    })
    assert enrolled.status_code == 200
    saved, unused = enrolled.json()["backup_codes"][:2]
    with s.engine.begin() as conn:
        # Advance synthetic timestamps past the enrollment cooldown, without changing application limits.
        conn.execute(sa.update(challenges).where(challenges.c.id == enrollment).values(
            created_at=datetime.now(UTC) - timedelta(seconds=31),
        ))
    challenge_id = s.challenge("reverify")
    assert s.client.post(BASE + "/replacement-setup", headers=s.headers, json={
        "challenge_id": challenge_id,
    }).status_code == 401
    attempt = {"challenge_id": challenge_id, "code": saved}
    assert s.client.post(BASE + "/recover-proof", headers=s.headers, json=attempt).status_code == 401
    assert s.client.post(BASE + "/identity", headers=s.headers, json={
        "challenge_id": challenge_id, "code": FIXTURE_IDENTITY_CODE,
    }).status_code == 200
    other_session = {**s.headers, "Authorization": "Bearer " + s.other_token}
    assert s.client.post(BASE + "/recover-proof", headers=other_session, json=attempt).status_code == 401
    assert s.client.post(BASE + "/recover-proof", headers=s.headers, json={
        **attempt, "code": "malformed",
    }).status_code == 401
    proof = s.client.post(BASE + "/recover-proof", headers=s.headers, json=attempt)
    assert proof.status_code == 200 and proof.json() == {"status": "replacement_authorized"}
    assert "no-store" in proof.headers["Cache-Control"] and "set-cookie" not in proof.headers
    assert s.client.post(BASE + "/recover-proof", headers=s.headers, json={
        **attempt, "code": unused,
    }).status_code == 401
    with s.engine.connect() as conn:
        assert conn.scalar(sa.select(sa.func.count()).select_from(backup_codes).where(
            backup_codes.c.user_id == s.user, backup_codes.c.used_at.is_not(None),
        )) == 1
    setup_request = {"challenge_id": challenge_id}
    assert s.client.post(BASE + "/replacement-setup", headers=other_session, json=setup_request).status_code == 401
    with s.engine.connect() as conn:
        before = conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user))
    pending = s.client.post(BASE + "/replacement-setup", headers=s.headers, json=setup_request)
    assert pending.status_code == 200 and "no-store" in pending.headers["Cache-Control"]
    assert "set-cookie" not in pending.headers
    data = pending.json()
    assert set(data) == {"setup_key", "algorithm", "digits", "period", "expires_at"}
    assert data["setup_key"] != identity.json()["setup_key"]
    expires = datetime.fromisoformat(data["expires_at"])
    with s.engine.connect() as conn:
        stored = conn.execute(sa.select(recovery_proofs).where(
            recovery_proofs.c.challenge_id == challenge_id,
        )).mappings().one()
        version = conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user))
    assert version == before and version != stored.pending_version
    assert expires == stored.pending_expires_at and expires <= stored.authorized_at + timedelta(minutes=2)
    assert base64.b32decode(data["setup_key"]) not in stored.pending_payload
    replay = s.client.post(BASE + "/replacement-setup", headers=s.headers, json=setup_request)
    assert replay.status_code == 401 and "setup_key" not in replay.json()
    denied = s.client.post(BASE + "/replacement-confirm", headers=s.headers, json={
        "challenge_id": challenge_id, "code": "not a code",
    })
    assert denied.status_code == 401
    with s.engine.connect() as conn:
        assert conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user)) == before
        assert conn.scalar(sa.select(recovery_proofs.c.confirm_attempts).where(
            recovery_proofs.c.challenge_id == challenge_id,
        )) == 1
    unrelated = Setup(s.engine, s.client)
    with s.engine.begin() as conn:
        conn.execute(sa.insert(grants).values(
            digest=secrets.token_bytes(32), user_id=s.user, tenant_id=s.tenant, session_id=s.session,
            action="manage_staff", mutation_digest="a" * 64, factor_version=before,
            expires_at=datetime.now(UTC) + timedelta(minutes=1),
        ))
    # Use synthetic parallel submissions to verify exactly one success.
    code = pyotp.TOTP(data["setup_key"]).now()

    def confirm(_index: int) -> int:
        return s.client.post(BASE + "/replacement-confirm", headers=s.headers, json={
            "challenge_id": challenge_id, "code": code,
        }).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(confirm, range(2))) == [200, 401]
    with s.engine.connect() as conn:
        assert conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user)) == stored.pending_version
        assert conn.scalar(sa.select(sa.func.count()).select_from(AccessSession).where(
            AccessSession.user_id == s.user,
        )) == 0
        assert conn.scalar(sa.select(sa.func.count()).select_from(backup_codes).where(
            backup_codes.c.user_id == s.user,
        )) == 0
        assert conn.scalar(sa.select(recovery_proofs.c.challenge_id).where(
            recovery_proofs.c.challenge_id == challenge_id,
        )) is None
        assert conn.scalar(sa.select(sa.func.count()).select_from(grants).where(grants.c.user_id == s.user)) == 0
        assert conn.scalar(sa.select(sa.func.count()).select_from(AccessSession).where(
            AccessSession.user_id == unrelated.user,
        )) == 2

    # Model the fresh owner sign-in in the dedicated fixture. The authenticator
    # should now work for a normal subsequent approval, not only persist a seed.
    fresh_session = uuid4()
    with s.engine.begin() as conn:
        counter = conn.scalar(sa.select(factors.c.last_counter).where(factors.c.user_id == s.user))
        assert counter is not None
        next_window = datetime.fromtimestamp((counter + 1) * 30, UTC)
        conn.execute(sa.insert(AccessSession).values(
            id=fresh_session, user_id=s.user, token_digest=fresh_session.hex * 2,
            expires_at=datetime.now(UTC) + timedelta(minutes=10),
        ))
    binding = Binding(s.user, fresh_session, s.tenant, Action.MANAGE_STAFF, "b" * 64)
    vault = SealedSeeds("test1", {"test1": bytes.fromhex(FIXTURE_KEY)})
    step_up = StepUp(PostgreSQLStepUpStore(s.engine), TotpVerifier(vault), b"g" * 32, lambda: next_window)
    approved = step_up.issue(binding, pyotp.TOTP(data["setup_key"]).at(next_window))
    assert approved is not None
    with s.engine.connect() as conn:
        assert conn.execute(sa.select(grants.c.session_id, grants.c.factor_version).where(
            grants.c.user_id == s.user,
        )).one() == (fresh_session, stored.pending_version)
    completed: list[Transaction] = []
    assert step_up.consume(binding, approved.token, completed.append)
    assert len(completed) == 1


def test_expired_recovery_preserves_sessions_until_fresh_recovery_confirms(
    setup: Setup, monkeypatch: pytest.MonkeyPatch,
) -> None:
    s = setup
    monkeypatch.setenv("SMARTQUEUE_MFA_TEST_BACKUP_KEY", "7d" * 32)
    enrollment = s.challenge()
    identity = s.client.post(BASE + "/identity", headers=s.headers, json={
        "challenge_id": enrollment, "code": FIXTURE_IDENTITY_CODE,
    })
    assert identity.status_code == 200
    enrolled = s.client.post(BASE + "/confirm", headers=s.headers, json={
        "challenge_id": enrollment, "code": pyotp.TOTP(identity.json()["setup_key"]).now(),
    })
    assert enrolled.status_code == 200
    with s.engine.begin() as conn:
        conn.execute(sa.update(challenges).where(challenges.c.id == enrollment).values(
            created_at=datetime.now(UTC) - timedelta(seconds=31),
        ))
        original_factor = conn.execute(sa.select(factors.c.version, factors.c.sealed_payload).where(
            factors.c.user_id == s.user,
        )).one()

    recovery = {"challenge_id": s.challenge("reverify")}
    assert s.client.post(BASE + "/identity", headers=s.headers, json={
        **recovery, "code": FIXTURE_IDENTITY_CODE,
    }).status_code == 200
    assert s.client.post(BASE + "/recover-proof", headers=s.headers, json={
        **recovery, "code": enrolled.json()["backup_codes"][0],
    }).status_code == 200
    replacement = s.client.post(BASE + "/replacement-setup", headers=s.headers, json=recovery)
    assert replacement.status_code == 200
    with s.engine.begin() as conn:
        # Let only the pending proof expire in the synthetic clock fixture;
        # the account, session, challenge and original factor stay active.
        now = conn.scalar(sa.select(sa.func.clock_timestamp()))
        conn.execute(sa.update(recovery_proofs).where(
            recovery_proofs.c.challenge_id == recovery["challenge_id"],
        ).values(authorized_at=now - timedelta(seconds=2), pending_expires_at=now - timedelta(seconds=1)))
    confirm = s.client.post(BASE + "/replacement-confirm", headers=s.headers, json={
        **recovery, "code": pyotp.TOTP(replacement.json()["setup_key"]).now(),
    })
    assert confirm.status_code == 401
    assert "no-store" in confirm.headers["Cache-Control"] and "set-cookie" not in confirm.headers
    with s.engine.connect() as conn:
        assert conn.execute(sa.select(factors.c.version, factors.c.sealed_payload).where(
            factors.c.user_id == s.user,
        )).one() == original_factor
        assert set(conn.scalars(sa.select(AccessSession.id).where(AccessSession.user_id == s.user))) == {
            s.session, s.other_session,
        }
        assert conn.scalar(sa.select(sa.func.count()).select_from(backup_codes).where(
            backup_codes.c.user_id == s.user, backup_codes.c.used_at.is_not(None),
        )) == 1

    with s.engine.begin() as conn:
        # Advance only the expired recovery's synthetic cooldown.
        conn.execute(sa.update(challenges).where(challenges.c.id == recovery["challenge_id"]).values(
            created_at=datetime.now(UTC) - timedelta(seconds=31),
        ))
    retry = {"challenge_id": s.challenge("reverify")}
    assert retry != recovery
    assert s.client.post(BASE + "/identity", headers=s.headers, json={
        **retry, "code": FIXTURE_IDENTITY_CODE,
    }).status_code == 200
    proof = s.client.post(BASE + "/recover-proof", headers=s.headers, json={
        **retry, "code": enrolled.json()["backup_codes"][1],
    })
    assert proof.status_code == 200 and proof.json() == {"status": "replacement_authorized"}
    fresh = s.client.post(BASE + "/replacement-setup", headers=s.headers, json=retry)
    assert fresh.status_code == 200
    assert fresh.json()["setup_key"] != replacement.json()["setup_key"]
    with s.engine.connect() as conn:
        assert conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user)) == original_factor.version
        assert set(conn.scalars(sa.select(AccessSession.id).where(AccessSession.user_id == s.user))) == {
            s.session, s.other_session,
        }
        assert conn.scalar(sa.select(sa.func.count()).select_from(backup_codes).where(
            backup_codes.c.user_id == s.user, backup_codes.c.used_at.is_not(None),
        )) == 2
        pending_version = conn.scalar(sa.select(recovery_proofs.c.pending_version).where(
            recovery_proofs.c.challenge_id == retry["challenge_id"],
        ))
    assert pending_version is not None and pending_version != original_factor.version
    confirmed = s.client.post(BASE + "/replacement-confirm", headers=s.headers, json={
        **retry, "code": pyotp.TOTP(fresh.json()["setup_key"]).now(),
    })
    assert confirmed.status_code == 200
    assert confirmed.json() == {"status": "replaced", "sign_in_required": True}
    assert "no-store" in confirmed.headers["Cache-Control"] and "set-cookie" not in confirmed.headers
    with s.engine.connect() as conn:
        assert conn.scalar(sa.select(factors.c.version).where(factors.c.user_id == s.user)) == pending_version
        assert list(conn.scalars(sa.select(AccessSession.id).where(AccessSession.user_id == s.user))) == []
