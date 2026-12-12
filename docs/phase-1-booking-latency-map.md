# Phase 1 booking latency map

Source inspection for a successful, new customer `POST /api/v1/schedule/bookings`.
This is a map of where time can be spent, not a measurement or a production
recommendation. Existing-key replay returns a view before entering the
new-booking write path; classify replay separately from a new booking.

## What owns the permit and locks

| Boundary | Current behavior |
| --- | --- |
| HTTP admission | `DatabaseAdmissionMiddleware` waits for the per-process permit before invoking the route stack. It releases the permit in `finally` after downstream response delivery and dependency cleanup, on success or failure. The permit is shared by API routes, not specific to booking. |
| Authentication | `principal` opens a separate short database session, resolves the bearer or browser session, and returns that connection before the booking transaction starts. The endpoint's `database` dependency owns its own session until cleanup. Both stages are inside the HTTP permit. |
| Account and tenant serialization | `self_book` calls `book`, which first takes a transaction-scoped account advisory lock. It reads the target slot to resolve its tenant, expires that ORM snapshot, then locks the active tenant row and reads the slot again. The account lock protects cross-business attendee overlaps and account capacity; the tenant lock protects mutable availability against other work for that business. Do not change this order to improve a timing. |
| Locked validation and response | Under the tenant lock, the function checks the idempotency key, dependent authority when applicable, publication, service/assignment, slot occupancy, live offer and closure, attendee overlap/capacity, and deadline risk. A new booking allocates a token, flushes the booking, stages the schedule event, builds `booking_view`, commits, and returns. The view performs another provider forecast against the updated booking state. The transaction locks are held through commit (or rollback on failure); the HTTP permit lasts longer. |

Source: `backend/app/database_admission.py` (`DatabaseAdmissionMiddleware`);
`backend/app/main.py` (`principal`, `database`, `advisory_lock`);
`backend/app/schedule_api.py` (`self_book`, `book`, `tenant_lock`,
`slot_view`, `estimate`, `booking_view`, `allocate_tokens`).

## Two next measurements, if the isolated run warrants them

1. **Tenant lock acquisition elapsed:** immediately before and after the active
   tenant-row lock call. This includes the database round trip and any row-lock
   wait, not a pure lock wait. It excludes earlier auth, account advisory
   locking, and the initial tenant lookup. Compare warm serial requests to a
   same-tenant burst; do not infer which lock is waiting from aggregate SQL.
2. **Successful lock-held application interval:** from tenant-lock return to
   successful `db.commit()` return on the new-booking path only. This bounds
   the locked validation, writes, receipt projection, and commit
   acknowledgment as observed by the app. It is not the database server's
   exact lock-hold time. Separate failed or replay outcomes. If this dominates,
   split receipt projection and commit in a subsequent run.

Use only the existing opt-in test/loopback boundary. Report durations, counts,
and outcome classes, never request payloads, IDs or statement contents.
`wf_app` ends at response-start, not permit release. `wf_db_acquire` includes
connection work and pre-ping for both sessions, and `wf_sql` sums cursor
execution, including any locks encountered there but excluding DBAPI commit.
Nested spans and independently computed percentiles must not be summed.

## Candidate after measurement, not a change

If lock-held receipt projection is material, test holding the existing locks
and preserving the existing transaction while avoiding the second
provider-schedule fetch. A per-transaction validated provider input set could
be used to recalculate the receipt including the actual newly flushed booking
and the same forecast rules. This must not cache across requests, recycle a
stale candidate estimate as the receipt, move commit before receipt validation,
or skip any authoritative check. First establish equivalent results in the
ordinary single-booking path; do not generalize to group/move/offer paths
without separate evidence.

Require matched semantic receipts (including dependent visibility and
forecast/deadline values with prior running service), exact-key replay, same-key/different-payload conflict,
one winner for concurrent same-slot attempts, no extra
tokens/events on failure, same-account cross-tenant overlap/cap protection,
and unchanged behavior when a live hold or fresh closure/disruption blocks
availability. Recheck the isolated mixed-load targets only after functional
equivalence; no timing improvement is implied by this map.
