# API contract

## Phase 1 appointment closures

`GET`, `PUT`, and `DELETE /api/v1/schedule/appointment-closures` list, close, and reopen appointment dates for an authorized owner or manager. Closure dates use the business timezone. Overlapping appointment slots cannot be newly booked, moved into, or claimed from an offer. Existing reservations remain valid; reopening restores otherwise eligible capacity. Walk-ins are unaffected. Manual slot batches fail atomically if they include closed appointment time; recurring generation skips closed time.

The [approved OpenAPI baseline](docs/openapi.draft.json) defines the shared schemas used by the generated TypeScript client types. FastAPI exposes the currently implemented subset at `/openapi.json`.

## Implemented M1 routes

| Method and path | Behavior |
|---|---|
| `POST /api/v1/auth/register` and `POST /api/v1/auth/login` | Return an OTP challenge with expiry and resend timestamps. Development and test can use an explicitly enabled deterministic mock. Production startup rejects mock OTP, and OTP operations return `503` when delivery is disabled. |
| `POST /api/v1/auth/verify-otp` | Consumes a valid challenge once and returns a short-lived bearer session. `token_type` is required and equals `Bearer`. |
| `GET /api/v1/tenants` | Requires a bearer session and returns only active memberships for that principal. Pagination uses a signed, principal-bound cursor ordered by tenant UUID. |
| `POST /api/v1/tenants` | Requires a bearer session and creates the tenant and owner membership in one transaction. Omitted `timezone` defaults to `Asia/Kolkata`. Explicit IANA zones are validated, and `timezone` is required in tenant responses. |
| `GET /healthz` and `GET /readyz` | Check process liveness and migrated PostgreSQL readiness, respectively. |

Errors carry `code`, `message`, and `request_id`. The API also returns the request ID in `X-Request-ID`. OTP throttling returns `429` with `Retry-After`. The remaining API surface below is specified for later milestones.

## Approved API surface
Prefix /api/v1. JSON, UTC ISO timestamps, UUID IDs, pagination, consistent errors {code,message,request_id}. Auth context determines tenant; never trust supplied tenant alone. 401 unauthenticated, 403 forbidden, 404 inaccessible resource, 409 conflict, 422 invalid, 429 rate limit. Idempotency-Key on booking and retryable mutations. Version on state changes. OpenAPI is authoritative after review.
POST /auth/register, /auth/login, /auth/verify-otp; GET/POST /tenants; GET/POST /services; GET /queues/{id}; POST /tokens (service_id, customer_id or verified self, source, optional appointment_id); GET /tokens/{id}; PATCH /tokens/{id}/status (action, expected_version, counter_id, reason); POST /queues/{id}/call-next; GET/POST /appointments; PATCH /appointments/{id}; GET /customers; GET /analytics/overview; POST /ai/tools/book-token, /check-queue, /cancel-token; POST /webhooks/whatsapp, /webhooks/voice. Define authorization and response schemas for each before coding. Token response includes id, display_number, status, position, estimated_wait_min/max nullable, version. WebSocket authenticated tenant/customer-scoped subscriptions: queue.token_created, queue.token_called, queue.token_completed, queue.token_skipped, queue.position_updated, queue.paused, notification.delivery_updated; envelope event_id, type, aggregate_id, version, occurred_at, payload. No PII on public display events. Mock fixtures must conform to reviewed schemas.

## Expanded scheduling development checkpoint

New scheduling paths are isolated in [scheduling OpenAPI draft](docs/schedule.openapi.draft.json); existing contract remains unchanged pending consumer review. Idempotent replay returns current representation of the same booking. Customer self-booking and staff-only reception routes have distinct auth checks.

### Availability increment (review)

See `docs/availability-brand-increment.md` and `docs/schedule.openapi.draft.json` for the batch generation endpoint, additive slot IDs and catalog filters. Existing booking route remains the authority for reservation and conflict validation.


## Reservation queue and security increment (review)

Review draft reservation queue and logout endpoints: `docs/queue-security-increment.md` and `docs/schedule.openapi.draft.json`.

The reservation queue board returns up to 100 rows. The default `day=today` includes today's reservations and overdue active reservations. `day=tomorrow` starts and ends at business-local midnight, `day=upcoming` starts at tomorrow's business-local midnight, and `day=date&date=YYYY-MM-DD` selects a business-local calendar date. Supplying or omitting a date for the wrong filter returns 422. Call-and-start requires an expected booking ID and version. With `Idempotency-Key`, the same actor's identical successful command returns the stored result. A changed payload with that key returns 409. Legacy unkeyed requests retain the stale-command guard. The staff queue uses keyed requests.

### Reservation event recovery

`GET /api/v1/schedule/events` uses bearer authentication and `X-Tenant-ID`. Owners, managers and receptionists with active membership can read up to 100 committed reservation events. The response contains `events`, `cursor` and `has_more`. Each event contains `event_id`, `booking_id`, `action`, `version` and UTC `occurred_at`. The projection omits customer identity, raw contact and actor metadata.

Omit the cursor to start at retained history. Continue with the returned cursor until caught up. Cursors are signed and bound to the staff principal and tenant. A rejected cursor requires discarding it, reading a fresh snapshot and replaying retained changes. Clients can deduplicate by event ID and discard older booking versions.

Connect to `/api/v1/schedule/events/ws` and send `{"type":"subscribe","access_token":"…","tenant_id":"…","cursor":"…"}` as the first JSON frame within five seconds. The cursor is optional. The server sends event pages and polls PostgreSQL roughly once per second when caught up. It checks access and session validity on each poll. Invalid cursors return a `resnapshot_required` message and close. Customer and public projections are future work.

## Recurring availability and date filters (review draft)

- `GET /api/v1/schedule/recurring`: list up to 100 owner/manager-scoped rules.
- `POST /api/v1/schedule/recurring`: validate and create one immutable rule per professional, generate its initial future capacity, return created/existing/conflicts/skipped_days and next_refresh_at. `first_date`, local working times, weekdays, optional break and closure dates, buffer, walk-in reserve and 7–60 day horizon; server uses service duration and tenant timezone. Reject unknown fields, cross-tenant resources and duplicate rules.
- `POST /api/v1/schedule/recurring/{rule_id}/stop`: stop future generation only; preserve all published slots and reservations. Repeated stop is safe. Rule editing/resume/replacement not yet supported.
- `GET /api/v1/schedule/catalog?tenant_id=...&day=YYYY-MM-DD`: exact business-local day, no simultaneous timestamp filters. `one_per_business=true` returns the earliest available interval per business, limited to 100 businesses. Public responses contain only published available appointment slots, not walk-in reserves. Optional `service` filters available service names by case-insensitive literal substring before business grouping and result limits; the input is capped at 80 characters and surrounding whitespace is ignored. The per-day result is capped at 100 intervals; pagination remains open.

See `docs/schedule.openapi.draft.json` for the expanded review draft; the original approved foundation contract is unchanged.

## Browser session and application candidate

See [web auth contract](docs/web-auth.openapi.draft.json) and [Phase 01 implementation and security decisions](docs/phase-01-authentication.md). Native bearer contract is retained. Cookie-based protected API requests require a browser marker and matching session reference; unsafe requests require a trusted Origin. Production real OTP and approval workflows remain blocked.

## Core platform candidate additions

- Owner-scoped `/staff/members`, `/staff/invitations`, `/staff/audit`, POST `/staff/invitations/{id}/revoke` and `/staff/members/{id}/revoke`; identity-bound `/account/invitations` and POST `/{id}/accept`. No raw identity digest is returned. Invitations expire after seven days; manager and receptionist roles only.
- PATCH `/schedule/recurring/{id}` revises future generation; POST `/{id}/resume` resumes stopped rules. Existing slots and bookings remain intact. GET `/schedule/slots` accepts business-local `day`, `limit` (1–100), and `offset` (0–5000).
- GET `/businesses/{id}/profile`, POST `/businesses/profile` (owner/manager), GET `/account/favorites`, POST `/account/favorites/{id}` (desired saved state), and GET/POST `/account/ratings/{booking_id}`. Rating ownership and completed status are derived server-side.
- See `docs/core-platform.openapi.draft.json`.

## Reception walk-in intake (review)

- `GET /api/v1/schedule/reception-walk-ins/slots`: owner, manager or receptionist in the active tenant only. Returns up to 40 free, upcoming walk-in reserves for the current business-local date. No appointment or recovery capacity appears here.
- `POST /api/v1/schedule/reception-walk-ins`: same roles. Requires a slot ID and idempotency key. Issues an anonymous checked-in token atomically on a same-day future walk-in reserve; it cannot consume an appointment or start service before the reserved time. Replays return the same booking. The general unscheduled queue remains separate work.

## Service counter configuration (Phase 1 draft)

See [Counter OpenAPI draft](docs/counter.openapi.draft.json). Owners and managers in an active tenant can list and create service counters and assign existing active operational staff. Assignments are idempotent, do not confer a role, never cross tenants, and are removed with membership revocation. The manager staff projection exposes only role and opaque member ID. Counter management does not yet route or allocate tokens.

## Live service queue sessions (draft)

The [queue session OpenAPI draft](docs/live-queue.openapi.draft.json) defines staff listing, manager opening, and versioned pause/resume/close. Scope comes from the authenticated tenant context. Business date comes from the server in the tenant's timezone. Resuming a paused session from a prior business date returns `409 QUEUE_DAY_CHANGED` and preserves its tickets and version; staff can still resolve remaining work and close the session. A closed session cannot reopen; its service can open another session. This does not modify appointment reservations or allocate a token.

## General reception waiting tokens

Staff with existing queue permissions can list waiting tokens for an authorized service session, issue an anonymous waiting token with `Idempotency-Key`, or cancel a waiting token using its expected version. Admission is bounded (100 waiting and 500 total per session) and does not allocate an appointment. Same-key replay returns the same token, including its current status. Paused sessions accept waiting tokens; closed or previous-business-date sessions reject new admissions. Closing requires no waiting or active dispatched tokens. Guest/self-service is not active.

### Protected counter dispatch

`GET /api/v1/queue/sessions/{session_id}/dispatch-options` returns the caller's free assigned counters, today's free walk-in reserves for the service, and the business timezone. `POST /api/v1/queue/sessions/{session_id}/call-next` requires an `Idempotency-Key` and `counter_id`, `slot_id`, `expected_token_id` and `expected_version`. It requires an active assignment, today's open session, and the oldest waiting token at the supplied version. A successful response is a checked-in booking with the original token number and `counter_id`; same-key successful replay returns the stored response and changed commands conflict. Counter staff can update linked bookings only at their assigned station. Owners and managers can resolve an active booking after assignment changes. Start and extension cannot consume protected appointment time.

### Missed walk-in recovery

The staff booking action `skip` applies only to called, counter-linked general walk-ins. It requires `expected_version` and a bounded `skip_reason` (`not_present` or `not_ready`). Reception, managers and owners can list eligible parked tickets through `GET /api/v1/queue/sessions/{session_id}/skipped-tokens`, or return one through `PATCH /api/v1/queue/sessions/{session_id}/tokens/{token_id}/rejoin` with its expected version. The same ticket may rejoin once in today's active session and enters after people already waiting. Reopening a closed session, skipping confirmed appointments and cross-counter mutations are not permitted.

### Waiting-room display

Owners and managers can `GET`, `POST`, or `DELETE /api/v1/queue/sessions/{session_id}/display` to inspect, enable/rotate, or stop an active session's viewer link. The POST returns the key only once. A viewer calls `GET /api/v1/waiting-room` with `Authorization: Display <key>`, without a staff cookie, tenant selector, or URL query value. The only success data is `tokens`: token number, neutral counter label, and Called/Serving status. The key is scoped to one session and expires at the earlier of eight hours and business-day end; closure, revocation, and replacement invalidate access. No view caching, staff labels, customer data, booking IDs, or appointments.

### Anonymous kiosk intake and printable tickets

Owners and managers use `GET/POST/DELETE /api/v1/queue/sessions/{session_id}/kiosk` to inspect, activate or revoke one service-session kiosk. POST returns its key once. A kiosk sends `Authorization: Kiosk <key>` to `GET /api/v1/kiosk` and `POST /api/v1/kiosk/check-in`. The POST accepts an empty JSON object and a UUID `Idempotency-Key`, and returns only its token number and business date. Kiosk and display credentials are unrelated. Paused sessions cannot issue new kiosk tickets, and revoked, closed, rotated or expired grants cannot issue or replay. Print previews reuse already-issued waiting tokens; printing is not an API write.

### Anonymous ticket status

Staff can use `POST /api/v1/queue/sessions/{session_id}/tokens/{token_id}/reference` within their authorized tenant to retrieve a stable attendee reference. A successful kiosk issuance or replay includes the same opaque reference. `GET /api/v1/ticket-status` takes `Authorization: Ticket <reference>` and returns only number, business date and current status. The browser puts the reference in the URL fragment, not the HTTP URL or local storage, and sends no cookies. The lookup is read-only and expires when the business day/session ends or the key is retired.

### Service operating modes

`GET /api/v1/services` includes `mode` and `mode_version`. Owners can use `PATCH /api/v1/services/{service_id}/mode` with `{mode,expected_version}`, where modes are `hybrid`, `appointment_only` and `queue_only`. Stale writes conflict. Appointment-only rejects new queue operations and incompatible slots; switching with an open/paused queue conflicts. Queue-only requires available future walk-in capacity and assigned active staff, hides appointment slots from public discovery and blocks fresh appointment checkout. Existing confirmed appointments and idempotent replays are preserved. Scheduled generation materializes only allocations permitted by the current service mode.

### Assigned counter workspace

`GET /api/v1/queue/my-counters` returns up to 100 assigned stations within the selected tenant. Each item has the station and service labels, session status, bounded waiting count, oldest token reference and the active booking's token, version, status and reserve start time; it does not contain customer or appointment data. An owner can invite the `counter_staff` role, and then an authorized manager or owner assigns specific stations separately. This role may open Queue Command's counter workspace; it does not gain Scheduling Studio or general reservation access.
## Resource-aware availability

`POST /api/v1/schedule/slots`, `POST /api/v1/schedule/slots/generate`, and `POST /api/v1/schedule/recurring` accept nullable `branch_id` and `resource_id`. Assignment requires an owner or manager. Receptionists retain unassigned manual slot creation. A branch alone is valid. A resource requires a branch, and both must be active and scoped to the selected business. Invalid scope or inactive inventory returns the same 404 as missing inventory.

Rolling rule revisions accept the same fields. An omitted field preserves its saved value, except that changing or clearing the branch clears the previous resource unless a replacement is supplied. Rule views include assignment IDs for owners and managers. Rule edits apply to newly generated slots. Reusing a generated interval requires an exact match including assignment. An overlapping professional or resource reservation rejects a manual or batch write with 409. Rolling generation counts each conflicting interval and continues.

Slot, booking and appointment offer responses can include a nullable `branch_name` for the selected appointment. They omit private equipment and inventory IDs. Batch and rolling calendars continue to interpret working hours in the business timezone.

## Customer self-rescheduling

`POST /api/v1/schedule/bookings/{booking_id}/reschedule` takes an authenticated customer session, an `Idempotency-Key`, and `{slot_id,expected_version,deadline?,accept_risk?}`. Only the owner of an upcoming confirmed self-booked appointment can use it. The replacement must be a different, available, future published appointment for the same tenant and service. An omitted deadline keeps the old deadline; explicit null clears it. The replacement runs all normal availability, overlap, offer-hold, capacity and deadline checks. In one transaction the original is cancelled without changing its slot or history, and a new confirmed booking with a new reference is returned (201). Failure leaves the original untouched. Replaying the same key and request returns the same replacement; reusing it with a different request conflicts. The original and replacement each emit a reservation event after commit.


## Staff-proposed appointment changes

- `POST /api/v1/schedule/reception-bookings/{booking_id}/proposals` takes `slot_id` and `expected_version`. An authorized owner, manager or receptionist can propose a different published time for the same service to the owner of an upcoming confirmed self-booking. Repeated submission of the same still-active proposal returns that proposal. Only one viable proposal may be outstanding for a booking version.
- `GET /api/v1/schedule/reschedule-proposals` lists the signed-in customer’s recent proposals, with pending decisions first. `POST /api/v1/schedule/reschedule-proposals/{id}/decline` records a decline without moving the appointment. `POST /api/v1/schedule/reschedule-proposals/{id}/accept` requires an idempotency key and optional explicit `accept_risk`. The original booking changes only if the server confirms the replacement atomically; the proposed slot is not held. Proposals expire after at most 24 hours and no later than either appointment start.


## Dependent profiles and single appointments

`GET /api/v1/account/dependents` returns the signed-in account’s active profiles only. `POST` creates a name-only profile with explicit `confirm_authority: true`. `DELETE /api/v1/account/dependents/{id}` archives it without modifying reservations. `POST /api/v1/schedule/bookings` accepts optional `dependent_id` for a single appointment. The booking account must own an active profile to make a new booking, and its private booking view includes `dependent: {id, name}`. Staff and public responses omit the profile. Existing appointments keep the association after archiving or rescheduling.

## Group and multi-service appointments

The [group booking OpenAPI draft](docs/group-booking.openapi.draft.json) defines the customer routes. The [integration contract](docs/phase-1-group-booking-contract.md) records the release checks.

| Method and path | Result |
| --- | --- |
| `POST /api/v1/schedule/booking-groups/preview` | Validates a proposed itinerary and returns its slots, estimated finish, upper finish, deadline, and risk. Preview holds no capacity. |
| `POST /api/v1/schedule/booking-groups` | Revalidates the itinerary, commits all appointments in one transaction, and returns the private group receipt (201). Requires `Idempotency-Key`. |
| `GET /api/v1/schedule/booking-groups` | Lists the signed-in account's group receipts, newest first. `limit` defaults to 10 and accepts 1–25. |
| `GET /api/v1/schedule/booking-groups/{group_id}` | Reads one account-owned receipt. Other accounts get the same 404 as a missing group. |

Preview and confirmation accept `{items: [{slot_id, dependent_id?}], deadline?, accept_risk?}`. Choose two to five distinct published appointment slots for one business. Omitting `dependent_id` or passing null selects the account holder. New reservations require active dependent profiles owned by the account. The five-active-appointment limit applies across the account. Time overlaps apply to each attendee, including that attendee's existing active appointments. Professional and assigned equipment capacity still apply across attendees, and assigned locations and equipment must be active. An attendee's services must be at the same location with enough time between them.

Finish estimates use the loaded schedule and may change. Confirmation requires explicit `accept_risk: true` if the upper finish estimate exceeds the supplied deadline. A reused checkout key replays the original confirmation receipt and appointment references, even after subsequent appointment changes. Reusing it for a different ordered request returns `409 IDEMPOTENCY_CONFLICT`. An unsuccessful checkout allocates no tokens and creates no appointments.

Each receipt contains its group ID, individual booking views, and the combined finish estimate and risk. Reads show the current appointments and estimate from the remaining reservations. When all appointments have been released, the receipt shows the original estimate. Customers can cancel or reschedule one appointment through the existing versioned booking routes. A successful move replaces that appointment in the group with its new reference. Staff can check in each appointment independently through the existing appointment workflows. Staff and public projections omit private attendee profiles.

## Appointment QR check-in

- `POST /api/v1/schedule/bookings/{booking_id}/check-in-code` requires the authenticated booking owner. A confirmed appointment allocated for the current business-local date returns `{code, expires_at}` with `Cache-Control: no-store`. The opaque code contains a purpose prefix and a random value. Issuance replaces any prior code and the new code is valid for at most five minutes.
- With `appointment_day=true`, owners of a confirmed future appointment can request a code up to 366 business-local dates ahead. The response also returns UTC `valid_from` (the start of the scheduled business-local day), with expiry at the next business-local midnight. It replaces any earlier code. The existing date, tenant, booking version and state checks still apply to preview and redemption. Requesting a code is not an arrival or start action; no booking fields or appointment time are changed.
- `POST /api/v1/schedule/appointment-check-in/preview` and `POST /api/v1/schedule/appointment-check-in` accept `{code}` in the request body. Both require the selected tenant's active owner, manager, or receptionist. Preview returns `{token_number, service, starts_at, timezone}` and leaves the booking untouched. Redemption optionally accepts strict Boolean `start_service: true` to move a valid confirmed appointment directly to serving. It uses the same time and professional-capacity checks as manual start, and atomically records the actual start, version, code invalidation and audit. Without that flag the route still records check-in only. An early or busy start leaves the booking and code unchanged, so reception can retry or check in only.
- Expired, superseded, redeemed, changed, ineligible, and wrong-tenant codes return `409 CHECK_IN_UNAVAILABLE` to authorized staff. Unauthorized access and malformed requests use the standard API errors. Failed attempts leave valid codes usable. The existing manual booking action remains available.

### Advisory waitlist offer availability

`GET /api/v1/appointment-waitlist/staff/offers/preview?slot_id=<uuid>` requires an active owner, manager, or receptionist in the selected business. The no-store response contains only `status` (`eligible`, `empty`, or `unavailable`), `expired_offers`, `other_closed_offers`, and `history_capped`. History counts cover at most the latest 100 expired or closed offers for that slot. Foreign or missing slots are not disclosed; no customer identity or order is returned. This does not issue an offer, hold a slot, send a notice, or book. The existing issuance endpoint independently rechecks status and FIFO eligibility under lock. The customer still must explicitly accept.

### Staff waitlist offer status

`GET /api/v1/appointment-waitlist/staff/offers/{offer_id}/status` accepts the UUID from the issuance receipt and requires the selected business in `X-Tenant-ID` and an active owner, manager, or receptionist membership. Missing offers, foreign offers and inaccessible businesses return 404. An authenticated member with an insufficient role receives 403. The no-store response contains one field, `status`, with a value of `offered`, `accepted`, `declined`, `revoked`, or `expired`. A stored `offered` row is reported as `expired` at or after its deadline in server UTC. Stored terminal states take precedence. The endpoint performs no offer, availability, booking, or audit mutation and returns no customer, booking, or other identifiers.

`GET /api/v1/appointment-waitlist/staff/offers` lists up to 50 current active holds for the selected business (soonest expiry, then offer ID). Owner, manager and receptionist roles use the existing tenant scope. The private, no-store response contains `items` (the scheduling receipt plus `auto_reoffer`) and `capped`. It never returns a recipient, waitlist or booking identifier. All receipt actions still recheck live status and the expected version.

`PATCH /api/v1/appointment-waitlist/staff/offers/{offer_id}/withdraw` requires an active owner or manager of the selected business and the reviewed `expected_version`. It audits and revokes an unexpired hold, without changing the waitlist entry, notifying anyone, booking, or triggering automatic replacement. Success returns only `{"status":"revoked"}`. A changed or inactive offer returns 409; refresh its private status before retrying. Missing and foreign receipts are indistinguishable.

## Test-only platform verification review queue

`GET /api/v1/platform/business-verification/pending` requires a valid existing session and an independent reviewer grant from an isolated fixture. Outside explicitly enabled test mode it returns 404. It returns at most 50 oldest active-business requests, excludes the reviewer’s own submissions and active tenant affiliations, omits requester identity, and does not change verification or booking state. No grant, decision, evidence, or publishing API is provided.

`PATCH /api/v1/queue/sessions/{session_id}/tokens/{token_id}/close-missed` accepts `expected_version` from an owner, manager or receptionist. It closes an already-skipped anonymous ticket in an open or paused queue for the current business-local date. A racing rejoin or stale version returns 409 rather than changing the ticket again. The existing ticket reference reports `cancelled`; cancelled tickets cannot rejoin. No appointment, counter or queue order is modified.

Local test only: `POST /api/v1/business-media/{media_id}/withdraw` accepts `{"confirmed":true}` from the active business owner. Idempotent retries return `withdrawn`; receiving uploads cannot be withdrawn. The operation stops later private review and cover reads, never publishes a gallery, and retains the files and quota charges. Requires `SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL=true` and the loopback `smartqueue_test` database.

## Test-only private verification decisions

With `SMARTQUEUE_ENV=test` and `SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST=true`, an active fixture-granted platform reviewer can POST `/api/v1/platform/business-verification/requests/{tenant_id}/decision` with `decision` and `reason` only. Approval requires `details_confirmed`; rejection accepts `details_mismatch` or `insufficient_evidence`. The original requester, active members, and missing or inactive businesses are unavailable to the reviewer. The first decision wins, an exact retry by its reviewer returns the original receipt, and other attempts return 409. Decided requests leave the pending queue. An active owner can GET `/api/v1/business-verification/test-result` for their selected business. It returns a nullable result with only outcome, reason and time, never reviewer identity. Both paths are disabled outside opted-in test operation. No public badge, notification, permissions or booking changes.

## Synthetic verification evidence (test stack only)

The separate business-review fixture flag gates owner GET/POST `/api/v1/business-verification/test-evidence` and reviewer GET `/api/v1/platform/business-verification/requests/{tenant_id}/evidence`. An owner with a pending request can submit one synthetic `registry_reference` of the form `TEST-` plus eight uppercase ASCII letters or digits. Exact retries return the same receipt; replacements and late first submissions are refused. Reviewer reads are restricted to pending, active, unaffiliated requests not submitted by that reviewer. The response contains only the reference and server timestamp, not the submitter identity. A new approval with no submitted evidence returns 409 `EVIDENCE_REQUIRED`; historic results and exact decision retries remain unchanged. No registry lookup, files, URLs, real evidence, public badge or external message.

## Missed walk-in rejoin policy

Managers and owners can GET/PUT `/api/v1/queue/walk-in-rejoin-policy` for the selected business. The strict `window_minutes` setting is `null` (default, any time in the same business day), `0` (disabled) or 5–120 minutes after the missed call. PUT requires `expected_version` and records changed policy in the staff audit. The staff skipped-token list now includes tickets that cannot rejoin and a nullable `rejoin_block` with the reason: already rejoined, disabled, elapsed, unknown legacy missed time, or inactive queue. Staff can still close missed tickets in today’s active queue. The rejoin mutation rechecks the current policy under the tenant lock, retains the original ticket number and enqueues behind waiting tickets only. Booking and public QR contracts are unchanged.

Local test only: anonymous `GET /api/v1/businesses/{business_id}/test-gallery`
and `GET /api/v1/businesses/{business_id}/test-gallery/{media_id}` are UUID-based
aliases for the existing slug gallery. They share the same bounded, approval-bound
read policy, active-tenant predicate, and no-store response policy. They are not
included in the generated public application contract.

Withdrawn-photo purge (local test only): owner-authorized
`POST /api/v1/business-media/{media_id}/test-purge` requires exactly JSON
`{"confirmed":true}`. Returns the media ID and durable completion time; repeated
successful requests return the same receipt. A withdrawn source and derivative
can be removed only from private anchored POSIX storage on the opted-in loopback
test database. Audit records, review references, and quota charges remain intact.

Owner-only `GET` on the same test purge path reports `ready`, `pending`, or
`complete` and a nullable completion timestamp; it does not touch the filesystem. For a withdrawn photo with an
active processing claim, both GET and POST return `409 MEDIA_PURGE_CONFLICT`
until the claim settles.


The existing staff issuance POST may return `409 WAITLIST_ELIGIBILITY_CHANGED` if the next eligible entry changes while the transaction acquires its customer lock. Refresh eligibility and retry. No hold is issued for that attempt. The internal replacement transaction does not add a public API.

The staff issuance POST accepts an optional strict boolean `auto_reoffer` (default `false`). Only an owner or manager can set `true`. The request's idempotency key binds the requested slot and opt-in. The authorization applies to one replacement after decline or expiry, by the same still-authorized issuer; it does not run when an offer is revoked. Customer receipts are unchanged. A periodic runner is not enabled by this change.


### Local automatic waitlist replacement runner (candidate)

The existing issuance contract is unchanged. The staff opt-in UI binds the boolean to the original idempotency key; a retry uses the same slot and decision. The local worker stages at most one replacement per authorized predecessor after a decline or expiry, within the original hold deadline plus 15 minutes and before the slot starts. Availability also rejects inactive assigned branches and resources. No new endpoint, external delivery, automatic acceptance or booking mutation is introduced. Worker activation and real PostgreSQL/browser acceptance remain open.

## Native account session controls

`GET /api/v1/auth/sessions` accepts a valid bearer credential only, not cookie-only authentication or tenant selection. It returns up to 50 active sessions for that account, current session first, with `session_id`, `created_at`, `expires_at` and `current` only. `POST /api/v1/auth/sessions/{session_id}/revoke` deletes another session belonging to the same account; a missing or foreign reference has the same `{"status":"revoked"}` response and current-session revocation returns 409 `CURRENT_SESSION`. Use existing logout for the current session. Existing browser routes retain their origin/reference checks and share the account-scoped operation. No device fingerprint or session secret is returned. Revocation denies subsequent authentication, not already authorized in-flight operations.

Business verification intake requires JSON boolean `true` for `attested` (not a number or string). A fresh synthetic approval also requires the locked tenant name, slug and category to match the original attested snapshot; otherwise 409 `VERIFICATION_DETAILS_CHANGED`. Exact retries of existing decisions are unchanged. No production credential decision is enabled.

The local-only GET and POST `/api/v1/professionals/{professional_id}/test-verification-request` require an active owner of the selected business and an active professional in that business. POST accepts only literal `attested: true`. Replays return the same private receipt; a changed snapshot returns `details_changed`. The routes are hidden from the public schema and require an explicitly enabled loopback PostgreSQL `smartqueue_test` environment. They accept no evidence or approval and do not affect public profiles.

The local test-only GET `/api/v1/platform/professional-verification/test-pending` lists up to 50 current synthetic requests for existing platform reviewers. In one PostgreSQL snapshot it excludes active affiliations, requests submitted by the reviewer, inactive tenants/professionals and changed snapshots. The response contains profile snapshot fields and scope IDs only; no evidence, requester identity or decision action is exposed.

Local-only GET and POST /api/v1/professionals/{professional_id}/test-verification-evidence require the original attesting owner, active owner role, active professional and unchanged attested name/specialty. GET returns null when there is no evidence and otherwise returns registry_reference and submitted_at. POST accepts only an exact TEST- prefix and eight uppercase ASCII letters/digits (for example TEST-DEMO0001), with no documents or additional fields. Same-reference retries return the original receipt; a different reference returns 409 PROFESSIONAL_EVIDENCE_EXISTS. Changed details return 409 PROFESSIONAL_DETAILS_CHANGED. Responses are private, no-store. The PostgreSQL test gate is unchanged; no reference is added to reviewer or public responses.

The local professional pending queue now includes the synthetic registry_reference (nullable, absent evidence is not decision-ready) and omits completed decisions. POST /api/v1/platform/professional-verification/{tenant_id}/{professional_id}/test-decision accepts decision, reason and the exact reviewed registry_reference. It requires an active independent reviewer grant, active tenant and professional, the unchanged attestation, and matching bounded evidence. An identical replay by the same still-authorized reviewer returns the same receipt, and a different decision conflicts. GET /api/v1/professionals/{professional_id}/test-verification-result returns null or {decision, reason, decided_at} to the original still-authorized owner for the unchanged attestation. No route updates the professional profile or issues a public credential badge.

Single booking, reception booking and customer reschedule accept only JSON booleans for accept_risk. Omitted or false does not grant consent; strings, numbers and null return 422. The finish estimate and explicit risk acknowledgement rules are unchanged.

GET /api/v1/queue/sessions/{session_id}/fairness returns a private no-store snapshot for authorized owners, managers or receptionists in the selected tenant and today's business-local date. It includes the lane state, observed UTC timestamp, waiting count, oldest issue age and FIFO head age when known. A rejoined head has no reported current wait. No token detail or mutation is exposed.

Dispatch options exclude walk-in reserves assigned to inactive branches or equipment. The existing call-next operation rechecks assignments under the tenant lock and returns 409 SLOT_UNAVAILABLE without changing the FIFO queue when the chosen reserve is no longer eligible.

The queue fairness response shape is unchanged. A rejoined FIFO head now reports elapsed minutes since the recorded rejoin, or null for legacy rows without a recorded rejoin. Oldest issue age still measures original issuance; the monitor does not change ordering or bookings.

The private queue fairness snapshot includes dispatch_guidance: state and earliest_reserve_at (UTC or null). States are queue_not_open, no_waiting, service_unavailable, no_free_staffed_counter, no_eligible_reserve, and reserve_available. A staffed counter means an active assignment, not proof of presence. The guidance comes from current capacity reads and is not a hold or permission to dispatch. The assigned operator must still confirm through the locked call-next path. No counter, reserve or customer identifiers are returned.

Browser session expiration and private media-intake timestamps are emitted in UTC on both immediate and subsequent reads. Database values and business-local display times are unchanged.

Public appointment discovery accepts optional locality (raw max 200, no NUL) as a trimmed, literal, case-insensitive match on the business’s published locality. It combines with service and date before result limits; empty input preserves the original query. It does not use GPS, private addresses, or claim a branch-distance match.

PATCH /api/v1/queue/sessions/{session_id}/tokens/{token_id}/priority requires an owner or manager, current open business day, target and expected FIFO-head versions, and a structured accessibility_support or service_recovery reason. At most one priority is pending, and the bypassed head cannot be bypassed again. Waiting-token views expose the private priority flags and the staff fairness snapshot identifies the next priority ticket. The ordinary call still requires an eligible walk-in reserve and its own conflict checks; this endpoint never allocates capacity or changes appointments. A stale or repeated priority request returns conflict; refresh before retrying.

POST /api/v1/schedule/walk-in-gap-preview is a private, read-only staff operation. Choose an active service/professional and a future window of at most eight hours on one business-local date within the next seven days. The caller supplies a window in which staff confirm the professional can work; it does not infer shifts. Branch/resource inputs require owner or manager access. The result is the first minute-aligned fit including service buffer, or no_fit, active_service, or unavailable. No customer or reservation IDs are returned. A candidate does not hold capacity; the standard slot-creation transaction must recheck all conflicts.

POST /api/v1/schedule/walk-in-gap-reserve permits an owner or manager to confirm one unpublished reserve in a staff-supplied window for today. It requires strict confirm_one_reserve: true. Under the existing tenant lock, it requires an open queue, a waiting ticket, a free counter with an active staff assignment, and no eligible reserve. It recomputes the earliest conflict-free fit including buffer and creates at most one reserve with an audit entry. This does not issue, reprioritize, or call tickets, move appointments, or start a background allocator. Refresh after a conflict or uncertain response.

Opt-in test-only staff revocation now requires a fresh authenticator grant for the exact target. The hidden revoke-step-up route issues the grant after TOTP, and the existing revoke route consumes it from X-Winterfell-Staff-Approval. Grants are private, session/tenant/target-bound, expire in two minutes, and cannot be reused. Grant consumption, removal, counter assignment cleanup and audit commit together. Explicit invalid configuration fails closed; existing production behavior is unchanged with the flag absent.

## Informational service prices (Phase 1)
- A service's optional `price_minor` is an integer from 0 to 100,000,000 paise. Omission or null at creation leaves the service unpriced; zero is a published zero price.
- `PATCH /api/v1/services/{service_id}/price` takes required `price_minor` (null clears it) and `expected_version` matching the independent `price_version` returned by staff service APIs. Active owner/manager only, tenant-scoped and audited on change. Stale versions return 409. A current-version no-op does not increment the version.
- `GET /api/v1/schedule/catalog?max_price_minor=40025` matches published appointment availability priced at most ₹400.25. Budget is inclusive and runs before one-per-business grouping and the limit. Unpriced services appear only without a budget. Catalog rows expose `price_minor` and `price_currency` (INR when set, otherwise both null). Booking responses do not carry this live display price.

## Test-only numeric rating moderation
On explicitly enabled literal loopback `smartqueue_test` PostgreSQL, `GET /api/v1/platform/rating-moderation` returns at most 50 recent numeric ratings to a separately provisioned test reviewer. The response is private/no-store and includes only an opaque review reference, public business name, stars, visibility and version. It excludes the reviewer’s own ratings and active business affiliations. `POST /api/v1/platform/rating-moderation/{review_ref}/decision` accepts `hidden`, an action-matching `reason`, and `expected_version`. The tenant lock covers affiliation/ownership checks, version validation and private auditing. A stale decision returns 409. Public profiles compute the count and average from visible ratings only. The author’s private score remains available; edits do not unhide it. No tenant or public moderation route, text reviews, or grant-management API is added.

## Single-branch appointment recovery
The staff recovery options GET accepts `cause=branch_closure`. It requires a branch on the original booking (otherwise 422 `BRANCH_NOT_ASSIGNED`) and excludes both that branch and unassigned or inactive alternatives. Same-day options at a different active branch in the same business remain eligible. The request does not record a closure, hold a slot, or change any booking. The existing proposal checks active assignment again, and the booking changes only after customer acceptance.

## Verified rating discovery filter
Optional `min_rating` (whole stars, 1 through 5) excludes businesses with no visible completed-visit ratings or whose exact, unrounded average is below the cutoff. It is evaluated before one-per-business selection and limit, combines with existing discovery filters, and does not publish individual reviews, edit ratings, or affect booking. Omit it to include unrated businesses.

## Search for appointments on a visit date
Optional `visit_day=YYYY-MM-DD` finds upcoming published starts on the named calendar date in each business’s timezone. It composes with the service, locality, price and rating filters and applies before one-per-business selection and the result limit. It uses the same 366-day business-local booking horizon as the single-business calendar. It cannot be combined with `day`, `from_time` or `until_time`. No reservations or holds are created.

## Catalog eligibility after inventory changes
Public catalog results omit appointment intervals whose assigned branch or equipment is inactive. The inventory checks are tenant- and branch-scoped and run before one-per-business grouping and the requested limit. Intervals with no branch and no equipment remain eligible. Archiving inventory does not cancel or change an existing reservation; checkout still revalidates the chosen interval.

### Private schedule disruptions
- `GET /api/v1/schedule/disruptions` lists unresolved records by default. Owner, manager and receptionist only; optional `include_resolved`, `limit` (1–100), `offset` (0–10000); response `items`, `has_more`.
- `PUT /api/v1/schedule/disruptions/{UUID}` records a branch closure (`branch_id`), staff absence (`professional_id`), or equipment failure (`branch_id` and `resource_id`) for an explicit offset-bearing `start_at` and `end_at`. Owner/manager only. Subject must be active and tenant-owned; interval is at most seven days. Exact replay returns the record, even if resolved; changed details under the same ID return 409.
- `PUT /api/v1/schedule/disruptions/{UUID}/resolve` is owner/manager only and idempotent. `GET /api/v1/schedule/disruptions/{UUID}/impact` is available to the same roles as the list and uses the same pagination bounds. It previews matching confirmed appointments overlapping the interval, returning only private booking IDs and timestamps. There is no booking/availability write or notification.

Disruption recording additionally accepts a strict JSON boolean `blocks_appointments` (default false). An unresolved true record blocks new overlapping appointments on the specified branch, professional, or exact branch/resource assignment. Uses half-open appointment intervals. Existing appointment records, walk-ins and published-slot definitions do not change. Resolving lifts just that record's restriction, subject to other holds, closures, and normal constraints. A previously issued offer can be accepted only if still valid and the slot passes the latest checks.

### Automatic walk-in capacity (opt-in)
Owners/managers can `GET` or `PUT /api/v1/queue/sessions/{id}/auto-walk-in` and `PATCH …/auto-walk-in/stop`. Set one professional, an optional branch/resource, an explicit current-day window (at most 8 hours), buffer, budget of 1–4, and `expected_version` (0 for the first approval). An assigned counter can use the current `auto_reserve_version` from dispatch options instead of a slot ID, only when no manual reserve is available. The approved time must have begun, the gap must start within 15 minutes, and the ordinary queue-head, scope, capacity and idempotency checks still apply. Stopping or replacing a window invalidates its old version.

The staff waiting-list response includes `priority_wait_guard` on a protected next ticket (`long_wait` or `wait_unknown`; omitted otherwise). A priority write rechecks the current head under lock and returns `409 QUEUE_HEAD_WAIT_PROTECTED` after 30 minutes of measured waiting, or when reliable wait age is unavailable. Already-approved priority is not reordered.

### Test-only rating disputes
Owners and managers may list recent visible candidate ratings via `GET /api/v1/staff/rating-disputes/ratings`, view their tenant’s reports via `GET /api/v1/staff/rating-disputes`, or file via `PUT /api/v1/staff/rating-disputes/{review_ref}` with `rating_version` and a structured reason. Filing is idempotent for the same rating version and reason. Independent reviewers list pending reports at `GET /api/v1/platform/rating-disputes` and resolve with `PUT /api/v1/platform/rating-disputes/{review_ref}/decision` and `rating_version`, `decision: dismiss|hide`. Changed versions cannot be hidden by the old report. Responses never contain the customer or booking identifier. All routes share the existing disposable-test gate.

### Exact staff booking reference lookup

The existing `GET /api/v1/schedule/reception-bookings` still returns up to 100 recent records without a query. With optional `token_number` (positive safe integer), it returns zero or one booking for the authorized, selected business, even outside the recent page. The route keeps the same staff authorization and staff-safe response fields. Successful reads are `Cache-Control: no-store`. It does not search another business, change a reservation or issue a new reference.

### Listed business opening hours
The active business public profile returns `opening_hours`, a Monday-first array of up to seven `{weekday, opens_at, closes_at}` records. `weekday` is an integer from 0 (Monday) to 6 (Sunday). Times are strict 24-hour `HH:mm` in the profile's published timezone. The same tenant-scoped owner/manager profile write accepts this optional field. Omitting it preserves stored hours; an empty array deliberately removes all listed hours. There is at most one same-day interval per listed day. Omitted days are unspecified, not declared closed. Profile hours do not set appointment or queue availability, holiday closures, or branch-specific hours. Public details never derive from private staff schedules.

Each eligible public branch in `GET /api/v1/businesses/{business_id}/branches` also includes branch-local `opening_hours` using the same weekday/clock format as business profiles. Eligibility is unchanged; archived branches and branches without an eligible published appointment are not listed. Owners and managers can publish or clear these hours with the tenant-scoped, version-checked `PATCH /api/v1/branches/{branch_id}`. Omit the field to keep the prior hours, send `[]` to clear, and use the branch timezone. The field is display metadata and never creates slots or changes appointments.

The scoped staff offer-status receipt for an opted-in declined or expired offer also returns `replacement_status`: the direct automatic successor's current state, or null when none has been confirmed. Other receipts retain the previous shape. The successor is bound to the original opt-in and tenant/slot. No successor ID, customer identity, booking information, or action is exposed by this field.

### Repeat a called walk-in ticket
The staff reception-booking PATCH accepts `action: "recall"` with the current `expected_version`. The caller must be actively assigned to the selected counter. Only a current business-day walk-in call in an open or paused lane, before service starts, can be repeated once. This increments the booking version and records a schedule event, without dispatching, moving a ticket, extending any deadline, or changing service state. As before, waiting-room viewers get only the ticket number, numbered counter, and a fixed state label; the repeat appears as `Called again`. Assigned station reads expose `active.call_repeated` so the button is not offered twice.

### Finish-by preference when rescheduling a group

Both private group reschedule endpoints (preview and confirmation) accept an optional offset-bearing `deadline` alongside the existing member versions and slot IDs. Omit it to retain existing group and member preferences. Explicit null clears all replacement deadlines; a timestamp updates them together and must follow the latest replacement start. The server recalculates risks, requires explicit risk acceptance where necessary, and does not reserve a slot during preview. The exact deadline field is covered by the confirmation idempotency key; the original checkout response remains immutable while current group reads show the updated preference.

### Review recovery from a recorded disruption

Private impact rows include the booking's numbered reference for exact staff lookup, not the customer's identity. The existing staff recovery-options read accepts an optional `incident_id`. The incident must still be active, within the selected business, with the matching reason and an actual overlap with the original appointment's affected assignment. The staff proposal write accepts that same incident ID and rechecks the incident and suggested alternative before creating a new proposal. It does not hold the replacement or move the original. An already-issued proposal continues to follow normal customer acceptance and capacity rules after a disruption is resolved.

### Business-local finish-by discovery

Add `finish_by=HH:MM` to the public catalog only with `visit_day=YYYY-MM-DD`. The same local clock is interpreted independently in each business's timezone. Only a uniquely resolved time with a current buffered estimate at or before the cutoff qualifies. Qualification runs before choosing one result per business and before the response limit. Searches over the candidate or active workload safety limits return `503 CATALOG_FINISH_LIMIT` rather than silently dropping results. This query neither reserves a slot nor sets a booking deadline.

### Test-only counter assignment approval

The isolated MFA test configuration can enable `SMARTQUEUE_TEST_REQUIRE_COUNTER_ASSIGNMENT_STEP_UP` for adding a counter assignment. An owner may issue an exact-task grant via `POST /api/v1/queue/counters/{counter_id}/assignments/{member_id}/step-up` and consume it atomically through the existing assignment PUT with `X-Winterfell-Staff-Approval`. Grants cannot cross counter, member, user, tenant, sign-in or action boundaries. Existing default assignment roles, removal, counter operations and production activation are unchanged.

### Incident proposal decisions and counter estimates

Authorized staff can read `GET /api/v1/schedule/disruptions/{incident_id}/proposals` with limit 1–50 and offset 0–10000. Only proposals originally recorded from that incident are listed, including after resolution. Returns the original token reference, old and proposed intervals' start times, expiry and effective customer-decision state, with no customer identity or booking ID. No write or notification occurs.

Assigned counter reads may include `active.expected_end` for service in progress. Setting the estimate uses the existing reception booking PATCH with `action: "extend"`, current `expected_version` and integer `remaining_min`. The estimate may not overlap a protected later appointment for the same professional or assigned equipment. No original start, token, appointment or queue order changes.

### Closed waitlist offer history

`GET /api/v1/appointment-waitlist/staff/offers/history?limit=20&offset=0` gives authorized staff a read-only, paginated history for their selected business. Results show status (accepted, declined, expired or revoked) and direct replacement status, when present. No recipient, booking, waitlist-entry or slot IDs are returned. Limit is at most 50 and offset at most 1000.

### Disposable Business application preparation snapshot

`GET /api/v1/business-applications/{application_id}/preparation-draft` is excluded from the production contract. It works only in explicitly enabled test mode with local `smartqueue_test` and a separately configured loopback `winterfell_onboarding_draft_test` database. It requires an authenticated active owner of a still-pending application, a pre-provisioned active account/application binding, and an existing draft. Returns only the exact `application_id`, `revision` and fixed enum `completed_steps` with private/no-store caching. No draft or schema is created and no checklist, payment, permission, or onboarding status is changed. Disabled or out-of-scope requests are not found. Database setup or connection failures return a redacted `503 DATABASE_UNAVAILABLE`.

`PUT /api/v1/business-applications/{application_id}/preparation-draft` uses the same test-only gates, ownership/binding and private/no-store response as GET. It replaces the entire list of completed steps on an existing initialized draft, receives only `expected_revision` as a strict positive JSON integer below JavaScript's maximum safe integer (the result increments by one) and `completed_steps` as an array of distinct step IDs from `business_basics`, `operating_hours`, `services` and `staff_setup`. Cookie authentication continues to require WINTERFELL's web marker, current session reference and trusted Origin for writes. Missing or inaccessible drafts return 404; a stale revision returns `409 DRAFT_REVISION_CONFLICT` without changing the checklist. Recheck via GET before a subsequent save. The response is the same exact receipt shape as GET. No write creates drafts, schema, permission, payment, or changes business status.

Single-appointment confirmation (online or staff-assisted), offer
acceptance and single-appointment replacement revalidate the chosen
branch/equipment under the existing tenant transaction. If it has been
archived, a new confirmation returns 409 `SLOT_UNAVAILABLE` without
moving the original appointment. Existing successful idempotent receipts
are still replayable; restoring equipment does not itself accept a
pending proposal or book a time.
