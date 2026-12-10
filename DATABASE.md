# Data model

## Group appointment checkout

Revision `0029_booking_groups` adds `schedule_booking_groups` and nullable group membership to `schedule_bookings`. Each group belongs to one tenant and one account. A composite foreign key enforces that scope for every member. A unique group position permits one current reservation at each position; successful individual moves transfer the position to the replacement while retaining the cancelled booking and schedule events.

Checkout takes the existing account advisory lock before the tenant row lock. Group, member, event, and tenant token-counter writes share one PostgreSQL transaction. The receipt snapshot stores the original confirmation without dependent names. The account-scoped key and request hash permit safe replay, and the response resolves dependent names from the account's existing profiles. Existing standalone bookings retain null group fields.

## Appointment QR credential

Revision `0028_appointment_check_in` adds nullable `check_in_digest`, `check_in_expires_at`, and `check_in_version` columns to `schedule_bookings`. PostgreSQL indexes non-null digests uniquely. Each issuance stores a purpose-specific keyed digest, the expiry and the current booking version. No raw credential is stored. Issuance and redemption use the existing tenant-first locking order. Redemption clears the credential in the same transaction as the booking version, schedule event and staff audit update. Eligibility and version checks invalidate codes for rescheduled or cancelled bookings.

## Appointment closures

Alembic revision `0025_appointment_closures` adds `appointment_closures`, keyed by tenant and business-local date. Booking logic treats slot intervals as half-open: a slot ending at midnight does not overlap the next date. Closing and reopening do not modify existing reservations.

## Applied M1 migration

Alembic revision [`0001_tenant_auth`](backend/migrations/versions/0001_tenant_auth.py) creates these PostgreSQL tables:

| Table | Implemented data and constraints |
|---|---|
| `users` | UUID primary key, unique keyed identity digest, verification timestamp and creation timestamp. |
| `tenants` | UUID primary key, unique slug, name, category, IANA timezone, checked status and creation timestamp. The tenant API supplies the approved default when the timezone is omitted. |
| `tenant_memberships` | Composite tenant/user primary key and foreign keys, checked role and membership status, and an index on user, status and tenant. |
| `otp_challenges` | UUID, keyed identity and requester digests, checked purpose, expiry, consumption time, non-negative attempt count, and indexes for throttling. |
| `access_sessions` | UUID, user foreign key and index, unique keyed bearer-token digest, expiry and creation timestamps. |

Timestamps use PostgreSQL timezone-aware columns, and the API emits UTC timestamps. Tenant creation and owner membership use one transaction. The schema below covers the remaining target data and transaction requirements.

## Target model and database rules
Use UUID primary keys, UTC timestamps, foreign keys, tenant-scoped indexes and constraints. Tenant-owned rows include tenant_id; use composite tenant-aware FKs where practical. Enforce membership authorization in every query and consider PostgreSQL RLS as defense in depth. Migrations reversible where safe.
- tenants: name, slug, category, status, timezone; unique slug.
- users: identity, verified contact, auth metadata; tenant_memberships: tenant/user/role/status unique pair.
- business_settings: hours, holidays, queue policy, grace period, retention; services: name, duration, capacity, active; counters: label, status; staff_assignments: counter/service/membership.
- customers: tenant-scoped profile, contact, consent; queues: service, location; queue_sessions: queue, business date, status, next sequence; unique queue/date/session identifier.
- tokens: session, sequence, display number, customer, source, status, priority, counter, timestamps, version; unique tenant/session/sequence. appointments: service, customer, slot, status, linked token, version; enforce capacity transactionally.
- conversations, messages, voice_calls: channel, provider IDs, consent, status, redacted metadata; unique provider event/message IDs scoped appropriately.
- notifications, notification_templates: channel, status, attempts, provider ID; subscriptions, payments: provider references, status, usage; audit_logs: actor, action, target, reason, redacted changes; ai_tool_permissions: tenant/tool/role/enabled.
- idempotency_records: tenant, actor/channel, operation, key, request hash, response; unique scope/key. outbox_events: event ID, tenant, aggregate, version, payload, delivery state.
## Transactions
Lock session row or atomically increment sequence within token transaction; never use MAX+1. Insert token and outbox atomically. Same idempotency key and payload returns original response; changed payload conflicts. Call-next locks eligible row and counter, prevents double assignment. Use optimistic version checks for updates. Appointment capacity must be enforced under concurrent requests. State transitions: waiting -> called -> serving -> completed; waiting/called -> skipped or cancelled; skipped -> waiting by authorized rejoin; terminal states immutable except audited correction workflow to be designed. Queue session pause blocks call-next, not data reads. Validate tenant boundaries and indexes with tests.

## Expanded scheduling development checkpoint

Draft migration `0003_scheduling` adds `schedule_professionals`, `schedule_slots`, `schedule_bookings`, `schedule_events` and tenant-aware service keys. See [scope](docs/expanded-product-scope.md). Actual migration/drift acceptance pending.


## Reservation queue and security increment (review)

Review migration `0004_booking_tokens` adds tenant-unique positive reservation token numbers, backfills existing bookings, and retains booking history.

Revision `0005_booking_token_counter` adds `tenants.last_booking_token`. It seeds each counter from the highest issued number during migration. Reservations increment the counter with a PostgreSQL `UPDATE … RETURNING` inside the booking transaction. The tenant-scoped token uniqueness constraint remains in place.

`0006_schedule_event_sequence` adds a database-generated position and unique tenant-position index to `schedule_events`. Existing rows receive replay positions at migration time. New reservation events are written under the existing tenant lock in the same transaction as the mutation, which preserves committed event order within a tenant. Cross-tenant positions have gaps and imply no cross-tenant ordering guarantee.

`0007_schedule_call_receipts` adds a receipt keyed by tenant, actor and idempotency key. The same booking transaction stores the request fingerprint and response snapshot. The replay path checks current staff authorization before reading a receipt.

## Revision 0008 recurring availability (review)

`schedule_recurring_rules` stores a validated JSONB recurring policy, tenant/professional/service scope, created/stopped actor references and stop timestamp, active state, next refresh timestamp and last generation counts. Composite foreign keys require resources in the same tenant; unique tenant/professional protects duplicate rules. The due index covers active/next_refresh_at. Existing `schedule_slots` and `schedule_bookings` are unchanged. Recurring generation uses existing tenant-row transaction serialization. No automatic development database migration. Full PostgreSQL runtime and schema drift verification pending.

## Core candidate migrations

`0009_staff_access`: staff invitations (identity HMAC, role, expiry, state; partial unique pending invitation per tenant and identity) and tenant-scoped workspace audit. `0010_business_discovery`: business profiles, user-private favorites, one numeric rating per completed booking and indexed calendar date retrieval. Both are additive. Existing rows and bookings are preserved. Live migration and drift remain local verification gates.

## Revision 0011: Service counters and assignments

`service_counters` stores up to 100 named stations per business. Create requires an active service in the same tenant, with a case-folded tenant-unique label. `counter_assignments` uses both tenant/counter and tenant/member composite foreign keys; up to 20 active staff assignments per counter. Assignment changes and membership revocation follow the existing tenant lock and audit path. No booking, slot, or token schema changes.

## Revision 0012: Live service queue sessions

`live_queue_sessions` records service, business date, lifecycle state, optimistic version, and closure time. Composite tenant/service foreign keys, an active-session partial uniqueness constraint, and bounded per-tenant operations enforce one open or paused session per service and preserve closed history. Service session state does not change any existing appointments, walk-in reserves, or token allocations.

## Revision 0013: General waiting tokens

`live_queue_tokens` enforces composite session/issuer tenant consistency, unique tenant token numbers, per-issuer/session retry keys, valid versions and auditable cancellation. Allocation uses the same atomic tenant token counter as reservations; waiting admission does not write to appointment slots or reservations. No customer PII is stored in the token. Authorization and allocation use the existing tenant-first lock.

## Revision 0014: Protected counter dispatch

Optional paired counter and live-token links on `schedule_bookings` use composite tenant foreign keys. One booking can link to each waiting token, and a partial unique index allows only one checked-in or serving booking per counter. The admission row records that it was called, while serving and terminal states are read from the linked booking. Session closure checks both outstanding waiters and active linked bookings. Downgrade refuses to drop existing dispatch history.

## Revision 0015: Counter operator invitations

Expands the existing staff invitation role constraint to include `counter_staff`, already a valid membership role. Invitation acceptance preserves the verified-identity and role boundaries; no counter assignment is created. The read workspace uses the existing assignment, queue and booking tables. Downgrade refuses to discard counter invitation history.

## Revision 0016: Walk-in recovery

Existing tokens are backfilled with initial queue order equal to their displayed number. Rejoin consumes a new monotonic ordering value, keeps the display number unchanged and is capped at one per session ticket. A booking in `skipped` status releases station and slot occupancy. Redispatch reuses the booking identity with a new version; audit events preserve old and new reserve and station. The migration does not alter any existing reservation assignment.

## Revision 0017: Waiting-room display grants

One grant per service session stores only a digest of its random viewer credential, expiry, and optional revocation time. The composite reference enforces tenant/session integrity. No personal, appointment, or presentation data is copied into the grant; the public projection uses the authoritative live queue and active booking only.

## Revision 0018: Kiosk lifecycle and retry receipts

A kiosk grant is distinct from the waiting-room grant and belongs to one tenant queue session. It persists a key digest, activation actor, expiry/revocation and issuance budget. The active enabling staff membership is checked again at issuance. Retry receipts store the request digest scoped to the current grant generation and the original token number. Kiosk issuance uses the existing atomic tenant number allocator and never writes a reservation.

## Revision 0019: Private ticket references

An optional unique lookup digest on the anonymous live token supports a day-bounded, read-only attendee reference. The encoded reference contains no database IDs or customer fields and is derived in a separate HMAC domain. Staff reprinting and kiosk retry reuse the reference for the same ticket. Closed/inactive sessions and retired server secrets invalidate it. There are no additional appointment, booking, or queue write permissions.

## Revision 0020: Service mode and optimistic version

Per-service mode defaults to `hybrid`; owner changes use an expected version and the tenant lock. Active queues must close before switching off admission. Walk-ins-only needs an available future reserve and active assignment to a service counter. Mode never rewrites existing slots or reservations; it governs new allocation visibility, generation and checkout.
## Revision 0024 resource-aware availability

`schedule_slots` and `schedule_recurring_rules` gain optional branch and resource columns. Composite foreign keys enforce tenant ownership and resource membership in the selected branch. Check constraints require a branch when a resource is set. A partial index supports resource interval lookups. Existing rows retain null assignments and confirmed booking rows are untouched.

The API, background worker, and inventory mutations use tenant-first PostgreSQL transaction locks. Each slot reserves the half-open interval `[starts_at, ends_at)`, including its configured buffer. The professional is exclusive across branches and the assigned resource is exclusive across professionals within the tenant.


## Staff-proposed appointment changes

Revision `0026_reschedule_proposals` stores consent proposals with the original booking version, expiry and decision. Composite foreign keys bind the booking, customer and both slots to the same tenant. Proposing or declining does not write to either booking or slot; acceptance uses the existing atomic reschedule flow and records an audit event.


## Private dependent profiles

Revision `0027_dependent_profiles` links account-owned, name-only profiles to customer bookings through an ownership-constrained foreign key. Archiving removes a profile from new-booking selection without changing existing appointments. Existing per-account overlap and active-booking limits apply.

Revision `0043_business_review` adds `business_verification_test_reviewers` keyed by user (FK to `users`) and indexes request order by `(submitted_at, tenant_id)`. The test grant is separate from tenant memberships with no application grant writer. No approval, evidence or tenant state is stored in this increment.

Revision `0044_media_withdrawal` extends `ck_business_media_state` to allow `withdrawn` for fully received media. Existing review, worker and cover eligibility require `quarantined`, so withdrawn rows stay outside publication and scanning while retaining the storage accounting and audit history. The downgrade refuses withdrawn records rather than putting them back into circulation.

Revision `0045_test_business_decisions` adds a separate fixture-only decision table keyed by verification request. It stores the reviewer, final outcome, bounded reason and server timestamp; a check constraint rejects mismatched outcomes/reasons. The application does not update or delete decisions. This record provides a private audit trail and is never consulted for public badges or booking access.

Revision `0046_test_business_evidence` adds a separate fixture-only, one-per-request evidence table holding the synthetic bounded reference, submitting user and server timestamp. The database enforces the reference format and request/user foreign keys. Tenant locking serializes evidence submission with review decisions. The table is not used for public discovery or production approvals.

Revision `0047_walk_in_rejoin_policy` adds an optional per-tenant policy with a bounded window and optimistic version, plus `live_queue_tokens.skipped_at` for future misses. A legacy missing timestamp stays null; a configured limited window never fabricates an elapsed-time estimate. No token numbers, wait positions or bookings are rewritten.

Migration 0049 adds tenant/media-bound test purge receipts. The intent binds the
original private directory identities before unlinking; a completion timestamp
is written only after both directories have been synchronized. No image bytes,
absolute paths, approval state, or retained quota totals are changed by migration.
Downgrade refuses to discard existing intents or completion receipts.

Revision `0050_waitlist_reoffer_opt_in` adds `appointment_offers.auto_reoffer`, non-null and defaulting to false for prior and new offers. The replacement has no opt-in and cannot authorize another replacement. This stores the decision on the original offer; it neither backfills jobs nor changes bookings.

Revision `0051_test_prof_verification` stores an immutable synthetic professional name/specialty snapshot and owner membership reference. Composite tenant foreign keys protect professional and owner scope; the tenant/professional pair is unique. Downgrade refuses to discard existing requests.

Revision 0052_test_prof_evidence records one immutable synthetic reference per professional request, enforced by a composite tenant/professional foreign key and a database format constraint. Downgrade refuses to discard existing receipts. No credential document or verification badge is stored.

Revision 0053_test_prof_decision adds one private synthetic decision per existing evidence receipt, constrained by its tenant/professional key and a valid decision/reason pair. It records the reviewer user separately from current grant membership so revocation does not discard audit history. Downgrade refuses to discard decisions.

Revision 0054_live_queue_rejoin_time adds nullable live_queue_tokens.rejoined_at. The server sets it in the same transaction as an authorized rejoin. Legacy rows are not backfilled from issuance time. Downgrade removes the observation only, not tokens or dispatch history.

Revision 0055_live_queue_priority adds default-false priority flags to live queue tokens and a partial unique index allowing only one pending waiting priority per tenant/session. Existing raw FIFO order is preserved. Downgrade refuses to discard existing priority state.

## Revision 0056: Informational service prices
Adds nullable `services.price_minor` (INR paise, 0 through 100,000,000) and independent `price_version` starting at 1. No backfill: existing services stay unpriced. Downgrade refuses to discard a price or edited pricing state. No payment or booking snapshot columns are introduced.

## Revision 0057: Test-only rating moderation
Adds `review_ref` (opaque server-generated unique UUID), `hidden` (default false) and `review_version` (default 1) to existing verified ratings. The revision adds isolated reviewer grants and private append-only moderation records, keyed by review reference and resulting version. Downgrade refuses to discard moderation history, grants or hidden state. Existing ratings stay publicly counted unless explicitly moderated in the test stack.

### Advisory disruption records (0058)
`schedule_disruptions` is keyed by tenant and incident UUID. Composite foreign keys scope branch, professional and branch-resource assignment. Database constraints require the appropriate subject and a positive interval no longer than 168 hours. Resolution and recording use the existing workspace audit and retain the history; downgrade refuses to discard populated records.

Disruption migration `0059` defaults `blocks_appointments` to false for all existing rows and indexes active blocks by tenant/time. The existing tenant lock serializes recording/resolving with new bookings. Downgrade refuses to discard active or historical blocking intent.

Migration `0060_auto_walk_in_policy` adds the tenant/queue-scoped approval, assignment, window, and remaining-use budget. Reserve creation, consumption and the call receipt commit in one tenant-locked transaction. The policy is absent by default; downgrade refuses to discard configured policies.

Migration `0061_rating_test_disputes` records one report per opaque rating reference and rating version, a numeric snapshot, structured reason, and an auditable independent decision. Downgrade refuses to erase populated report history.

Migration `0062_business_opening_hours` adds non-null `business_profiles.opening_hours` JSONB, defaulting to an empty list for all profiles. The database checks the array shape; the profile API validates bounded weekday/time entries, ordering and uniqueness. The migration has no effect on inventory, reservations, or recurrence.

Migration `0063_branch_opening_hours` adds non-null `business_branches.opening_hours` JSONB with an empty-array default and an array check. Existing branches start with no listed hours. The branch inventory mutation validates entries, uses the existing version and changes audit, and writes no scheduling records.

Migration `0064_walk_in_call_repeat` adds `schedule_bookings.call_repeated` (false by default). A constraint prohibits a true value without a linked live-queue ticket. The field belongs to the dispatch booking, so later separate calls are not tied to a prior repeat.

Migration `0069_appointment_offer_history` adds a tenant/time index for the paginated staff offer history; it adds no personal data.
