from datetime import UTC, datetime
from uuid import uuid4

import pytest

from app.privileged_mfa_adapter import InvalidFactor, SealedSeeds, TotpVerifier
from app.privileged_step_up import FactorState

# Public synthetic HMAC-SHA1 seed from RFC 6238 Appendix B, never a user seed.
RFC_SEED = b"12345678901234567890"


@pytest.mark.parametrize(
    ("timestamp", "rfc_code"),
    [
        (59, "94287082"),
        (1111111109, "07081804"),
        (1111111111, "14050471"),
        (1234567890, "89005924"),
        (2000000000, "69279037"),
        (20000000000, "65353130"),
    ],
)
def test_rfc_6238_vectors_as_six_digit_totp(timestamp: int, rfc_code: str) -> None:
    user, version = uuid4(), uuid4()
    vault = SealedSeeds("synthetic", {"synthetic": b"a" * 32})
    factor = FactorState(version, vault.seal(user, version, RFC_SEED))
    now = datetime.fromtimestamp(timestamp, UTC)
    assert TotpVerifier(vault).match_counter(user, factor, rfc_code[-6:], now) == timestamp // 30


def test_time_window_and_input_are_bounded() -> None:
    user, version = uuid4(), uuid4()
    vault = SealedSeeds("synthetic", {"synthetic": b"a" * 32})
    factor = FactorState(version, vault.seal(user, version, RFC_SEED))
    verifier = TotpVerifier(vault)
    assert verifier.match_counter(user, factor, "287082", datetime.fromtimestamp(60, UTC)) == 1
    for timestamp in [29, 90]:
        assert verifier.match_counter(user, factor, "287082", datetime.fromtimestamp(
            timestamp, UTC
        )) is None
    for code in ["２８７０８２", "94287082", "287082\n"]:
        assert verifier.match_counter(user, factor, code, datetime.fromtimestamp(59, UTC)) is None
    assert verifier.match_counter(user, factor, "287082", datetime(2026, 1, 1)) is None


def test_envelopes_are_randomized_and_bound_to_user_and_version() -> None:
    user, version = uuid4(), uuid4()
    vault = SealedSeeds("synthetic", {"synthetic": b"a" * 32})
    envelope = vault.seal(user, version, RFC_SEED)
    assert RFC_SEED not in envelope
    assert envelope != vault.seal(user, version, RFC_SEED)
    assert vault.open(user, version, envelope) == RFC_SEED
    for bad_user, bad_version in [(uuid4(), version), (user, uuid4())]:
        with pytest.raises(InvalidFactor, match="authentication failed") as error:
            vault.open(bad_user, bad_version, envelope)
        assert RFC_SEED.decode() not in str(error.value)
        assert TotpVerifier(vault).match_counter(
            bad_user, FactorState(bad_version, envelope), "287082", datetime.fromtimestamp(59, UTC)
        ) is None


def test_tamper_rejection_includes_header_nonce_and_ciphertext() -> None:
    user, version = uuid4(), uuid4()
    vault = SealedSeeds("a", {"a": b"x" * 32, "b": b"x" * 32})
    envelope = vault.seal(user, version, RFC_SEED)
    for tampered in [
        envelope[:-1],
        envelope + b"!",
        envelope[:4] + b"b" + envelope[5:],
        envelope[:5] + bytes([envelope[5] ^ 1]) + envelope[6:],
        envelope[:-1] + bytes([envelope[-1] ^ 1]),
    ]:
        with pytest.raises(InvalidFactor):
            vault.open(user, version, tampered)


def test_key_rotation_reads_existing_and_writes_active_key_only() -> None:
    user, version = uuid4(), uuid4()
    old = SealedSeeds("old", {"old": b"a" * 32})
    envelope = old.seal(user, version, RFC_SEED)
    rotating = SealedSeeds("new", {"old": b"a" * 32, "new": b"b" * 32})
    assert rotating.open(user, version, envelope) == RFC_SEED
    rewrapped = rotating.rewrap(user, version, envelope)
    new_only = SealedSeeds("new", {"new": b"b" * 32})
    with pytest.raises(InvalidFactor, match="key unavailable"):
        new_only.open(user, version, envelope)
    with pytest.raises(InvalidFactor, match="key unavailable"):
        old.open(user, version, rewrapped)
    assert new_only.open(user, version, rewrapped) == RFC_SEED


def test_malformed_keys_and_seed_do_not_fall_back() -> None:
    with pytest.raises(ValueError, match="Invalid MFA key identifier"):
        SealedSeeds("invalid space", {"invalid space": b"a" * 32})
    with pytest.raises(ValueError, match="32 random bytes"):
        SealedSeeds("short", {"short": b"test"})
    with pytest.raises(ValueError, match="active encryption key"):
        SealedSeeds("missing", {})
    with pytest.raises(InvalidFactor, match="seed size"):
        SealedSeeds("test", {"test": b"a" * 32}).seal(uuid4(), uuid4(), b"test")
