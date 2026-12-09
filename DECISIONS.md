# Decision log
Confirmed: multi-tenant SaaS, mobile + WhatsApp + voice + walk-in/kiosk, dark/light black-purple UI, parallel workstreams, central queue engine, stack in ARCHITECTURE.md.
The approved engineering defaults are recorded below. Open: authentication/OTP provider, voice and AI provider, payments/push/hosting, appointment capacity policy, exact subscription tiers, retention/consent, pilot partner, performance targets, dependency versions. No paid services authorized. Record decisions with date, rationale and affected contracts.

## 2026-12-06 Foundation review

- Contract proposals: tenant selector plus server-side authorization, cursor pagination, request IDs, action-bound AI confirmations and actor-scoped idempotency. Affects all API consumers. Review exact permission matrix, OTP/session/CSRF and refresh/revocation, customer-account linking and kiosk provisioning, public discovery and guest booking, webhook signatures, and WebSocket cursor transport and payloads before their implementation.
- Initial HTTP list omits pause/resume and audited priority changes. Initial WebSocket list omits serving, cancellation, rejoin and resume. Resolve endpoint and event names, event ordering and reconnect gaps before M2/M3. Resource versions and replay cursors serve different purposes.
- The later approval settled FIFO with audited overrides and Asia/Kolkata. Rejoin, call-next retry semantics and appointment capacity/cutoffs still affect transaction design and need review.
- Select and lock clean-room app dependencies after checking Node/Python compatibility. Decide local native or container service setup and CI hosting. Provider, retention, consent, performance targets and pilot decisions remain open. No paid provisioning approved.

## M1 contract baseline

On 2026-12-06 the project owner approved the OpenAPI draft at integration commit 836e7a0 as the M1 implementation baseline. The permission, session lifecycle, provider, queue policy and later milestone review items remain tracked above. Use synthetic fixtures and local mock delivery where specified. Paid and live services remain disabled.

## 2026-12-06 Implementation choices

- Keep protected PostgreSQL tenant records, mock OTP challenges and sessions persistent from M1. Store contacts, requesters and session tokens as scoped keyed digests. Enable the fixed-code mock only by explicit local configuration. Real delivery, session lifecycle policy and the complete role matrix remain open.
- Derive TypeScript fixtures from the approved OpenAPI schema. Keep web and mobile UI state separate from transport models. Both shells use labeled synthetic data while their booking and authenticated API integration await the relevant milestones.
- Verify database migrations with a loopback-only, disposable PostgreSQL installation on Windows, since there was no local Docker engine. Compose remains the reproducible service definition and was validated independently. Hosted CI and Redis service execution are pending.
- Patch known Python dependency advisories and verify the full suite with warnings treated as errors. Use targeted compatible mobile dependencies to preserve the Expo SDK and retest every bundle. Record remaining dependency findings and compatibility limits in AUDIT_LOG.md.

## 2026-12-06 Approved technical defaults

The project owner approved FIFO among eligible tokens with authorized, audited priority overrides, configurable Asia/Kolkata business timezone, UTC timestamps, UUID identifiers, a transactional outbox, optimistic versioning with transactions and unique constraints, and local Docker Compose. These replace the corresponding proposals above. Appointment capacity, rejoin, and later queue and event policy details remain open.

The tenant creation request can omit timezone and receives Asia/Kolkata. Responses continue to declare timezone as required. Explicit tenant IANA zones remain supported. QA reviewed the contract delta before the shared schema and TypeScript generation were changed.

Use deterministic provider-independent mocks in development and test only. Runtime environment defaults to production, unknown values fail closed, and production rejects mock OTP and mock communications. Live provider activation remains deferred.

## 2026-12-06 Primary integration policy

Use `D:\SmartQueue-AI` on `master` as the visible integration checkpoint. Keep independent development on the seven project worktrees. Review branch tips, uncommitted state and test evidence before integrating verified increments. Perform documentation synchronization in the primary checkout and verify it alongside the code. This prevents a clean primary checkout from displaying a stale specification snapshot while implementation progresses elsewhere.

The Expo SDK 54 build stays on the Metro 0.83 line. A direct image-size override broke Metro's asset file-path API. The upstream Metro 0.83.8 decoder backport and pinned compatible PostCSS and tar patches preserve all-platform export. Moderate transitive tooling advisories remain tracked in the audit log.

## Expanded scheduling development checkpoint

Owner-approved feature expansion is recorded in [scope](docs/expanded-product-scope.md). Increment decisions: one-provider intervals with explicit appointment/walk-in/recovery allocation; opt-in public slots; coarse tenant lock; anonymous reception reservation pending guest grant; 10-minute initial grace; polling instead of unverified WebSocket implementation; no new dependencies or paid services. All are reviewable incremental choices, not final product limitations.

## 2026-12-07 Winterfell continuation

- Continue on `development/scheduling-increment` from `7cce754`. Integrate locally on this branch. Approval is required before merging into `master` or pushing.
- Use a persisted per-tenant booking counter so allocation requires only an atomic row update and remains safe when historical rows are absent. Keep the unique database constraint as a second guard.
- Preserve the last authorized queue snapshot during transient refresh errors, disable mutations while it is stale, and clear it on authentication or access failures.
- Require a separate, backed-up development database migration. The launcher checks schema compatibility before serving requests.

## 2026-12-07 Reservation recovery and date filters

- Provide a PostgreSQL event feed over HTTP and WebSockets so reconnect and manual booking have no Redis dependency. Reservation actions serialize event writes under the tenant row lock. Browser WebSocket origins are allowlisted explicitly.
- Preserve the queue's default overdue behavior and use tenant-local midnight for future date selections. Queue reads use an authorized read query without taking the staff mutation lock.
- Store successful keyed call-next responses transactionally and check for replay before stale-version checks. Keep unkeyed requests compatible with the existing guarded command.
- Manage only project-owned application processes with a recorded Windows job wrapper, creation time, executable, account SID and exact command line. Preserve unmanaged listeners and leave database service lifecycle separate.

## Rolling availability decisions (review)

Recurring rules are one per professional, one service per rule, immutable, and generate 7–60 days ahead (maximum 2,000 intervals per rule). Owner/manager authorization and tenant composite FKs protect resource selection. The background worker uses the existing tenant lock and never overwrites or removes an interval, even on conflict. A stopped rule cannot yet be edited/resumed/replaced; existing published capacity remains. Closure dates exclude newly generated intervals only. Ambiguous DST days are skipped and counted. A future reviewed change must model slot provenance, safe editing and consent-based recovery before modifying existing capacity. Public date filtering uses business-local dates and returns up to 100 intervals; one representative available slot per business avoids domination by a single busy schedule. Pagination, service-specific cross-date search, verified photographs and broader discovery are open.

- Acquire tenant and membership locks in a consistent order while preserving authorization checks.

## Core candidate decisions

- Bind staff invites to the existing verified identity digest; accept in account, with no paid email/SMS delivery. Only owners invite/revoke manager and receptionist access, no owner or platform-admin elevation. Preserve the tenant-first lock order.
- Recurring rule revisions only govern new capacity; existing published intervals are not withdrawn automatically. Stopped rules require explicit resume. Calendar retrieves bounded pages for the selected business-local date.
- Public profile descriptions/location are business-provided, not verified credentials. Numeric reviews are tied to completed self-bookings; no unmoderated free-text patient feedback or fabricated ratings.
- Package source plus manifest-guarded installer; retain existing Git history, local secrets, Docker volumes and unrelated files. No paid integrations.

## 2026-12-07: Counter permissions and routing boundary

Counter configuration belongs to tenant owners and managers. Assignment only relates an already active tenant member to an existing counter, and cannot modify that member's role. Revocation destroys these grants, so reinvitation does not silently restore them. This configuration does not participate in token routing until the queue session, counter occupancy and authorization checks are implemented together.

## 2026-12-07: Session state before dispatch

A service gets at most one open or paused queue session in a tenant, including across midnight. Opening computes the tenant-local business date on the server. Session changes are versioned, tenant-serialized and audited. The controls do not affect reservations. Before live dispatch is enabled, closing must also check outstanding tokens and the staffing and appointment-protection policy must be enforced server-side.

## 2026-12-07: One booking authority for counter dispatch

Calling does not start service. It atomically links the oldest waiting token to a booked walk-in reserve and an assigned counter, reusing the token number. Start, extension and completion use the scheduling transaction. This avoids a parallel occupancy ledger and protects upcoming published or booked appointment intervals for the professional. The current flow requires explicit walk-in reserves; queue-only capacity is not yet enabled.

## 2026-12-07: Counter operators have a separate station view

Counter operators sign in with the existing verified browser identity. Their read projection exists independently of the staff reservation board and includes only assigned counters and walk-in operations. Assignments and role membership are checked by the server, and the existing booking transaction still validates all actions. Receiving an invitation alone does not grant access to a station.

## 2026-12-07: Bounded missed-call recovery

A staff-initiated skip releases an unstarted, counter-linked walk-in. A single same-day rejoin preserves the public number and puts the person behind the current waiting line; a second missed call stays in history. Skipping is not cancellation, completion, or an appointment no-show. Keep previous placements in the audit trail. Configurable policy and cross-day recovery remain open.
## Resource-aware availability

- Keep a single optional resource per slot and preserve one rolling rule per professional. The tenant row lock already serializes scheduling and inventory updates. Composite foreign keys guard the assignment if a caller writes directly to PostgreSQL.
- Publish only the selected branch display name with booking options, reservations and offers. Treat that branch name as customer-facing once it is assigned to a published slot.
- Keep business-local scheduling dates and the existing archive behavior. Archived inventory is ineligible for new assignments and stops future rolling generation. Existing slots and bookings retain their saved assignments and booking behavior.

## Explicit self-rescheduling preserves appointment history

A customer-confirmed same-service move creates a new booking and releases the old one in the same tenant-locked transaction, reusing standard bookability checks. This avoids mutating the original start or breaking an accepted waitlist offer's reference to the original booking. No staff-initiated change, silent swap or external notification is included.

## Same-day appointment QR check-in

Use a five-minute opaque credential for one confirmed appointment on the business-local appointment date. Store only a purpose-specific digest, expiry and issued booking version on the booking so preview can stay read-only and redemption can reuse the staff transition and audit transaction. Reception accepts a keyboard-mode QR scanner or pasted text and asks staff to confirm the preview. The existing public walk-in ticket uses a distinct purpose and continues to show ticket status.

## Group checkout and individual appointment changes

Group checkout uses customer-first, tenant-second locking and the existing published interval and token policies. Each attendee's appointments use half-open reserved intervals and must stay at one location within the group. Distinct attendees may use different branches. Slot assignments supply staff and equipment capacity, following the existing scheduler's model. Cross-branch travel estimates and explicit branch-wide quotas remain open.

Keep the confirmation receipt stable for retries. Resolve current member state from reservation records and keep dependent names in their source profiles. Individual cancellation stays in the receipt, and a successful individual move replaces its position without reallocating the other appointments. Multi-item cancellation and rescheduling remain open.

Keep platform verification reviewer authority separate from tenant roles. This increment exposes a read-only, opt-in test API with out-of-band synthetic grants. A single database statement reads grants and requests together; active affiliates and original requesters are excluded. Attestation alone is not verified evidence, so decision writing/public badges are deliberately deferred.

Missed walk-in close is a separate, explicit versioned staff action, not an automatic transition or a new booking state. Preserve the skipped dispatch in booking history while setting its anonymous queue ticket to the existing terminal cancelled state. Keep the existing daily and role bounds.

Photo withdrawal is distinct from physical deletion. An explicit owner-only local test action makes the row ineligible before a worker can finalize or a cover can be fetched again. Files and quota charges remain until a separately designed and verified retention/purge workflow.

Test verification decisions are isolated from production business status and public profiles. The reviewer grant is locked through commit; the active tenant row serializes writes alongside existing membership changes. No free-text evidence or production reviewer grants are accepted. An opt-in owner display is loopback development only. Real evidence intake, production roles and reviewers' UI remain separate work.

The gallery management interface is owner-only and enabled solely for the explicitly opted-in development UI on loopback. It builds a local draft and publishes through the existing server-verified, versioned replacement endpoint; it never serves raw bytes or treats private approval as a publication action. Removing a gallery item leaves its private media record intact.

The local customer gallery uses the profile's canonical business UUID and only the existing sanitized public projection. It does not accept server-supplied image URLs or send session cookies. The short-lived display revalidates at refresh and clears on tab visibility changes. The optional loopback proxy forwards only public profile/availability/gallery routes and is disabled outside development.

Withdrawn photo deletion starts as a synthetic POSIX/loopback test operation.
Require explicit owner confirmation, preserve review/audit records, verify the
exact object fingerprints, and record durable intent before unlink. A retry
may accept already-absent recorded bytes on the same anchored directories only.
Ambiguous storage remains conservatively charged; backups and production
retention are outside this implementation.


## WINTERFELL Phase 1 staff offer status candidate

Use a receipt-specific staff GET with a status-only projection. Share effective
expiry logic with existing offer receipts so a pending offer becomes expired at
the same inclusive UTC boundary. Preserve recorded outcomes after the deadline.
The Waitlist view checks immediately when visible, then every ten seconds while
the receipt is active, with at most 96 automatic requests and an eight-second
timeout per check. Returning to the tab triggers a check within that budget.
Staff can refresh manually. Failed reads display unconfirmed status.

The authoritative scheduling checkout is reserved for ZUKO. API documentation
and verification evidence accompany the candidate worktree for review before
integration.


### Automatic waitlist reoffer transaction boundary
An automatic reoffer starts in a fresh transaction with current owner or manager authority, takes the existing tenant lock first and acquires at most one customer lock. It may follow only the latest declined or expired offer for the same tenant and slot; explicit revocation is not a trigger. The deterministic predecessor key uses a separate hash namespace. The transaction creates only a hold and never accepts it. Do not wire a runner until tenant opt-in, bounded retry and cancellation are defined.

Use per-offer authorization rather than tenant-wide retroactive reoffers. Only the original issuing owner or manager may authorize one replacement. The replacement never inherits permission. Opt-in is immutable for the same idempotency key. The trigger will be added separately so existing appointments are unaffected.


### Bounded local reoffer worker candidate
Use a development-only explicit environment flag and a rotating UUID cursor, with at most four attempts per sweep and a 60-second interval. Reuse the existing transaction and preserve tenant/customer lock order. The authorization ends at the earlier of slot start and 15 minutes after the original hold deadline. Revoked, superseded or unauthorized predecessors cannot trigger a replacement; disabling the worker stops future sweeps. No per-offer cancellation API is introduced. Review this limitation and production policy before rollout.

- Extend existing session revocation to bearer-authenticated clients rather than introducing a new device identity or session table. Current session appears first within the bounded list; all revocation remains account-scoped. No inferred device labels or production MFA activation.
- Require both no-follow and nonblocking flags before anchored private media reads. Preserve the existing Windows private-directory ACL trust boundary; do not claim a new Windows purge or production storage implementation.
- Reject non-boolean business attestations and stale synthetic approvals under the existing tenant lock. A stale attestation is not silently replaced; re-attestation lifecycle and real evidence remain open.

Professional verification starts with a private synthetic owner attestation. Do not present request receipts as verified credentials. Preserve the original snapshot after profile edits; evidence intake, independent review and production policy remain separate.

Keep synthetic professional evidence separate from the attested snapshot and the future reviewer decision. One receipt is permitted only for the original, still-authorized owner and current snapshot. An ambiguous retry can be checked by reading the existing receipt; an altered reference does not overwrite it.

Professional synthetic results are not credential verification. Reviewer writes use grant, tenant and professional lock order, bind to the exact synthetic reference and current attestation, and keep the reviewer actor private from the owner result. Production credential intake, revision and publication remain separate.

Queue wait monitoring uses a server-recorded rejoin timestamp, not issuance age or time of a later refresh. Keep legacy rejoin age unknown rather than estimating it; retain the existing FIFO order and appointment protection.

Use the same explicit walk-in reserve eligibility in dispatch options and queue guidance so the monitor cannot recommend an appointment or archived equipment. Staff advice is observational; automatic priority or converting appointment capacity remains out of scope for this increment.

Queue overrides are explicit, nonclinical, audited one-shot actions by owner/manager only. The bypassed FIFO head is protected from another override, the original issuance/rejoin ordering remains intact, and human priority does not imply availability or use an appointment slot.

For a first capacity intervention, prefer a single explicitly approved window over a persistent automatic rule. Re-evaluate queue need and available reserve inside the shared scheduling lock to prevent duplicates. Never repurpose appointment intervals.

Enable the staff-revocation step-up experiment only on a literal loopback test database with separate synthetic keys and explicit test flags. Take the tenant write lock at the start of the step-up transaction, rather than upgrading a shared lock during removal. Do not enforce this experimental gate on real users until the browser workflow, production identity/recovery and rollout are ready.

## Phase 1 discovery pricing
Use an optional INR price in integer paise, consistent with India's initial scope. An unpriced service is not a zero-price service, and will not pass a user's budget filter. Publish the current price with the eligible slot only, not as a booking quote or payment total. Keep the version independent of service mode. Do not add payment processing, currency conversion, price estimates, or bookable-price snapshots here.

## Numeric rating moderation
Preserve the original verified score and allow reversible exclusion from public aggregates. Keep the reviewer grant separate from verification and tenant staff roles. Do not expose customer or booking references or allow authors and actively affiliated staff to moderate. Keep the test surface local and opt-in; production moderator provisioning, dispute intake, and policy rollout require separate work.

## Finish-by filtering scope
Filter the loaded business/day appointments client-side using the existing authoritative forecast response, rather than scanning all businesses or treating an estimate as a guarantee. Resolve the business-local cutoff only if it identifies one instant; skipped/repeated local times and invalid estimates do not qualify. Re-evaluate fresh data and clear the selected time when the filter changes; never send the search preference in a booking write. Global finish-time and wait filters remain separate.

### Schedule disruption advisory tracking
A disruption record is not a live availability closure. It identifies affected confirmed bookings so staff can decide whether to use the existing proposal and customer-consent workflow. No booking, allocation, or public catalog mutation is triggered; operational blocking and automated recovery remain separate work.

### Disruption blocking is explicit and appointment-only
Existing records remain advisory. Owner/manager can opt in when recording a new incident; discovery, offers and authoritative checkout share the time-and-assignment predicate. Staff do not move or cancel existing bookings automatically. Walk-in capacity and schedule definitions are unchanged; a published appointment stays invisible/unbookable while an applicable block exists.

### Automatic capacity runs on Call Next
A manager approves a bounded working window, not blanket access to appointment time. There is no background run. The assigned counter can create one unpublished reserve and call the next eligible ticket within the same transaction, only when there is no existing reserve and a matching near-term gap. Future bookings and active disruptions are respected, and no change is made to existing reservations or priority.

### Long-wait guard on manual priority
Protect the next waiting ticket from another ticket being moved ahead after 30 minutes. Compute current wait from issuance or the recorded rejoin time; missing legacy rejoin data is protected conservatively. This does not assign priority based on age, override appointments, or promise a maximum wait without eligible capacity.

### Foreground web waitlist alert
Show active private offers on the signed-in booking page before the customer expands the details. Poll every 20 seconds only while visible, recheck when returning, honor rate-limit retry delays, and do not book or send anything based on a read. The customer still reviews and confirms. Native parity and out-of-app delivery are separate.

### Foreground mobile waitlist alerts
Show active private offers at the top of signed-in Explore. Refresh only while the screen is focused and the app is in the foreground; keep the existing explicit confirmation. An uncertain booking outcome is not inferred from the listing; the mobile user may check the exact same acceptance with its original idempotency key.

### Separate rating disputes from visibility decisions
Businesses can report a numeric rating, but cannot hide it by reporting. Independent test reviewers can dismiss or hide the current version. If the author changes the rating, an older report may be closed but cannot hide the revised rating. No free text or customer-identifying data is returned. Production access and notification are not enabled.


### Explicit reception start after a QR scan
Scanning only identifies the appointment. Authorized reception staff can explicitly start it if the booking is due and the professional has no blocking work, or record arrival without starting. Start uses the existing scheduling checks and commits service state, QR consumption and audit atomically. A failed start does not consume the QR. Keep the existing five-minute date-scoped credentials; issuing a QR at booking for future visits needs a separate credential lifecycle change.

### Publish listed hours separately from operational schedules
Business profiles default to no listed hours. Owners and managers may explicitly publish one local interval per weekday or remove the list. Existing profile clients may continue omitting the new field. Do not infer opening hours from published appointment slots or expose staff availability to fill in missing hours.
