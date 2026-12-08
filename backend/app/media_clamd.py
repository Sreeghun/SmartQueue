"""Bounded ClamAV INSTREAM client for a private, isolated local scanning service."""

from __future__ import annotations

import re
import socket
import struct
import time
from dataclasses import dataclass

from .media_processing import MAX_PREVIEW_BYTES, ScanVerdict
from .media_quarantine import MAX_BYTES

_CHUNK_BYTES = 64 * 1024
_MAX_REPLY = 512
_FOUND = re.compile(rb"stream: [A-Za-z0-9_.()+-]{1,240} FOUND")


@dataclass(frozen=True)
class ClamdScanner:
    """Do not expose clamd's unauthenticated listener outside the worker namespace."""

    port: int = 3310
    timeout_seconds: float = 5.0

    def __post_init__(self) -> None:
        if type(self.port) is not int or not 1 <= self.port <= 65535:
            raise ValueError("Invalid local scanner port.")
        if not 0.05 <= self.timeout_seconds <= 30:
            raise ValueError("Invalid local scanner deadline.")

    def scan(self, data: bytes) -> ScanVerdict:
        if type(data) is not bytes or not 0 < len(data) <= max(MAX_BYTES, MAX_PREVIEW_BYTES):
            return ScanVerdict.UNKNOWN
        deadline = time.monotonic() + self.timeout_seconds

        def update_timeout(peer: socket.socket) -> None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError
            peer.settimeout(remaining)

        try:
            # Do not resolve a caller-supplied host or pass paths to the scanner.
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as peer:
                update_timeout(peer)
                peer.connect(("127.0.0.1", self.port))
                update_timeout(peer)
                peer.sendall(b"zINSTREAM\x00")
                for offset in range(0, len(data), _CHUNK_BYTES):
                    chunk = data[offset:offset + _CHUNK_BYTES]
                    update_timeout(peer)
                    peer.sendall(struct.pack(">I", len(chunk)) + chunk)
                update_timeout(peer)
                peer.sendall(b"\x00" * 4)

                reply = bytearray()
                while len(reply) <= _MAX_REPLY:
                    update_timeout(peer)
                    part = peer.recv(_MAX_REPLY + 1 - len(reply))
                    if not part:
                        return ScanVerdict.UNKNOWN
                    reply.extend(part)
                    if b"\x00" in reply:
                        if len(reply) > _MAX_REPLY or reply.count(0) != 1 or reply[-1] != 0:
                            return ScanVerdict.UNKNOWN
                        verdict = bytes(reply[:-1])
                        if verdict == b"stream: OK":
                            return ScanVerdict.CLEAN
                        if _FOUND.fullmatch(verdict):
                            return ScanVerdict.INFECTED
                        return ScanVerdict.UNKNOWN
        except OSError:
            return ScanVerdict.UNKNOWN
        return ScanVerdict.UNKNOWN
