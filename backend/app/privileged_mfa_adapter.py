"""Opt-in cryptography adapters for the privileged step-up policy."""

from __future__ import annotations

import base64
import re
import secrets
from collections.abc import Mapping
from datetime import datetime
from uuid import UUID

import pyotp
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.privileged_step_up import FactorState

_KEY_ID = re.compile(rb"[A-Za-z0-9_-]{1,32}")
_FORMAT = b"WF1"
_SEED_BYTES = 20
_NONCE_BYTES = 12
_TAG_BYTES = 16
_STEP_SECONDS = 30
_EPOCH_SECONDS = 0


class InvalidFactor(ValueError):
    """A malformed or unauthenticated factor, without embedded credential details."""


class SealedSeeds:
    """AES-256-GCM envelope, bound to a user and immutable factor version."""

    def __init__(self, active_key_id: str, keys: Mapping[str, bytes]) -> None:
        self._keys: dict[bytes, AESGCM] = {}
        for key_id, key in keys.items():
            encoded = self._key_id(key_id)
            if len(key) != 32:
                raise ValueError("MFA encryption keys must contain 32 random bytes")
            self._keys[encoded] = AESGCM(key)
        self._active_id = self._key_id(active_key_id)
        if self._active_id not in self._keys:
            raise ValueError("MFA active encryption key is missing")

    @staticmethod
    def _key_id(key_id: str) -> bytes:
        encoded = key_id.encode("utf-8")
        if not _KEY_ID.fullmatch(encoded):
            raise ValueError("Invalid MFA key identifier")
        return encoded

    @staticmethod
    def _aad(header: bytes, user_id: UUID, factor_version: UUID) -> bytes:
        return b"winterfell/privileged-totp-seed\0" + header + user_id.bytes + factor_version.bytes

    def seal(self, user_id: UUID, factor_version: UUID, seed: bytes) -> bytes:
        if len(seed) != _SEED_BYTES:
            raise InvalidFactor("Invalid MFA factor seed size")
        header = _FORMAT + bytes([len(self._active_id)]) + self._active_id
        nonce = secrets.token_bytes(_NONCE_BYTES)
        ciphertext = self._keys[self._active_id].encrypt(
            nonce, seed, self._aad(header, user_id, factor_version)
        )
        return header + nonce + ciphertext

    def open(self, user_id: UUID, factor_version: UUID, envelope: bytes) -> bytes:
        if len(envelope) < 5 or not envelope.startswith(_FORMAT):
            raise InvalidFactor("Invalid MFA factor envelope")
        key_length = envelope[3]
        header_length = 4 + key_length
        if not 1 <= key_length <= 32 or len(envelope) != (
            header_length + _NONCE_BYTES + _SEED_BYTES + _TAG_BYTES
        ):
            raise InvalidFactor("Invalid MFA factor envelope")
        header = envelope[:header_length]
        key = self._keys.get(header[4:])
        if key is None:
            raise InvalidFactor("MFA factor key unavailable")
        nonce = envelope[header_length:header_length + _NONCE_BYTES]
        ciphertext = envelope[header_length + _NONCE_BYTES:]
        try:
            return key.decrypt(nonce, ciphertext, self._aad(header, user_id, factor_version))
        except InvalidTag:
            raise InvalidFactor("MFA factor authentication failed") from None

    def rewrap(self, user_id: UUID, factor_version: UUID, envelope: bytes) -> bytes:
        """Use under the account factor lock; retain the original version and replay state."""
        return self.seal(user_id, factor_version, self.open(user_id, factor_version, envelope))


class TotpVerifier:
    """Six-digit, 30-second TOTP; accepts current and at most one past time step."""

    def __init__(self, seeds: SealedSeeds) -> None:
        self._seeds = seeds

    def match_counter(
        self, user_id: UUID, factor: FactorState, code: str, now: datetime
    ) -> int | None:
        if not re.fullmatch(r"[0-9]{6}", code) or now.utcoffset() is None:
            return None
        timestamp = now.timestamp()
        if timestamp < _EPOCH_SECONDS:
            return None
        try:
            seed = self._seeds.open(user_id, factor.version, factor.sealed_payload)
        except InvalidFactor:
            return None
        totp = pyotp.TOTP(base64.b32encode(seed).decode("ascii"), digits=6, interval=_STEP_SECONDS)
        counter = totp.timecode(timestamp)
        matched = None
        if counter >= 1 and totp.verify(
            code, for_time=timestamp - _STEP_SECONDS, valid_window=0
        ):
            matched = counter - 1
        if totp.verify(code, for_time=timestamp, valid_window=0):
            matched = counter
        return matched
