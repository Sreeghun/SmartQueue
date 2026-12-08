"""Internal backup-code generation and digests. No sign-in or recovery endpoint."""

import hmac
import re
import secrets
from dataclasses import dataclass, field
from uuid import UUID

BATCH_SIZE = 8
_CODE = re.compile(r"[0-9a-fA-F]{4}(?:-[0-9a-fA-F]{4}){7}", re.ASCII)
_DOMAIN = b"winterfell/mfa-recovery-code/v1\x00"


@dataclass(frozen=True, slots=True)
class BackupCode:
    display: str = field(repr=False)
    digest: bytes = field(repr=False)


class BackupCodes:
    """Use a dedicated, randomly generated key, separate from all other auth keys."""

    def __init__(self, key: bytes) -> None:
        if len(key) != 32:
            raise ValueError("Backup-code HMAC requires a dedicated 32-byte key")
        self._key = bytes(key)

    def digest(self, user_id: UUID, factor_version: UUID, code: str) -> bytes | None:
        if len(code) != 39 or _CODE.fullmatch(code) is None:
            return None
        raw = bytes.fromhex(code.replace("-", ""))
        return hmac.digest(self._key, _DOMAIN + user_id.bytes + factor_version.bytes + raw, "sha256")

    def issue(self, user_id: UUID, factor_version: UUID) -> tuple[BackupCode, ...]:
        batch: list[BackupCode] = []
        seen: set[bytes] = set()
        for _ in range(BATCH_SIZE):
            raw = secrets.token_hex(16).upper()
            display = "-".join(raw[index:index + 4] for index in range(0, 32, 4))
            digest = self.digest(user_id, factor_version, display)
            if digest is None or digest in seen:
                # Do not return a partial batch or retry a malfunctioning random source.
                raise RuntimeError("Could not create a complete backup-code batch")
            seen.add(digest)
            batch.append(BackupCode(display, digest))
        return tuple(batch)
