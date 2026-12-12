# WINTERFELL Phase 1 acceptance status

This is a release-gate checklist, not a percentage estimate. The
[Master Feature Registry](master-feature-registry.md) remains the full scope.
An isolated test can verify a behavior without closing the production or
physical-device gate. “Open” does not mean there is no implementation.

| Gate | Verified evidence to date | What is required to close it |
| --- | --- | --- |
| Business/professional verification and privileged staff access | Disposable PostgreSQL verifies guided preparation, test-only review, one-use staff step-up, grant expiry and authenticator recovery. Offline checks also reject malformed or reused key material without enabling production enforcement. | Wire the authorized verification and recovery workflow, enforce MFA on agreed real privileged entry points with fail-closed defaults, and exercise the deployed policy with real enrollment and recovery. |
| Secure business and professional media | Real local ClamAV and Pillow plus disposable PostgreSQL verified private source/derivative scanning, a metadata-free staged preview, and fail-closed behavior for the benign marker, malformed image, test stream limit, and scanner outage. Only a synthetic signature was loaded in this rehearsal. | Verify approved production scanner and signature readiness, independently authorized isolated worker, durable private storage, quarantine/retry/withdraw/delete controls and authorized derivative-only publication. |
| Customer/staff journey and responsive UI | Local Chromium/API/PostgreSQL passed a dependent cancellation through waitlist acceptance, reception check-in, start and completion; group checkout and missed-token rejoin also passed. The UI audit lists covered surfaces. | Complete remaining interaction/mode combinations at the agreed widths and text sizes; repeat the manual shift on physical devices with no overlap or inaccessible actions. |
| Physical/native acceptance | Offline Android and iOS JavaScript/Hermes exports and referenced assets verified. Prior physical Android Chrome QR review/check-in is not native runtime or a complete Start-to-serving result. | Verify supported Android/iOS native booking and protected foreground recovery; actual camera at reception and kiosk-to-status; record model, build, exact result and skipped cases. |
| Mixed-load latency and integrity | At `2ac27760`, five fresh loopback trials each matched 20 unique bookings without errors. Three bursts returned read p95 1,122–1,270 ms and booking p95 1,599–1,771 ms. In the two instrumented bursts, tenant acquisition p95 rose to 121–130 ms, but admission remained the largest observed stage. A later controlled concentration test matched 100 receipts, produced mixed tail results, and did not close either target. See the mixed-load evidence for scope and caveats. | On a representative workload and environment, repeat with no unintended errors or duplicate bookings, read p95 under 500 ms, booking p95 under 1,000 ms. Track any overload separately; do not silently change admission settings. |
| Managed tenant routing/recovery (added scope) | A local native PostgreSQL 17.12 logical restore at `0aeb9529` recovered exact synthetic booking, staff queue and public catalog views in a fresh cluster with the original stopped. A separate business retained its records and booked again. Migration head, normalized public schema, limited runtime role and archive scope were checked. | Prove production routing and encrypted off-host backup, retention, authorization, and independent recovery with an approved staging setup. The local synthetic rehearsal is not production recovery, deployment, actual tenant backup, or HA. |

See the [UI audit](phase-1-ui-ux-audit.md), [physical device checklist](phase-1-physical-device-checklist.md),
[day-of-shift rehearsal](phase-1-day-of-shift-rehearsal.md),
[mixed-load evidence](phase-1-mixed-load-baseline.md),
[managed tenant recovery](managed-business-data-isolation.md), and the
[portable recovery rehearsal checklist](phase-1-portable-recovery-rehearsal.md). Functional
completion also requires the individual registry items; the rows above
are the core acceptance blockers, not a complete feature count.

### What to line up next

Continue scoped local browser/API checks and remaining scheduling and
queue cases without waiting for production or device access. Keep their
receipts against the exact source revision; passing local checks do not
close the gates below.

| What the owner can approve or supply | Evidence that would close the next checkpoint |
| --- | --- |
| A window with the approved laptop and supported devices, plus installable Android/iOS candidates and a disposable reachable API. | Record a full customer-to-staff shift, camera check-in and Serving, kiosk status, and native booking/foreground results against the exact artifacts. Record skips rather than substituting browser or export results. |
| The team responsible for verification and recovery, the allowed evidence and re-review rules, and the staff actions that require MFA. | In the authorized environment, exercise real enrolled and unenrolled staff actions, reviewer decisions, identity recovery and revocation according to the approved policy. |
| An approved media staging environment with its scanner/signature owner, restricted worker and isolated durable storage. | Show source and derivative checks, private failure/withdrawal, and authorized publication and deletion with that configuration; a local clean control alone is not sufficient. |
| A quiet, representative isolated performance environment and synthetic workload. | Repeat with correct receipts and no unexpected errors or duplicates, under the existing read and booking p95 targets. |
| An approved staging environment and owner for managed backups, recovery and access auditing. | Repeat the independently verified local rehearsal with authorized encrypted off-host storage and controlled staging recovery. Check retention/deletion, role access, availability and recovery objectives. |

Record approvals and evidence references only. Do not put credentials,
real identity records, test-customer payloads or QR values in the
checklist.

### Inputs still needed for a representative latency run

- Name an approved, isolated test environment and a quiet observation
  window. Record source revision, worker count and compute limits,
  PostgreSQL version/schema and placement, and the client-to-API
  network path. The loopback development results do not specify a
  representative deployment or permit load against a live service.
- Agree on a synthetic load profile and dataset before measuring:
  arrival pattern, read/write mix, populated reservation-board size,
  and the mix of otherwise-empty and active businesses. Record warm-up
  and measurement windows separately. Do not relax admission, pool,
  rate-limit or correctness settings to meet the latency targets.
- For diagnosis, correlate sampled requests by a test-only opaque
  identifier. Measure server ingress-to-admission, explicit connection
  acquisition and database round-trip spans separately, and check
  request counts and final booking integrity. The current application's
  per-process admission and SQLAlchemy session creation are separate:
  timing construction of a lazy session or observing checkout only
  after it succeeded does not measure connection acquisition wait.
  Use monotonic durations within each process; never subtract separate
  percentiles or compare unsynchronized clocks.
- Before collecting timings, specify the trace destination and who
  may review it. Keep only route categories, durations, outcome classes
  and synthetic correlation IDs; no payloads, SQL text/parameters,
  credentials or personal data. Distinguish overload, database
  unavailability and client timeout rather than counting these as
  equivalent successes.

These inputs and correlated timing samples have not been collected for
a representative run. The existing latency and correctness targets
remain unchanged.

Live ₹999 subscription checkout, provider reconciliation, entitlement
enforcement and reminder delivery are tracked separately from the
original Phase 1 estimate. Test-only ledgers and previews neither grant
workspace access nor show evidence of actual payment. Independent
security review, production deployment and release are later delivery gates.
