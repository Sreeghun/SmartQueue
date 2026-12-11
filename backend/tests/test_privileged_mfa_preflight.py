import pytest

from app.privileged_mfa_preflight import validate_mfa_key_material

SEED_CURRENT = b"a" * 32
SEED_PREVIOUS = b"b" * 32
GRANT = b"c" * 32
RECOVERY = b"d" * 32


def test_independent_keys_allow_a_rotation_configuration() -> None:
    assert validate_mfa_key_material(
        "current", {"current": SEED_CURRENT, "previous": SEED_PREVIOUS},
        grant_key=GRANT, recovery_key=RECOVERY,
    ) is None


@pytest.mark.parametrize(("previous", "grant", "recovery"), [
    (SEED_CURRENT, GRANT, RECOVERY),
    (SEED_PREVIOUS, SEED_PREVIOUS, RECOVERY),
    (SEED_PREVIOUS, GRANT, SEED_CURRENT),
    (SEED_PREVIOUS, GRANT, GRANT),
])
def test_reused_material_is_rejected_without_logging_keys(
    previous: bytes, grant: bytes, recovery: bytes,
) -> None:
    with pytest.raises(ValueError, match="^Privileged MFA keys must use distinct material$"):
        validate_mfa_key_material(
            "current", {"current": SEED_CURRENT, "previous": previous},
            grant_key=grant, recovery_key=recovery,
        )


def test_missing_active_key_is_not_silently_replaced() -> None:
    with pytest.raises(ValueError, match="^MFA active encryption key is missing$"):
        validate_mfa_key_material(
            "current", {"previous": SEED_PREVIOUS}, grant_key=GRANT, recovery_key=RECOVERY,
        )


def test_short_recovery_key_is_rejected() -> None:
    with pytest.raises(ValueError, match="^Privileged MFA keys must be 32-byte values$"):
        validate_mfa_key_material(
            "current", {"current": SEED_CURRENT}, grant_key=GRANT, recovery_key=b"short",
        )
