"""Explicit bounded local business-photo processing. No routes or serving."""
from argparse import ArgumentParser
from collections import Counter
from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import secrets
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import Engine, create_engine, exists, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .media_clamd import ClamdScanner
from .media_pillow import PillowRasterDecoder
from .media_processing import (
    MAX_PREVIEW_BYTES,
    ImageFormat,
    MalwareDetected,
    MalwareScanner,
    ProcessingError,
    RasterDecoder,
    ScanVerdict,
    ScannerUnavailable,
    SourceIntegrityError,
    private_preview,
)
from .media_quarantine import MediaQuarantine, QuarantineError, QuarantinedMedia, QuotaReservation
from .models import BusinessMedia, BusinessMediaProcessing, Tenant

_SCANNER_PROBE = b"WINTERFELL local private media scanner readiness control."
_MAX_ARTIFACT_TOTAL = 256 * 1024 * 1024
_LOCK_KEY = int.from_bytes(sha256(b"winterfell:private-media-worker:artifact-cap:v1").digest()[:8],
                          "big", signed=True)
Outcome = Literal["ready", "rejected", "failed"]
Failure = Literal["malware_detected", "scanner_unavailable", "source_integrity", "image_rejected", "storage_uncertain"]


@dataclass(frozen=True)
class Claim:
    media_id: UUID
    tenant_id: UUID
    claim_id: UUID
    source: QuarantinedMedia
    source_sha256: str
    artifact_id: str


class NoWrites:
    def reserve(self, upper_bound: int) -> AbstractContextManager[QuotaReservation]:
        raise QuarantineError("The source store is read-only.")


@dataclass(frozen=True)
class ArtifactQuota:
    length: int

    def commit(self, actual_bytes: int) -> None:
        if actual_bytes != self.length:
            raise QuarantineError("The derivative size changed.")

    @contextmanager
    def reserve(self, upper_bound: int) -> Iterator[QuotaReservation]:
        if self.length != upper_bound or not 0 < upper_bound <= MAX_PREVIEW_BYTES:
            raise QuarantineError("No matching derivative reservation.")
        yield self


class PrivatePngStore(MediaQuarantine):
    _byte_ceiling = MAX_PREVIEW_BYTES


class MediaWorker:
    def __init__(self, engine: Engine, source: Path, destination: Path, *,
                 tenant_id: UUID, scanner: MalwareScanner, decoder: RasterDecoder) -> None:
        self._source = MediaQuarantine(source, NoWrites())
        self._destination = destination
        # Capture both directory identities before accepting jobs. Never let
        # a writable replacement directory become an output destination.
        self._output_anchor = PrivatePngStore(destination, NoWrites())
        raw_dir, out_dir = source.resolve(strict=True), destination.resolve(strict=True)
        if raw_dir.is_relative_to(out_dir) or out_dir.is_relative_to(raw_dir) or source.samefile(destination):
            raise ValueError("Use distinct, non-nested private directories.")
        self._engine = engine
        self._tenant_id = tenant_id
        self._scanner = scanner
        self._decoder = decoder

    def _claim(self) -> Claim | None:
        with Session(self._engine) as db:
            db.execute(text("SELECT pg_advisory_xact_lock(:lock_key)"), {"lock_key": _LOCK_KEY})
            used = db.scalar(select(func.coalesce(func.sum(BusinessMediaProcessing.charged_bytes), 0))) or 0
            if used + MAX_PREVIEW_BYTES > _MAX_ARTIFACT_TOTAL:
                return None
            taken = exists().where(BusinessMediaProcessing.media_id == BusinessMedia.id)
            row = db.scalar(select(BusinessMedia).join(Tenant, Tenant.id == BusinessMedia.tenant_id).where(
                Tenant.status == "active", BusinessMedia.tenant_id == self._tenant_id,
                BusinessMedia.status == "quarantined",
                BusinessMedia.source_sha256.is_not(None), ~taken,
            ).order_by(BusinessMedia.created_at, BusinessMedia.id).limit(1).with_for_update(
                of=BusinessMedia, skip_locked=True,
            ))
            if row is None or row.source_sha256 is None:
                return None
            alleged: ImageFormat = "png" if row.content_type == "image/png" else "jpeg"
            claim = Claim(row.id, row.tenant_id, uuid4(), QuarantinedMedia(row.object_id, alleged, row.byte_count),
                          row.source_sha256, secrets.token_hex(24))
            db.add(BusinessMediaProcessing(
                media_id=claim.media_id, tenant_id=claim.tenant_id, claim_id=claim.claim_id,
                state="processing", charged_bytes=MAX_PREVIEW_BYTES, artifact_object_id=claim.artifact_id,
                claimed_at=datetime.now(UTC),
            ))
            db.commit()
            return claim

    @staticmethod
    def _failure(row: BusinessMediaProcessing, reason: Failure) -> Outcome:
        outcome: Outcome = "rejected" if reason == "malware_detected" else "failed"
        row.state = outcome
        row.failure_reason = reason
        row.completed_at = datetime.now(UTC)
        if reason != "storage_uncertain":
            row.charged_bytes = 0
        return outcome

    def _finish(self, claim: Claim, result: bytes | Failure) -> Outcome:
        with Session(self._engine) as db:
            tenant = db.scalar(select(Tenant.id).where(
                Tenant.id == claim.tenant_id, Tenant.status == "active",
            ).with_for_update())
            media = db.scalar(select(BusinessMedia).where(
                BusinessMedia.id == claim.media_id, BusinessMedia.tenant_id == claim.tenant_id,
            ).with_for_update())
            row = db.scalar(select(BusinessMediaProcessing).where(
                BusinessMediaProcessing.media_id == claim.media_id,
                BusinessMediaProcessing.tenant_id == claim.tenant_id,
                BusinessMediaProcessing.claim_id == claim.claim_id,
                BusinessMediaProcessing.artifact_object_id == claim.artifact_id,
                BusinessMediaProcessing.state == "processing",
            ).with_for_update())
            if row is None:
                raise ProcessingError("The media processing claim is no longer current.")

            if tenant is None or media is None or media.status != "quarantined" or (
                media.source_sha256 != claim.source_sha256 or media.object_id != claim.source.object_id
                or media.byte_count != claim.source.byte_count
                or media.content_type != ("image/png" if claim.source.alleged_format == "png" else "image/jpeg")
            ):
                result = "source_integrity"
            if isinstance(result, str):
                outcome = self._failure(row, result)
            else:
                try:
                    store = PrivatePngStore(self._destination, ArtifactQuota(len(result)), max_bytes=len(result))
                    self._output_anchor._assert_root()
                    artifact = store.put(BytesIO(result), object_id=claim.artifact_id)
                    if artifact.alleged_format != "png" or artifact.byte_count != len(result):
                        raise QuarantineError("The derivative was not written as expected.")
                except (OSError, QuarantineError):
                    # Leave the full reservation charged if filesystem state is uncertain.
                    outcome = self._failure(row, "storage_uncertain")
                else:
                    row.artifact_sha256 = sha256(result).hexdigest()
                    row.state = "ready"
                    row.charged_bytes = artifact.byte_count
                    row.completed_at = datetime.now(UTC)
                    outcome = "ready"
            # If the final DB commit fails after writing, the original processing
            # reservation survives and the bytes remain private for reconciliation.
            db.commit()
            return outcome

    def drain(self, *, max_jobs: int = 1) -> Counter[Outcome]:
        if type(max_jobs) is not int or not 1 <= max_jobs <= 5:
            raise ValueError("Run between one and five private jobs.")
        outcomes: Counter[Outcome] = Counter()
        for _ in range(max_jobs):
            # A disconnected or replaced mount must not consume an unclaimed
            # upload or reserve quota. Keep the write-time identity guard too:
            # the mount can change while a scan is in progress.
            self._source._assert_root()
            self._output_anchor._assert_root()
            claim = self._claim()
            if claim is None:
                break
            result: bytes | Failure
            try:
                result = private_preview(self._source, claim.source, scanner=self._scanner,
                                         decoder=self._decoder, expected_sha256=claim.source_sha256)
            except SourceIntegrityError:
                result = "source_integrity"
            except MalwareDetected:
                result = "malware_detected"
            except ScannerUnavailable:
                result = "scanner_unavailable"
            except ProcessingError:
                result = "image_rejected"
            outcomes[self._finish(claim, result)] += 1
            if result == "scanner_unavailable":
                # The current claim stays terminal, but a dependency outage
                # must not turn the rest of the queued uploads into failures.
                break
        return outcomes


def main() -> int:
    parser = ArgumentParser(description="Run a bounded batch of private media jobs in the local test environment.")
    parser.add_argument("--tenant-id", type=UUID, required=True)
    parser.add_argument("--max-jobs", type=int, default=1, choices=range(1, 6))
    args = parser.parse_args()
    if (os.environ.get("SMARTQUEUE_ENV") != "test"
            or os.environ.get("SMARTQUEUE_ENABLE_PRIVATE_MEDIA_WORKER") != "true"):
        print("Private media worker is disabled. Explicit local test configuration is required.")
        return 2
    engine = None
    try:
        url = make_url(os.environ["TEST_DATABASE_URL"])
        if (url.drivername != "postgresql+psycopg" or url.host != "127.0.0.1"
                or url.database != "smartqueue_test" or url.query):
            raise ValueError("Refusing a non-local test database.")
        scanner = ClamdScanner(port=int(os.environ.get("SMARTQUEUE_MEDIA_CLAMD_PORT", "3310")))
        # A missing scanner at startup must not consume jobs or their quota.
        # This synthetic clean control is not a signature-freshness check or
        # a substitute for scanning each source and its derivative.
        if scanner.scan(_SCANNER_PROBE) is not ScanVerdict.CLEAN:
            print("Private media scanner is not ready. No jobs were claimed.")
            return 2
        engine = create_engine(url, pool_pre_ping=True, hide_parameters=True)
        worker = MediaWorker(
            engine, Path(os.environ["SMARTQUEUE_MEDIA_QUARANTINE_DIR"]),
            Path(os.environ["SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR"]),
            tenant_id=args.tenant_id,
            scanner=scanner,
            decoder=PillowRasterDecoder(),
        )
        counts = worker.drain(max_jobs=args.max_jobs)
        print(f"Private media jobs: {counts['ready']} ready, {counts['rejected']} rejected, {counts['failed']} failed.")
        return 0 if not counts["failed"] else 1
    except (KeyError, ValueError, OSError, SQLAlchemyError):
        print("Private media worker could not complete. Inspect restricted operator diagnostics.")
        return 2
    finally:
        if engine is not None:
            engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
