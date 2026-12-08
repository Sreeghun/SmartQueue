"""Synthetic tests for PostgreSQL backup code lifecycle."""

import os
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
import sqlalchemy as sa
from sqlalchemy.engine import Engine

from app.models import User
from app.privileged_mfa_adapter import SealedSeeds
from app.privileged_mfa_backup_codes import BackupCodes
from app.privileged_mfa_backup_store import backup_codes, consume_code, replace_batch
from app.privileged_mfa_store import factors

KEY = bytes(range(32))


@pytest.fixture
def engine() -> Iterator[Engine]:
    url = os.environ.get("MFA_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Requires the dedicated local MFA PostgreSQL cluster")
    parsed = sa.engine.make_url(url)
    assert parsed.drivername == "postgresql+psycopg"
    assert parsed.host == "127.0.0.1" and parsed.port == 55463 and not parsed.query
    assert parsed.database == "winterfell_privileged_mfa_test"
    db = sa.create_engine(parsed, hide_parameters=True, pool_size=8)
    try:
        yield db
    finally:
        db.dispose()


def enrolled(engine: Engine) -> tuple[UUID, UUID]:
    user, version = uuid4(), uuid4()
    vault = SealedSeeds("synthetic", {"synthetic": KEY})
    with engine.begin() as connection:
        connection.execute(sa.insert(User).values(
            id=user, identity_digest=user.hex * 2, verified_at=datetime.now(UTC),
        ))
        connection.execute(sa.insert(factors).values(
            user_id=user, version=version, sealed_payload=vault.seal(user, version, bytes(range(20))),
        ))
    return user, version


def issue(user: UUID, version: UUID) -> list[bytes]:
    return [code.digest for code in BackupCodes(KEY).issue(user, version)]


def test_only_one_concurrent_redemption_and_no_plaintext(engine: Engine) -> None:
    account = enrolled(engine)
    issued = issue(*account)
    with engine.begin() as connection:
        assert replace_batch(connection, *account, issued)
        assert set(connection.execute(sa.select(backup_codes.c.digest).where(
            backup_codes.c.user_id == account[0],
        )).scalars()) == set(issued)

    def redeem(_: int) -> bool:
        with engine.begin() as connection:
            return consume_code(connection, *account, issued[0])

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(redeem, range(8))) == 1
    assert not redeem(0)
    with engine.begin() as connection, pytest.raises(ValueError, match="freshly generated"):
        replace_batch(connection, *account, issued)
    assert not redeem(0)


def test_batch_replacement_rollback_and_account_scope(engine: Engine) -> None:
    account, other = enrolled(engine), enrolled(engine)
    original, next_batch = issue(*account), issue(*account)
    with engine.begin() as connection:
        assert replace_batch(connection, *account, original)
        assert replace_batch(connection, *other, issue(*other))
        assert not consume_code(connection, *other, original[0])
    with pytest.raises(RuntimeError, match="effect failed"), engine.begin() as connection:
        assert consume_code(connection, *account, original[0])
        assert replace_batch(connection, *account, next_batch)
        raise RuntimeError("effect failed")
    with engine.begin() as connection:
        assert consume_code(connection, *account, original[0])
        assert not consume_code(connection, *account, next_batch[0])
        assert replace_batch(connection, *account, next_batch)
        assert not consume_code(connection, *account, original[1])
        assert consume_code(connection, *account, next_batch[0])


def test_disabled_missing_and_stale_versions_cannot_redeem(engine: Engine) -> None:
    account = enrolled(engine)
    user, version = account
    issued = issue(*account)
    with engine.begin() as connection:
        assert replace_batch(connection, *account, issued)
        assert not consume_code(connection, uuid4(), version, issued[0])
        assert not consume_code(connection, user, uuid4(), issued[0])
        assert not replace_batch(connection, user, uuid4(), issued)
        connection.execute(sa.update(factors).where(factors.c.user_id == user).values(
            disabled_at=datetime.now(UTC),
        ))
        assert not consume_code(connection, *account, issued[0])
        assert not replace_batch(connection, *account, issued)


def test_rejects_connections_without_transaction_or_parameter_hiding(engine: Engine) -> None:
    account = enrolled(engine)
    issued = issue(*account)
    with engine.connect() as connection, pytest.raises(ValueError, match="hidden parameters"):
        replace_batch(connection, *account, issued)
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        with connection.begin(), pytest.raises(ValueError, match="hidden parameters"):
            consume_code(connection, *account, issued[0])
    other = sa.create_engine(engine.url, hide_parameters=False)
    try:
        with other.begin() as connection, pytest.raises(ValueError, match="hidden parameters"):
            consume_code(connection, *account, issued[0])
    finally:
        other.dispose()
