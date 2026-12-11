"""Offline validation for separately provisioned privileged MFA keys.

This does not read environment variables or activate enrollment or enforcement.
"""

from collections.abc import Mapping

from app.privileged_mfa_adapter import SealedSeeds


def validate_mfa_key_material(
    active_seed_key_id: str,
    seed_keys: Mapping[str, bytes],
    *,
    grant_key: bytes,
    recovery_key: bytes,
) -> None:
    """Require distinct AES, grant and recovery key material, including rotation keys.

    Passing this check does not attest key provenance, randomness or readiness.
    Configuration errors never include key bytes or key identifiers.
    """
    all_keys = (*seed_keys.values(), grant_key, recovery_key)
    if any(not isinstance(key, bytes) or len(key) != 32 for key in all_keys):
        raise ValueError("Privileged MFA keys must be 32-byte values")
    if len(set(all_keys)) != len(all_keys):
        raise ValueError("Privileged MFA keys must use distinct material")
    SealedSeeds(active_seed_key_id, seed_keys)
