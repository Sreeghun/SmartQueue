# Phase 1 correctness investigation: PostgreSQL session timezone

**Known slot and offer response cases fixed and verified. Separate from the unmerged performance candidate.**

During the isolated candidate run with the PostgreSQL session using the laptop's default timezone, 24 tests passed and three failed:
- `test_catalog_batches_metadata_without_crossing_tenants`
- `test_staff_fifo_is_concurrent_private_and_never_books`
- `test_expired_holds_release_before_cleanup_and_reissue_with_server_deadline`

Equality comparisons saw timestamp strings with different UTC offsets across paths. A fresh run with PostgreSQL sessions explicitly set to UTC passed all 27 checks, with code and assertions unchanged. That isolates an environment-sensitive result, not proof that the production contract is correct or that the candidate caused it.

**Next:** On the current authoritative revision, compare API payloads from UTC and Asia/Kolkata PostgreSQL sessions for catalog/slot writes and waitlist offer create/replay/list. Compare normalized instants and rendered timestamps separately. Preserve business-local date logic, DST behavior, authorization, idempotency, and existing bookings. Fix the serializer or the test contract only after confirming what differs. Do not use UTC-only test setup to close this issue.

## Scheduling response correction

On the authoritative source after the UI handoff, the new regression failed using an Asia/Kolkata PostgreSQL session: creation returned `2026-12-12T20:00:00Z` and catalog returned `2026-12-13T01:30:00+05:30` for the same instant. The contract calls for UTC ISO timestamps. SlotView now serializes its five timestamp fields in UTC at the JSON boundary, including when nested in a booking; input validation, queries and business-local date calculations remain unchanged. The regression explicitly checks that a next-day India appointment stays on the correct business date. The targeted scheduling and branch suite passed 11 tests in UTC and 11 in Asia/Kolkata against disposable PostgreSQL.

Waitlist offer files belong to the independent handoff. Inspect offer replay/list behavior after that patch returns; do not edit those files in parallel or mark offer parity fixed. No change to admission, booking locks, or performance settings.

## Waitlist offer timestamp follow-up

The returned waitlist patch allowed the integration owner to normalize OfferView starts_at and expires_at at the JSON boundary without touching ranking or mutations. The 11 focused PostgreSQL tests passed with each session timezone, including create/list equality and expiry/reissue. This closes the known slot and offer cases only, not an audit of every timestamp in the API.

## Reception, recovery and proposal wire parity

The new integration checks reproduced two more mismatches with PostgreSQL's
session set to Asia/Kolkata: the receptionist's QR preview returned a local
offset where the customer's slot already returned UTC, and booking/proposal
deadline snapshots preserved a request or database offset. Both represented the
same instants. The shared scheduling response serializer now emits UTC ISO
timestamps for reception and slot views, deadlines and actual service times,
proposal expiry, group forecasts, and staff recovery options. Proposal creation,
listing and replay retain the same expiry, and a reception preview is still
read-only. Business-local day selection and timezone labels are unchanged.

Verification: seven focused suites passed all 27 PostgreSQL tests in UTC and
all 27 in Asia/Kolkata. Live OpenAPI retained date-time formats and nullable
variants. No stored appointment time, allocation rule or database schema changed.

## Latest cloud regression
Seven targeted scheduling and queue-grant checks passed with fresh disposable
PostgreSQL in each of Asia/Kolkata and America/New_York (14 checks, no skips).
This supplements the previous UTC comparison; it does not certify untested
API timestamps or close the performance investigation.
