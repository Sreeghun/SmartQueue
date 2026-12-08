# Phase 1 correctness investigation: PostgreSQL session timezone

**Open. Separate from the unmerged performance candidate.**

During the isolated candidate run with the PostgreSQL session using the laptop's default timezone, 24 tests passed and three failed:
- `test_catalog_batches_metadata_without_crossing_tenants`
- `test_staff_fifo_is_concurrent_private_and_never_books`
- `test_expired_holds_release_before_cleanup_and_reissue_with_server_deadline`

Equality comparisons saw timestamp strings with different UTC offsets across paths. A fresh run with PostgreSQL sessions explicitly set to UTC passed all 27 checks, with code and assertions unchanged. That isolates an environment-sensitive result, not proof that the production contract is correct or that the candidate caused it.

**Next:** On the current authoritative revision, compare API payloads from UTC and Asia/Kolkata PostgreSQL sessions for catalog/slot writes and waitlist offer create/replay/list. Compare normalized instants and rendered timestamps separately. Preserve business-local date logic, DST behavior, authorization, idempotency, and existing bookings. Fix the serializer or the test contract only after confirming what differs. Do not use UTC-only test setup to close this issue.
