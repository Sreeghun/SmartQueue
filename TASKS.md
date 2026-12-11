# Foundation task board

## Phase 1: Appointment closure dates

- Implemented and verified: owners and managers can close and reopen business-local appointment dates in Configuration. Existing reservations and walk-ins are unaffected. Phone acceptance remains deferred.

Primary integration checkout: `D:\SmartQueue-AI` on `master`. M1 is integrated and in acceptance review. Column hashes identify the reviewed source worktree tips and key integration checkpoints.

| ID | Worktree branch | Source tip | Implementation and evidence | Status |
|---|---|---|---|---|
| F1 | `codex/smartqueue-integration` | `14447ae` | Approved OpenAPI, regenerated client types, shared structure and integration into `master` through the timezone change `6dbc32a`. Contract check covers 22 operations. | review |
| W1 | `codex/smartqueue-web` | `773f3ca` | Black and purple Next.js staff shell and shared design tokens. Lint, typecheck, four unit tests, production build and three Chrome smoke tests passed. Queue data is synthetic. | done |
| B1 | `codex/smartqueue-backend` | `3ee8880` | PostgreSQL users, tenants, memberships, OTP challenges and sessions. Membership-scoped tenant API, default and custom IANA zones, and production OTP guard. Primary checkout passed Ruff, mypy, Alembic upgrade and drift check and the integrated 29-test backend and adapter suite. | done |
| M1 | `codex/smartqueue-mobile` | `5f49a0e` | Five-tab Expo shell with synthetic token, lint, typecheck, two tests and Android, iOS and web exports. Device smoke is unavailable on this host. Mobile lock audit found 18 moderate and zero high or critical advisories. | review |
| A1 | `codex/smartqueue-ai` | `0cb14e4` | Provider-neutral deterministic WhatsApp and voice mocks with failure injection. Production rejection was integrated at `14447ae` and exercised in the backend suite. | done |
| T1 | `codex/smartqueue-qa` | `720ca5b` | Five contract and fixture tests and three web browser smoke tests passed locally. Hosted CI execution remains open. | review |
| I1 | `codex/smartqueue-infra` | `d8ef333` | Pinned Compose services and CI workflow. Compose config and native PostgreSQL passed. Compose service startup, Redis runtime and hosted CI remain open. | review |

The local foundation covers authentication and tenant data, and the clients use synthetic queue information. Services, queue allocation, bookings, appointment capacity, live events and provider delivery remain open. FIFO and audited priority overrides are approved. Appointment capacity and rejoin policy still need review. See [AUDIT_LOG.md](AUDIT_LOG.md) for executed commands and [ROADMAP.md](ROADMAP.md) for release gates.

## Repository publication

The committed `master` history was pushed to `https://github.com/Sreeghun/SmartQueue-AI.git` on 2026-12-06. Only `master` was published; local untracked files and changes in other worktrees were not included.

The `development/scheduling-increment` branch was pushed on 2026-12-07 through commit `ad8e69a` and now tracks `origin/development/scheduling-increment`. The local untracked smoke-stage directory, continuation prompt, M2 contract addendum, and service patch were not included.

## Expanded scheduling development checkpoint

M2 scheduling foundation: **REVIEW**. Code, migration, shared client, web and mobile screens added. 21 selected Python tests passed, 2 PostgreSQL tests skipped, 5 QA checks passed, 7 web and 2 mobile pure tests passed. Full runtime verification pending. Queue token engine remains pending. See [delivery map](docs/expanded-product-scope.md).


## Reservation queue and security increment (review)

Queue/security increment: Windows PostgreSQL verification passed with 46 tests, including 100 simultaneous reservation requests and concurrent call-and-start. The production Next.js build and all Expo exports passed, along with 10 web and two mobile unit tests. Four Chrome smoke tests passed with synthetic intercepted responses for the queue recovery case. Revision `0005_booking_token_counter` and the development startup migration gate are included. General queue sessions, call-next replay, future date filters, recurring policy persistence, Redis failure recovery, hosted CI and native device smoke remain open.

## Parallel Winterfell implementation

Reservation event replay, future-date queue filters and keyed call-next receipts are integrated. Isolated PostgreSQL verification passed 49 tests, including cross-tenant cursor denial, WebSocket replay and revocation, tenant-timezone windows and concurrent call-next replay. Client lint, types and unit tests passed. General walk-in sessions, payment, uploads and production security gates remain open.

## Rolling availability and date-first discovery (review)

Baseline archive identifies `b0f59549a632f2829e41174b9a1161eb3d4398a1` (newer than reported `0e64306`). Added revision `0008_recurring_availability`, manager-only immutable recurring rules, safe periodic generation, conflict reporting, and date-filtered web/mobile availability. PostgreSQL integration and browser regression cases are written but require local execution. See `docs/rolling-availability-increment.md` for evidence, limits, and acceptance steps. Full premium redesign, media, payments, comprehensive security and other approved modules remain open.

## Premium interface candidate

Frontend-only candidate based on `4f73d21`; 15 web and 2 mobile unit tests passed in the archive environment. Shared helper type check, TSX syntax and CSS parse passed. Pinned dependency lint/type/build, browser and native acceptance remain pending. See `docs/premium-interface-increment.md`.

## Phase 01 browser identity candidate

See [Master Feature Registry](docs/master-feature-registry.md) and [Phase 01 report](docs/phase-01-authentication.md) for exact scope, completed source changes, local verification requirements and remaining work. Do not mark authentication or production readiness complete.

## Core platform candidate (delivery Phase 1, incomplete)

- Source implemented: staff invitation/accept/revoke and audit; recurring rule revisions/resume; day-paged staff calendar; batched slot reads; public business profiles, saved businesses, verified numeric ratings.
- Verification: selected tests passed in available environment; full PostgreSQL, frontend build/lint and browser verification pending.
- Still open: platform business/credential approval, MFA and native sessions, granular roles/counter staff, family/group/multi-service bookings, resource and branch capacity, true waitlist/expiring offers, schedule withdrawal/rescheduling with consent, complete walk-in counters/kiosk/printed and QR tokens, secure media/scanning and photos, dedicated discovery/maps/price details, remaining UI/animations, and load testing.

## 2026-12-07: Integrated core candidate and protected walk-in intake

- Main checkout `D:/SmartQueue-AI` fast-forwarded from `2c4c1a7` to the verified core source and protected walk-in intake (`e265d99`), preserving four previously untracked entries.
- Staff can issue an anonymous checked-in token directly in Queue Command using the current business day's explicitly reserved walk-in capacity. The API enforces staff role, tenant, reserve type, idempotency and transactional allocation.
- Disposable PostgreSQL migrations and drift check passed; 14 candidate-focused tests and the walk-in concurrency test passed. Web lint and types, 19 unit tests, the production build, and 11 Chrome tests passed.
- Remaining core work includes general walk-in queue sessions and counter assignments, kiosk/QR/public display, advanced group/resource bookings and waitlist recovery, staff/access gaps, and secure media. No development migration or phase completion is claimed.
- Integrated regression: 63 backend tests passed on the migrated disposable PostgreSQL database in 296.35 seconds. Mobile lint, type check and both mobile unit tests passed; native device acceptance remains open.

## Phase 1: Counter configuration (review)

- A business owner or manager can create a service counter and assign existing active staff from Operations. Assignments cannot grant membership or roles, and revoked staff do not recover their old assignments on reinvitation.
- Migration `0011_service_counters` and schema drift check passed on the disposable test database. Backend lint/types and 11 focused PostgreSQL and contract tests passed. Web lint with zero warnings, web types/build, 19 unit tests and 12 Chrome tests passed.
- Counter-based token routing, service queue sessions, station availability and public display are still open. No development migration or Phase 1 completion.

## Phase 1: Service queue session lifecycle (review)

- Owners and managers can open, pause, resume and close an individual service's queue session in Queue Command. Reception can view current sessions. A paused session still prevents a second session opening for the same service; closing a session does not change existing slots or reservations.
- Static backend checks passed. The prior full counter checkpoint passed 64 backend tests; the queue-session migration, schema drift check and 12 focused PostgreSQL and contract tests passed afterward. Web strict lint, types, production build, 19 unit tests and 13 Chrome tests passed.
- Next: add general waiting token admission and counter dispatch with an explicit same-tenant/service policy, protection against duplicate assignment and respect for reserved appointments. The new controls do not yet route tokens or enable kiosk/public displays.

## Phase 1: General walk-in waiting tokens

- Reception and other authorized queue staff can issue and cancel anonymous general waiting tokens from Queue Command. No appointment interval is consumed; numbering shares the existing atomic tenant counter. One key per request gives a retry-safe result. Staff lists are bounded and reveal no customer identity.
- Migration `0013_live_waiting_tokens` and schema drift check passed on the disposable database. Backend lint, mypy and two focused PostgreSQL tests passed. Strict web lint, production build (including types), and two focused Chrome tests passed. Latest full backend was 65 tests on the preceding checkpoint.
- No live migration or Phase 1 completion.

## Phase 1: Assigned counter calls against retained walk-in capacity

- Queue Command can call the oldest waiting token using an assigned, free counter and an available walk-in reserve in the same service. The token keeps its number, moves onto the existing service board, and can be started or completed through the booking lifecycle. Starting or extending into a protected appointment is rejected.
- Backend lint, type checking, disposable migration and drift checking, and four targeted PostgreSQL tests passed. Web strict lint and production build/types passed. All 14 existing Chrome smoke tests and the new assigned-counter scenario passed (new scenario rerun after correcting its test locator). Full backend regression: 67 passed.
- Skip/rejoin and queue-only capacity rules remain open. No development migration or Phase 1 completion.

## Phase 1: Assigned counter operator workspace

- Owners can invite a counter operator by verified identity. Acceptance grants the narrow role, not an assignment. Existing managers or owners assign stations separately.
- Operators can open Queue Command, see only their assigned stations, call the oldest walk-in into an eligible reserve, and start, complete or cancel the associated call. They cannot open the general reservations board or the Scheduling Studio.
- Migration `0015_counter_invitations` and drift checks passed on the disposable database. Three targeted PostgreSQL checks, backend lint/types, web strict lint/build/types, 19 web unit tests and 16 Chrome smoke tests passed. The separate workspace-only full regression is unverified after disconnect.

## Phase 1: Missed walk-in recovery

- Staff can mark a called general walk-in not present; its counter and walk-in reserve become available while the skip stays in history. Reception can return it once to the back of the same active business-day queue without issuing a new number. A later call reuses the authoritative booking and records the old and new station/reserve.
- Isolated migration `0016_walk_in_recovery`, schema drift, lint/types, and five focused PostgreSQL scenarios passed. Web strict lint/build/types and all 17 Chrome scenarios passed. The corrected full backend suite passed all 69 tests (including the existing 100-request booking scenario). The opt-in visible Chrome test also verified recovery through the actual local HTTP API and PostgreSQL. Configurable rejoin policy, standalone queue-only capacity, and kiosk remain open.

## Phase 1: Privacy-safe waiting-room display

- Owners and managers can open, replace, or stop a viewer link for one service session. Viewers see only called or serving walk-in numbers and numbered counters. The link expires no later than the end of the business day and stops on closure. Staff names, internal counter labels and reservations are not exposed.
- Migration 0017 and schema drift passed on the disposable database. Ruff, mypy, three focused PostgreSQL scenarios, strict web lint and production build/types passed. The actual HTTP-to-PostgreSQL live Chrome test passed: the viewer showed a called token and cleared after a staff member stopped its link. The full backend regression passed 70 tests and the 17 standard Chrome checks passed. QR tickets and a production pilot remain open.

## Phase 1: Printable walk-in tickets and kiosk intake

- Reception can preview and print an existing waiting token. Only the ticket number and business date print; the rest of the staff page is hidden. Previewing or printing does not create another token or an appointment.
- A kiosk link must be explicitly enabled for a service session. Check-in creates an anonymous waiting ticket using the same server-side queue, without reserving appointment capacity. Retry keys prevent duplicates; after confirmation the kiosk clears before accepting the next visitor.
- The disposable 0018 migration, schema drift, seven targeted PostgreSQL tests, backend lint/types, web strict lint/build/types and 19 web unit tests passed. Both combined live Chrome scenarios passed against the actual HTTP API and database. The full kiosk baseline passed 73 backend and 17 standard Chrome tests. Configurable queue-only capacity, physical printer hardware, and deployment remain open.

## Phase 1: Read-only QR ticket status

- Reception prints a QR with an existing walk-in ticket; the kiosk shows the same QR for the issued or safely replayed ticket. The status page shows only the ticket number, business date, and current status. It sends no staff cookies and cannot issue or edit bookings.
- Applied revision 0019 and checked schema drift on the disposable database. Seven focused PostgreSQL scenarios, backend lint/types, strict web lint/build/types and 19 web unit tests passed. The live Chrome QR workflow passed: an independent decoder read the rendered code, and the status page updated on real cancellation. The full QR regression passed 75 backend and 17 standard Chrome checks. No physical phone camera or production deployment was tested.

## Phase 1: Service operating modes

- Owners can set each service to appointments only, walk-ins only, or both. Existing services default to both. Switching preserves existing bookings and requires an available staffed walk-in reserve for walk-ins-only; appointment-only requires closing an active walk-in queue first.
- Disposable migration 0020 and schema drift, targeted PostgreSQL authorization/capacity tests, booking and replay compatibility, lint/types and production web build passed. Automatic slot generation honors the mode while retaining existing capacity. Live Chrome passed against the actual API/database: mode changes persisted, hid new appointment availability when appropriate, and preserved a confirmed appointment. The service-mode baseline passed 17 standard Chrome checks and all 78 backend tests.

## Phase 1: Appointment waitlist intake

- Customers may join a service and business-local date, including sold-out services, and cancel their own entry. Staff can view a scoped count without customer contact details. Joining does not hold a slot, book, or notify. Expiring offers remain open.
- Migration 0021 and drift verified on disposable PostgreSQL. Three waitlist scenarios, strict web lint/build/types, 19 unit tests, 17 standard Chrome tests, and the live real-API Chrome privacy, join and cancellation scenario passed.

## Phase 1: Branch and resource inventory

- Owners and managers can create and edit branches and equipment, then archive or reactivate them without altering availability or bookings. An active resource prevents archiving its branch. Staff and customers cannot access this private inventory unless their role permits it.
- Migration 0022, drift, two PostgreSQL authorization and concurrency tests, strict web lint/build/types, and the live Chrome create/archive workflow passed. Scheduling based on branch and resource capacity remains open. That integrated checkpoint passed 83 full backend and 19 standard Chrome tests.

## Phase 1: Expiring appointment offers

- Staff can put one published appointment slot on hold for the next matching waitlist customer, up to 15 minutes. Customers explicitly accept or decline on web and mobile. While held, the slot cannot be booked through normal customer or reception flows. Expiration releases it without a scheduled job. No external notifications or automatic booking.
- Disposable migration 0023 and drift, 11 targeted PostgreSQL tests, strict web checks and 19 Chrome checks passed. In visible Chrome, staff issued an offer, another account could not see it, and explicit acceptance produced one confirmed booking. Native build checks and six unit tests passed; real-device review remains open.

## Phase 1: Business Workspace tabs

- The Business Workspace links directly to Overview, Calendar, Reception, Reservations, Configuration, Rolling schedules, Business profile, Service counters, Staff access, Waitlist, and Locations. One authorized panel is mounted at a time. Live Queue remains a separate screen; existing section links still work.
- Strict lint, build and types passed. Four visible-Chrome tests with synthetic fixtures covered all tabs, direct links and history, receptionist restrictions, and Calendar carrying the chosen interval into Reception on a narrow screen.

## Phase 1: Resource-aware appointment availability

- Owners and managers can assign a branch and optional resource when creating individual slots, publishing a batch, or saving a rolling rule in Business Workspace. Receptionists retain unassigned manual slot creation. Customers see the branch display name on the selected time, booking or offer.
- Migration 0024 and drift checks passed on `smartqueue_test`. Seventeen focused PostgreSQL tests covered manager and tenant scope, manual and batch concurrency, buffered boundaries, rolling generation and legacy booking and offer behavior. Backend lint and types, web and mobile lint/types, the web production build, and 25 client unit tests passed.
- Headless Chrome with a synthetic mock API verified the three Workspace forms submit branch and resource IDs, exclude archived branch choices, and clear the resource when the branch changes.
- Cross-branch staff scheduling still uses business-local working hours. Existing archive behavior preserves published slots and bookings. Full post-change backend regression passed on the test database (103 passed, one skipped); native-device checks remain open.

## Phase 1: Customer location filtering

- Web and mobile booking let customers filter the selected day's loaded availability by location. All locations remains the default, and legacy times without a branch remain bookable. Switching location clears the selected time, service, professional, deadline, and risk acceptance before a new selection. The server's booking rules and public API are unchanged.

## Phase 1: Customer appointment rescheduling

Customers can expressly move their own future confirmed appointment to another time for the same business and service. The old reservation stays active on failure. Successful moves keep the old slot in cancelled history and issue one new reference, even when the request repeats. Mobile uses the same explicit confirmation under My Token, preserving an existing finish-by preference unless the customer clears it. Staff-proposed moves, device acceptance and external notifications remain open.

## Phase 1: Appointment QR check-in

- Booking owners can display a five-minute code under My bookings on the appointment's business-local date. Authorized staff can scan or paste the code in Reception, review the appointment and confirm. The check-in and audit commit together. Manual check-in stays available under Reservations.
- Migration and schema drift checks passed on a disposable PostgreSQL `smartqueue_test` database. Sixteen targeted tests passed, including authorization, expiry, code replacement, concurrent redemption, replay, cancellation, rescheduling and the walk-in QR regression. Backend lint and types, web lint, types, build and 21 web unit tests passed.
- The Chrome scenario independently decoded the displayed QR, submitted it as a keyboard scanner would, verified the preview left the booking confirmed, redeemed it over the real HTTP API and rejected replay.
- Native display, physical scanner acceptance and Phase 1 acceptance remain open.

## Phase 1 group and multi-service booking

- Customers can confirm two to five published appointments at one business for themselves or owned active dependents. The API rechecks professional and equipment availability, active location assignments, closures, attendee overlap, account limits and finish-by risk. Bookings and tokens commit together. A matching retry returns the original receipt.
- Web My bookings and mobile My Token show private receipts. Individual changes update the current receipt. Staff can check each appointment in independently without seeing the dependent profile.
- Migration `0029_booking_groups`, schema drift, backend Ruff and mypy, and 11 focused PostgreSQL and contract tests passed. Web lint, types, production build and 21 unit tests passed. Mobile lint, types, 27 unit tests, and Expo exports for Android, iOS and web passed.
- The integrated backend regression passed 156 tests with six environment-dependent media skips. The standard Chrome suite passed 34 tests with 13 opt-in real HTTP scenarios skipped.
- Real HTTP and PostgreSQL browser checks passed for Next.js and Expo web, including private receipts and individual cancellation and rescheduling. Separate mock tests verified finish-by consent and lost-response retry. Whole-group changes, travel-aware cross-branch itineraries for the same attendee, physical-device checks and Phase 1 acceptance remain open.


Staff MFA backup-code groundwork: migration 0038 stores only protected digests and verifies atomic single-use consumption on disposable PostgreSQL. The 51 targeted tests, lint, types and schema-drift checks passed. No recovery UI or API, privileged policy activation, production identity delivery, or development database changes are included.

Test-only backup-code issuance now commits with initial authenticator enrollment and displays once in the owner panel. Verified: 53 focused backend migration/HTTP tests and checks on disposable PostgreSQL, web lint, webpack production build with TypeScript, and 5 synthetic Chrome scenarios without recordings. No recovery endpoint, production identity delivery, enforcement or native check is claimed.

Test-only lost-device recovery proof (migration 0039): a fresh, account/session/business-bound identity proof and unused backup code can record replacement authorization. No session or permission is granted, no authenticator is replaced, and no setup key is returned. Migration, drift check, Ruff, mypy and 54 focused tests passed; database changes were applied only to the disposable MFA PostgreSQL cluster. Replacement completion, revocation, real identity delivery and production enforcement remain open.

Test-only pending replacement setup (migration 0040): the same active owner session can retrieve a pending authenticator key once after verification, only while the original factor is current and the proof is fresh. Only the encrypted seed persists. The original factor and all permissions stay unchanged. Schema drift, Ruff, mypy and 54 focused tests passed on disposable PostgreSQL. New-authenticator confirmation, safe revocation and production identity delivery remain open.

Test-only recovery confirmation (migration 0041): after validating the new authenticator, atomically changes the factor, invalidates backup codes and revokes all sessions and cascaded grants for that account. Uses the login identity lock before locking account sessions, then the existing MFA challenge and factor locks. No new session is returned. All 54 focused tests, Ruff, mypy and schema drift checks passed on disposable PostgreSQL, including concurrent confirmation, invalid code, old grant removal and unrelated-session preservation. The recovery interface, real identity delivery and production enforcement remain open.

Test-only browser recovery finished: owner identity proof, one-time backup code, protected replacement setup, new authenticator confirmation, and the signed-out card. Web lint and webpack build with TypeScript passed, along with six Chrome fixture tests and one real Chrome/local API/disposable PostgreSQL flow confirming old-session invalidation. Browser recording was disabled. No production OTP delivery or rollout; physical-device testing remains deferred.

Business verification intake (migration 0042): active owners can attest existing business details and submit one private, idempotent, audited request. It neither verifies a business nor changes its active status, booking availability or public profile. 55 focused backend tests on disposable PostgreSQL, schema drift, lint/types/build, and two Chrome fixture tests passed. Platform reviewer authorization, evidence review, decisions and public verification remain open.

Test-only business verification reviewer queue (0043): separate fixture-only reviewer grants, no client grant or decision routes, private oldest-first reads (maximum 50), exclusion of own requests and active affiliations. 55 focused PostgreSQL/API and MFA tests, migration/drift, Ruff and mypy passed. No UI or production approvals; evidence review, decisions and public verification remain open.

Reception can explicitly close a missed walk-in ticket without rejoining or issuing another number. Scoped version checks, an audit event and preserved appointment history verified. Six queue/QR backend tests passed on isolated PostgreSQL, with schema drift and Ruff clean; web lint/build and one focused Chrome fixture passed. Broader fairness and physical-device acceptance remain open.

Missed-call acceptance follow-up: both real Chrome/FastAPI/PostgreSQL shift tests passed. The invited receptionist closed the right ticket; an anonymous browser saw the same reference move from Missed call to Cancelled, the next waiter stayed in place, and the original appointment remained confirmed in its original slot. No application code or schema changed.

Local test photo withdrawal now gives an owner a confirmed, audited action to block further private previews and test-cover serving. 17 focused PostgreSQL media tests passed; real ClamAV case skipped. Three Chrome fixture tests passed; web lint and TypeScript, Ruff, mypy, migration and drift passed. Production, physical deletion and public gallery remain open.

## GitHub CI setup repair

At the `b374471` baseline, the contract and mobile jobs passed; backend collection and web typecheck stopped before their full test steps. The repair uses the existing locked `httpx2.Response` type and runs `next typegen` before web TypeScript. No dependency, application behavior, schema or workflow permission changed. Hosted CI remains open until a new development-branch run completes.

Test-only business verification decisions (0045): scoped reviewers can issue one private approval or rejection; authorized owners can read the outcome through the private API and opt-in local view. Production decisions, public badges, reviewer UI and real evidence intake are still open.

Private test reviewer workspace: `/platform-verification` provides a pending list, explicit reason and confirmation for approval/rejection, access-denied handling, and refresh after a competing decision. It requires the existing test API, reviewer fixture grant, Next.js development mode, explicit frontend flag and a loopback origin. Production reviewer provisioning, real evidence and public badges remain open.

Synthetic verification evidence (0046): an opted-in owner can record one private test reference, and an authorized reviewer can inspect it before confirming a test approval. Real evidence handling, scanner/storage, production reviewer grants and public badge release remain open.

Calendar-to-proposal integration: drag or select an eligible confirmed customer appointment, choose a compatible published slot from the calendar, and explicitly review before sending. Fresh availability and the existing booking version/tenant checks run before a proposal; conflicts and customer acceptance still use the existing server workflow. No direct calendar mutation or production rollout.

Missed walk-in recovery: owners/managers can choose same-day, a 5–120 minute window, or no rejoin. Reception sees why a skipped ticket cannot rejoin and can close it when the queue is active. Rejoining still preserves the ticket number, goes to the back, and is capped at once.

Local-only secure gallery controls: Business Workspace → Business profile → Private business photos now lets owners select reviewed gallery images, draft the public test order, remove images, and explicitly confirm a versioned update. A stale save requires a fresh read; managers have no gallery controls. This is not enabled in the phone demo or production. Customer gallery rendering and actual asset deletion remain open.

Customer business gallery (local test): published, sanitized synthetic images appear in the owner-selected order on the matching business profile. The anonymous same-origin request is bounded and periodic refresh removes stale images without blocking discovery or booking. Unavailable, malformed and revoked media fail closed. No native app or hosted demo change.

Withdrawn-photo purge: owner-confirmed test API removes the verified original and
sanitized derivative from private POSIX storage, retaining auditable receipts.
No Windows/production purge, quota reclamation, or backup deletion is enabled.

The owner sees persisted test purge status on a withdrawn photo, must explicitly
confirm file deletion, and can recover from a partially completed purge after
refreshing status. The development UI sends no request for managers or when
unopted; no hosted or native application change.

Scheduling timezone acceptance: extended UTC response formatting to reception
QR preview, proposal and booking timestamps, group forecasts, dispatch previews,
and staff recovery options. The business's timezone still drives the calendar;
the normalized response does not move appointments or change consent.

## Phase 1: Staff waitlist hold receipt
- Completed: Business Workspace switches an issued receipt to "Hold deadline passed" when its deadline arrives, including after a background tab resumes. This is not a claim that the offer expired; the customer may have accepted. Staff are directed to reload availability.
- Verified on Windows: production web build with TypeScript, web lint, 42 web unit tests and 2 synthetic Chrome regressions. No API, database, booking policy or automatic offer changes. Live offer status and automated reallocation remain outside this increment.


## Phase 1: Integrated staff waitlist offer status
- Fast-forwarded the laptop development branch to `00f12a0`. Staff can refresh an existing receipt and see the server-confirmed outcome without exposing customer data or changing bookings.
- Integrated checks: production Next.js build and TypeScript, 42 web unit tests, 8 focused tests on a fresh local PostgreSQL test database, and the actual appointment-offer Chrome flow passed. Automatic reoffers and phase-wide acceptance remain open.


### Review the same waitlist slot after a closed offer
Staff can reload the previous slot from a server-confirmed declined, expired, or revoked receipt. In the shortcut, sending again requires a fresh eligibility preview and an explicit action. Unavailable slots are not selected. Web production build, strict lint, 42 unit tests and 3 synthetic Chrome checks passed. Automatic reallocation remains open.


Real Chrome/API/PostgreSQL reassignment passed: a first customer declined, opening the slot again; review and preview sent no offer; explicit staff issuance reached the next eligible customer, who confirmed the only booking. The third waitlisted customer received no offer. Test cluster was stopped; no development database, booking logic, or remote branch changed.


### Automatic waitlist reoffer groundwork
The internal transaction can stage one replacement hold following a decline or expiry. It rechecks manager authority, slot availability and FIFO eligibility and deduplicates concurrent attempts by predecessor. Eleven focused PostgreSQL tests passed. No runner, tenant opt-in or automatic customer delivery is connected yet.


### Waitlist reoffer opt-in
Owners and managers may explicitly opt in when issuing an offer; existing and manually issued offers default off. A replacement cannot chain further. Verified the migration round trip and schema drift, plus 12 focused PostgreSQL tests. Background triggering and staff-facing controls remain open.


### Automatic waitlist replacement runner candidate (archive 2865d86)
- Implemented candidate: development-only opt-in runner, owner/manager explicit per-offer UI, same-key retry, bounded selection and retry window, inactive-assignment guard. No schema change.
- Archive verification: 42 web unit tests and one isolated SQLite advisory-query test passed; Python/TSX/JS syntax passed. PostgreSQL collection blocked by missing `pyotp`; actual transactions, full lint/types/build and browser tests remain pending. See `docs/phase-1-waitlist-reoffer-runner.md`. Not integrated or Phase 1-complete.

- [ ] Account security increment (`0b8b714` candidate): native review/revoke UI and bearer routes implemented; verify on migrated isolated PostgreSQL, including foreign/current/expired sessions and cross-channel revocation, then mobile lint/types/export and device acceptance.
- [ ] Private media anchored-read guard and explicit attestation/snapshot checks: focused unit tests passed; integrated PostgreSQL and pinned-environment checks pending. Production storage, real professional/business evidence, enforced MFA and recovery rollout remain open.

Laptop acceptance: focused PostgreSQL and storage/session policy checks 39 passed, 1 skipped; Ruff and mypy (59 modules) passed; mobile 44 tests, lint, types, and Android/iOS/web exports passed. No native device or production activation. The integrated waitlist backend also passed a separate default-off / one opted-in replacement startup check on disposable PostgreSQL.

Counter dispatch review is bound to the reviewed station, lane, token and version. Refresh blocks dispatch and drops stale options; missed responses can retry only an identical command with its original key. Production web build, lint and two Chrome checks passed, including out-of-order refresh, stale token, revoked access and retry. No backend dispatch or capacity changes.


### Professional verification intake
A default-off local owner panel and API record one synthetic attestation per professional, reject cross-business and manager access, and flag edited details without altering the original receipt. Migration round-trip and drift, focused PostgreSQL, web build and Chrome checks passed. Evidence submission, independent review, badges and real credentials are not implemented by this change.

Professional verification also has a private read-only local reviewer queue, gated to existing platform reviewers and limited to current, unaffiliated synthetic requests. PostgreSQL and Chrome checks passed and production route returns 404. Neither reviewer decisions nor production credentials are enabled.

Local synthetic professional evidence intake is implemented: the original owner can record one bounded test reference on a current attestation. The private receipt is immutable and not publicly visible. Four targeted PostgreSQL tests passed; migration and browser evidence are recorded in AUDIT_LOG.md. Independent adjudication and production verification are still open.

Professional verification now includes private test decisions by an independent reviewer and a private result for the original owner. Missing/mismatched evidence, changed attestations, denied affiliations and revoked grants do not allow decisions. Real credential verification, live reviewer operations and public badges remain open.

Finish-by consent validation is aligned across booking, reception and customer reschedule. The PostgreSQL regression verified that malformed consent leaves reservations unchanged and a valid retry still works.

Verified customer finish-by risk in real Chrome/API/PostgreSQL: a 30-minute service plus 10-minute buffer stayed unbooked until the customer reconfirmed explicit consent after editing the deadline; only one reservation persisted.

Mobile single-booking review now clears stale deadline acceptance when the displayed estimate or attendee changes. A synchronous submit guard blocks duplicate local actions. The backend remains authoritative; physical device acceptance remains open.

The combined regression found one flaky staff recovery expiry assertion. Fixed the browser test without changing the zero-write requirement. Dedicated media/MFA, opt-in Chrome, physical mobile and production acceptance remain distinct from the standard pass.

Queue fairness visibility: the staff dashboard can read a bounded, manual queue snapshot with oldest issuance and FIFO-head waiting time kept distinct. Automatic fairness intervention and production acceptance remain open.

Busy-shift dispatch now ignores archived capacity. Regression verified that two walk-ins retained FIFO positions while no usable reserve existed, then the oldest received the newly available reserve without changing the confirmed appointment. General starvation prevention remains open.

The queue monitor can distinguish total ticket age from waiting since an actual rejoin. Legacy wait stays unknown. This improves observation; automatic starvation prevention, broader dispatch policy and physical acceptance remain open.

Staff queue guidance now distinguishes absent assigned/free counters from absent walk-in reserves and reports the earliest eligible time. This helps staff act using the existing reserve workflow. No automatic reprioritization, cross-queue capacity allocation or starvation-prevention claim.

Browser session and private media upload responses now consistently emit UTC timestamps. Both regressions and the standard PostgreSQL suite passed under Asia/Kolkata; this is not production identity or media acceptance.

When the walk-in monitor finds no reserve, staff can open reserve setup directly for the authorized business and service. It creates nothing on navigation; staff select a free professional/time and submit an unpublished walk-in interval through the existing endpoint. No booked interval can be reused. Automated capacity allocation remains separate.

Public locality discovery is implemented on web and mobile without location permission. The local-optional waitlist worker was verified through real app startup and explicit customer acceptance; production activation and external delivery remain open. Bounded staff queue priority is implemented without appointment capacity or clinical decisions; automatic capacity creation remains open.

Queue reserve setup can preview a non-overlapping opening within a staff-supplied working window. Using a suggested time populates the form only. Staff still explicitly submit the walk-in reserve; the database rejects a stale overlapping suggestion. Automatic capacity allocation is not enabled.

Owner/manager can now add the earliest safe walk-in reserve in a confirmed working window, with queue need, role and overlap rechecked under lock. Reception retains manual controls. No background allocator is enabled.

Verified test-only mandatory TOTP step-up for staff revocation, including exactly one concurrent removal, counter cleanup, and rollback of both approval and removal on errors. Browser integration, other staff mutations, and production staff MFA remain open.

Staff Access now opens an authenticator prompt only when the server requires it for removal. The UI clears the entered code immediately, sends an approval only to the exact scoped removal, and abandons the flow if staff leave before approval returns. Test-only enforcement remains separately configured and off in production.

## Phase 1: Listed prices and web budget discovery
Owners and managers can set or clear an informational INR service price in Business Workspace → Configuration. Customers can filter eligible published appointments by maximum service price and keep that filter while browsing dates. Existing bookings, capacity and payment behavior are unchanged. Verified against disposable PostgreSQL: migration 0056 round-trip and no drift, 22 targeted tests, Ruff and targeted mypy. Web: strict lint, 42 unit tests, production Webpack/TypeScript build and nine headed Chrome fixture tests. Real browser-to-API pricing acceptance, native price controls and deployment remain open.

## Phase 1: Mobile budget discovery
Mobile Explore displays informational INR prices and carries the optional inclusive budget across availability dates. Clearing it within a business preserves the Explore search. Verified: 49 mobile unit tests, strict lint and typecheck, all three Expo exports, and two headed Expo-web Chrome fixture cases; one opt-in real group-booking scenario skipped. Web: 42 unit tests and production Webpack build. Physical-device and live end-to-end price checks remain open.

## Phase 1: Local independent rating moderation
A separately granted test reviewer can hide or restore a numeric rating on the isolated stack. The public average excludes hidden ratings; authors keep their private score and cannot restore visibility by editing it. Verified: six PostgreSQL/API tests, migration round-trip/no drift, Ruff and mypy, strict web lint, production Webpack/TypeScript build and one headed Chrome fixture test. Production moderator provisioning, disputes and real browser-to-API moderation acceptance remain open.

## Phase 1: Recovery for a single closed branch
The Reservations recovery dialog can search other active branches for the same service, including same-day slots. No original branch means a manual availability check is required. The proposal rejects a branch or resource that became unavailable after preview. Nine PostgreSQL/API cases and one headed Chrome fixture test passed, along with schema drift, lint, types and the production web build. No durable branch-closure calendar or notifications added.

## Phase 1: Finish-by filter in appointment selection
Web and Expo customers can filter the loaded business/day by the later end of the finish estimate. It is an advisory view filter, not a booking deadline or priority claim. Strict lint, web production build/type checks, 51 mobile tests, all three Expo exports and six headed Chrome fixture checks passed. Global finish/wait filters and physical-device acceptance remain open.

## Phase 1: Minimum verified business rating
Web and Expo discovery filter by the unrounded average of visible completed-visit ratings before choosing results. Any rating includes unrated businesses. Verified five focused PostgreSQL/API tests, Ruff, mypy and drift; web production build, mobile lint/types and 51 tests, all three Expo exports, and four headed Chrome fixture checks. Physical-device testing and performance profiling for the optional query remain open.

## Phase 1: Cross-business visit-date discovery
The web and Expo discovery pages can narrow businesses to those with a published appointment on the chosen business-local date, and open availability on that date. Six PostgreSQL/API tests and four headed Chrome fixture checks passed. Strict app lint/types, the production web build, mobile unit tests and Expo Android/iOS/web exports also passed. Physical-phone checks remain open.

## Phase 1: Public discovery skips archived inventory
Public availability omits archived branches and equipment before selecting the earliest business result. Unassigned and reactivated capacity still appears when eligible. Existing confirmed reservations remain intact. Verified with 21 PostgreSQL/API tests, Ruff, mypy, schema drift, and headed Chrome connected to the actual local API/database. No UI or schema change.

## Phase 1: Schedule disruption tracking
The Reservations tracker records and resolves branch closures, staff absences, and equipment failures and previews affected confirmed appointments. The record is private and advisory. Live capacity blocking, automatic recovery, notifications, and customer-facing activation are outside this increment.
Verification: 18 PostgreSQL tests, two headed Chrome fixtures, one real Chrome/API/PostgreSQL flow, strict web lint and production build, Ruff, mypy and schema drift checks passed. No production or development database migration.

## Phase 1: Opt-in disruption appointment blocking
New incidents can optionally prevent overlapping appointments from appearing or being booked. After resolution, existing eligibility checks determine whether a slot becomes available again. Existing appointments and walk-ins are not changed. Automated recovery and live customer notifications remain separate.
Verification: 36 PostgreSQL checks and three headed Chrome checks (one real API/database), strict web lint/build, and migration drift checks passed.

## Phase 1: Approved automatic walk-in capacity
Queue Command lets managers approve or stop a bounded window. Reception and Counter Workspace can use a safe gap on Call Next when no existing reserve is available. Unattended background creation and broader starvation prevention are not part of this increment.
Verification: 10 PostgreSQL tests, 4 headed Chrome checks (one real API/database), strict web lint/build and migration drift passed.

## Phase 1: Protect long-waiting walk-ins
Queue Command shows why an aged next ticket cannot be passed over. The server repeats the check at mutation time, so an earlier open review cannot bypass the protection. No schema change, queue reordering, or appointment writes.
Verification: 7 focused backend and 4 headed Chrome fixture checks passed. Strict lint/build, Ruff, mypy and Alembic drift passed.

## Phase 1: Foreground web waitlist offer alert
The signed-in booking page surfaces active offers and drops them at their expiry. A new banner opens the existing offer review without taking any booking action. External delivery and native foreground alert parity remain open.
Verification: strict lint/build and two Chrome checks passed, including the real local API/PostgreSQL offer handoff and explicit checkout.

## Phase 1: Mobile foreground waitlist offer alert
Signed-in Explore shows new active offers without waitlist expansion or pull-to-refresh. Opening the alert does not book; offer expiry removes fresh confirmation, but an ambiguous acceptance can still be checked using its original request. Physical native acceptance and out-of-app delivery remain open.
Verification: 51 mobile unit tests and two mobile-sized Chrome fixtures passed, with lint/types and Android/iOS/web exports. Physical native behavior is not yet verified.

## Phase 1: Test-only rating disputes
Business Profile supports structured reports and report status. The independent rating moderator can review and resolve those reports; reporting does not affect the public score. The workflow uses the existing local test-only gate. Production activation and external notifications remain open.
Verification: three PostgreSQL/API tests, two headed Chrome fixtures, strict web lint/build, Ruff/mypy and migration checks passed.


## Phase 1: Start an appointment from its reception QR
Reception can scan or paste the customer QR, review the appointment, and start service in one confirmed operation. Existing check-in-only stays available for early arrivals. The short-lived code policy is unchanged; issuing a durable QR at booking confirmation for future visits and physical reception scanner acceptance remain open.
Verification: 16 focused QR, queue policy and scheduling PostgreSQL tests passed. One headed Chrome test using the real local API/PostgreSQL verified start and rejected reuse. Ruff, mypy, strict web lint and production build/types passed. No schema change.


## Phase 1: Live reception QR and clear appointment states
Business Workspace now offers Scan → Review → Confirm with a live camera and desk scanner/paste fallback. Only the decoded appointment code leaves the device. Check-in and service start remain separate explicit actions. A confirmation links back to Reservations or resets for the next scan.
Verification: strict web lint and production build/types passed. A 390px Chromium test against real local PostgreSQL/API denied the first camera request, then decoded QR pixels from a test stream, stopped the camera, verified that preview did not change the booking, started once, and rejected replay. The Realme loaded a USB preview using labeled demo data. The integrated camera flow was verified with a simulated camera stream; the prior standalone live scan already passed on the physical phone.

## Phase 1: Simpler Business Workspace navigation
Overview leads with plain-language daily tasks: see today's bookings, check in a customer, start or finish a visit, and call the next person when queue access allows it. On narrow screens, the existing setup tabs stay one tap away under More tools. Tab URLs, direct links and role boundaries are preserved.
Verification: strict ESLint, production build and TypeScript, and six Chrome operations tests passed, including the 390px layout, deep links, back/forward and receptionist restrictions.

## Phase 1: Customer booking history on web

My bookings groups active, upcoming and past appointments using the same rules as native. Overdue confirmed visits stay visible; completed visits show their recorded finish; failed refreshes do not appear as an empty account. The grouping is read-only and does not change booking actions or API contracts.
Verification: 42 web and 51 mobile Node unit tests, strict web lint, production Next.js and TypeScript build, and three cloud Chromium fixture checks (booking history, rescheduling and proposals) passed. Native device and real API/browser acceptance were not re-run for this UI change.

## Phase 1: Reception booking reference lookup

Reservations can filter the currently loaded records by exact token reference, without writing to the server. The filter clears on business switch and leaves each booking's existing actions intact. Historical lookup beyond the loaded records is still separate.
Verification: strict web lint, production Next.js/TypeScript build and seven cloud Chromium fixture checks passed, including keyboard submit, exact matching, invalid/no results, clearing, and switching between authorized business fixtures with the same token.

## Phase 1: Saved business profile round-trip

Signed-in customers can save an available public profile, open it from Account → Saved businesses, and remove it explicitly. This reuses the existing private favorites API; public availability requests remain anonymous. Verification: strict web lint, production Next.js/TypeScript, 42 web unit tests and 15 cloud Chromium fixture checks passed. No database or native-device recheck for this web-only change.

## Phase 1: Historical staff booking lookup

Exact staff references now resolve beyond the latest 100 reservations using the existing authorized business scope. Older records are read-only in the lookup, and no customer contact fields or booking changes are exposed. Chromium verified the QR-to-lookup flow with the real API and disposable PostgreSQL; PostgreSQL verified the older-than-page case and repeated references in different tenants. Strict web lint, build, 42 unit tests and the Workspace Chromium fixtures passed.

## Phase 1: Cross-platform contract and test media replay

The generated API keeps the documented 422 description independently of Python's standard-library wording. Test-only media purge and status now serialize the same UTC completion timestamp on initial success, retry and refresh, even with a non-UTC PostgreSQL session. No routes, media permissions, deletion protections, or production activation changed.
Verification: standard disposable PostgreSQL suite (Asia/Kolkata session) 302 passed, 29 skipped, 0 failed. Separate clusters passed 22 staff security/verification checks and one waitlist startup test that were skipped in the standard suite. Six media scanner/image cases remain unrun here. Ruff, mypy and schema drift check passed.

## Phase 1: Appointment-day QR available before the visit

Web and native customers can obtain a QR from an eligible confirmed future appointment. Reception cannot preview or redeem it until the business-local date, and the same controls still govern role, tenant, start time, capacity, rotation and one-time use. The UI does not persist the plaintext credential in app storage. The prior five-minute same-day flow remains the default. The customer explicitly requests the QR; none is sent externally.
Verification: 16 focused scheduling/queue/PostgreSQL checks, real Chromium/API/PostgreSQL with QR pixels and refusal before the appointment date, cloud production web build, 44 web tests before receipt hardening, mobile lint/types and 51 unit tests, and Android/iOS/web Expo exports passed. No physical-device check in this run.

## Phase 1: Isolate group-receipt failures from appointment history

Web and Expo now validate the bounded receipt payload. A broken private receipt list shows a local retry and no stale group actions; the separately loaded appointment cards stay usable. Verification: 45 web and 51 mobile unit tests, strict lint/types, production Next.js and Android/iOS/web Expo exports, web and Expo-web browser recovery fixtures, and both real browser group flows against disposable PostgreSQL passed. The physical app and live ClamAV acceptance remain separate.

## Phase 1: Clear individual appointment cancellation

Web My bookings reviews the exact appointment before cancellation and keeps error and retry handling in its card. A confirmed cancellation moves to Past appointments. No backend contract changed. Verified: 45 web unit tests, strict lint and production Next.js/TypeScript, four Chromium fixtures, and the real Chromium/API/PostgreSQL group scenario in which only the chosen appointment was cancelled.

### Listed public business hours
Public business profiles now display optional weekday opening times edited in Business Workspace → Business profile. Editing hours never updates a booking, holiday closure or staff schedule. One same-day interval per listed weekday; branch-specific and native views are separate work.

Mobile Explore shows the selected business's public hours on demand from its availability sheet. Loading, empty and retry states are separate from booking. Expo exported Android, iOS and web; device testing remains pending.

### Mobile single-appointment finish-by input
Explore’s reservation card offers a business-local HH:MM preference for the appointment day or following day, without asking customers to enter ISO timestamps or UTC offsets. Flexible booking and the quick relative choices remain. The app rejects nonexistent, ambiguous, or non-later local times and resets risk consent on edits. Group editing and physical-device acceptance are separate.

Mobile group booking now accepts a separate local date and HH:MM finish-by time. The date defaults to the date of the latest appointment; a later date can still be entered. Changing the deadline requires a new availability review and risk decision. The same group booking key and payload are reused when the confirmation response is uncertain.

### Website finish-by timezone correctness
Single and group checkout interpret manually entered times in the displayed business timezone, not the customer's browser timezone. Nonexistent and ambiguous local times are rejected. For single visits risk consent is bound to the session, attendee, selected slot, deadline and displayed forecast. Reschedule editors are separate.

### Website self-reschedule finish-by
The customer can keep the existing finish-by instant, enter a new time in the replacement appointment's timezone, or explicitly clear it. Changing the deadline or replacement selection resets any risk acceptance. The original booking is retained until the server confirms the replacement. Native and group reschedule editors are unchanged.

### Mobile self-reschedule finish-by
My Token now lets a customer keep, edit, or clear the finish-by preference when replacing an individual appointment. A custom deadline is entered in the replacement appointment's timezone and editing it resets prior risk acceptance. The app does not change a booking until confirmation succeeds. Physical Android/iOS acceptance is separate.

### Listed public branch hours
Business Workspace → Locations now supports publishing separate weekday hours for each active branch. An eligible branch profile shows only that branch's hours and timezone, never copied business hours. The setting does not change staff shifts, queue policy, or availability. Overnight intervals and mobile-specific presentation are separate.

### Branch hours in mobile Explore
The location selection exposes a separate, expandable branch-hours card. If only one named location is available it can be viewed directly. Switching branches removes the old hours, and failures never block viewing or choosing appointments.

### Walk-in ticket status language
Kiosk QR links open ticket status in the selected English, Telugu or Hindi language. Visitors can change language on the status page without getting a new ticket or signing in. The language hint is optional and the ticket reference remains in the private fragment.

### Staff waitlist replacement status
The issuing receipt now shows the direct automatic replacement separately from the original decline or expiry. Status checks are bounded, and manual reissue is not offered while the replacement is active or accepted. This does not activate the development-only worker in production, send notifications, or book for either customer.

### Mobile appointment cancellation review
My Token reviews a single visit before sending the cancellation. The review identifies the appointment and attendee, explains that other group visits stay booked, and requires a fresh review after an uncertain or stale response. The existing server permissions and version check are unchanged.

### Mobile Updates: waitlist offers
Signed-in customers can discover appointment offers in Updates without searching Explore. The alert opens the existing offer review and does not book; expired or unreadable offers do not show an alert.

### Withdraw an unaccepted waitlist hold
Owners and managers can now review and withdraw a temporary offer from its issuing receipt. The appointment is released only if the hold is still active. Existing bookings and the customer's waitlist entry remain intact; a withdrawn offer does not trigger an automatic replacement.

### Recover an active waitlist receipt
Staff can find their selected business's active waitlist offers after a reload. The list shows scheduling details and hold deadlines without revealing the recipients. Opening a receipt rechecks status; it neither changes the offer nor books.

### Repeat a walk-in call from an assigned counter
An assigned operator can show “Called again” once for the same already-called walk-in. It stays on the same counter, retains the original timing and queue order, and does not start service or send a notification.

### Mobile Updates: proposed appointment change
Customers see a pending proposal in Updates and open the existing My Token review. Viewing the alert is read-only, and the current appointment stays booked until the replacement is explicitly accepted. Verified with 62 mobile unit tests, lint and type checks, Android/iOS/web exports, and six Chromium scenarios including real proposal and waitlist acceptance against disposable PostgreSQL.

### Native push pilot
Updates provides an opt-in for appointment changes and waitlist offers on a configured native build. The server encrypts device registrations, suppresses sends after session expiry, and keeps details inside the signed-in app. Dispatch is off by default; physical delivery, persistent consent across sign-ins, and provider receipt monitoring remain open.

### Hold and hand off a called walk-in
Counter Workspace can place a called walk-in on hold before service, transfer the held call to a free assigned counter in the same open service queue, and explicitly resume it. The server checks current business date, version, assignments, service scope and destination occupancy. A hold still occupies its counter and reserved slot; start and recall are blocked until resume. No service-in-progress pause/transfer or automatic reassignment is included.
Verified migration downgrade/reapply and drift, 14 PostgreSQL checks, a follow-up concurrent transfer and busy-destination check, 47 web unit tests, lint and production build, and three Chromium checks. The public board, private QR status and counter moves were tested with synthetic data only.

### Finish-by preference on group reschedule
Group rescheduling accepts an optional business-local finish-by time on web and mobile. Omitted keeps the original preference, null explicitly clears it, and an edited time must follow the latest replacement start. Successful changes update current group and member deadlines without changing the immutable checkout receipt or idempotency rules. The preview reserves nothing and changing the draft clears consent.
Verified 17 PostgreSQL checks plus migration backfill on an existing dated group, 47 web and 63 mobile unit tests, lint/type/build, two web fixture Chromium checks and two real Expo web/PostgreSQL journeys. Physical-device verification remains separate.

### Incident-specific recovery from the affected list
Authorized staff can use the recorded reason to find alternatives directly from an affected booking. Exact lookup and incident scope are rechecked; the read does not reserve anything. A new proposal requires explicit staff review, and the booking can move only after customer acceptance.
Verified 11 PostgreSQL checks, 47 web units, three Chromium checks and the production web build. The real browser scenario used a backup station and confirmed that the original booking moved only after the customer's explicit acceptance. No schema change.

### Estimated finish-by search across businesses
The catalog accepts a selected date plus an optional conservative local finish cutoff. Desktop discovery can carry the cutoff into the business's appointment picker without creating a booking. Forecast bounds return a clear failure instead of an incomplete result.

### Test-only MFA for adding counter assignments
The isolated owner MFA flow verifies the precise member and counter and commits one use with the assignment. Normal operations and production enforcement remain unchanged.
Mobile Explore has parity and carries the cutoff into the business picker. Real Chromium/API/PostgreSQL verification covered the cutoff and adjacent service/date search on web, and an inclusive buffered boundary in differing business timezones in Expo web. Android/iOS/web exports, 65 mobile unit tests, both lints, and the web production build passed. The MFA action and discovery Disruption Tracker regression passed together on PostgreSQL; no production enforcement.

### Integrated counter-approval and contract checks
The browser sends an approval grant only on an exact authorized counter-assignment addition or the existing staff revocation operation. The test-only UI uses an in-memory one-use grant and clears the authenticator field. Three Chromium checks passed, including the real MFA/API/PostgreSQL assignment test and cancellation while verification was pending. Web production build, lint, and 48 web unit checks passed. The full backend sweep had 317 passes, 29 skips, and one stale group OpenAPI snapshot failure; the snapshot was updated for the held-call and finish-by fields, and its unchanged comparison test passed on rerun. No dependencies, production, or hosted checks were changed.

### Operational follow-up and mobile discovery
Disruption proposal status is a private, paginated read of existing issuance records and customer decisions. The Counter Workspace can update an in-progress walk-in's finish estimate while preserving subsequent appointments that use the same shared resource. Mobile Explore professional summaries use only the current public catalog and open filtered availability without choosing a time or booking.
Verified 11 combined PostgreSQL cases (including shared equipment, consent and incident status), an eight-case counter/MFA slice, 48 web and 69 mobile units, lint/types/build, all-platform Expo exports, three web Chromium checks and a real Expo web/API/PostgreSQL professional-summary journey. Migration 0068 adds a scoped index; upgrade/downgrade/upgrade and schema-drift checks passed in isolation.

### Opt-in local acceptance coverage
The repeatable runner passed 22 dedicated security/verification tests and one real waitlist-worker lifecycle test on separate disposable PostgreSQL instances. These cases are normally skipped without explicit local setup. The runner also verified rejection of a non-loopback test target without connecting. Production identity, external notifications and physical-device checks remain separate.

### Premium customer discovery and staff waitlist history
Web booking and the app's Home/Explore now share the black-violet editorial treatment and short, non-looping, reduced-motion-aware entrances. The web phone-width price field wraps without horizontal scrolling. Staff can review closed appointment offers and direct replacement status after reload; the selected business is the security boundary and the list exposes no recipient details.
Verified 48 web and 69 mobile unit checks, four web Chromium checks, and 15 combined PostgreSQL tests for staff history and adjacent offer/waitlist flows. Migration 0069 upgraded, downgraded and reapplied without schema drift on disposable PostgreSQL. Physical devices and production remain unverified.
Final discovery verification also passed both phone-width Expo web/API/PostgreSQL journeys, mobile lint/types, Android/iOS/web exports, and the mobile tab-label viewport check.

### Premium design across WINTERFELL
Extended the original ink-violet and champagne identity to public profiles and Account, Operations and Queue Command, kiosk/waiting-room/ticket status, the test-only reviewer shell and 404 page, and mobile appointment, update, account and availability views. No dependency, API, access, workflow or database changes. Motion never gates controls; public live status changes stay unanimated.
Verified 48 web and 69 mobile unit tests, web and mobile lint, TypeScript, the Next production build and Expo Android/iOS/web exports. Chromium covered 28 web paths with real disposable PostgreSQL kiosk/QR/display journeys, four test-only reviewer fixtures and a production 404 gate for all three reviewer paths. Six Expo web fixtures and three real Expo web/PostgreSQL journeys passed. No physical phone, production deployment or full accessibility audit.

### Keyboard calendar and mobile cancellation acceptance
Fixed focus restoration for the Calendar replacement proposal. Escape returns to the review trigger or Calendar heading, while successful send focuses the result. Verified five Chromium checks, including real Calendar keyboard and staff recovery proposal journeys with explicit consent, and stale replacement rejection using a fixture. The Next production build and 48 web unit tests passed; web lint had the existing unused Clock3 warning.
Two Expo web tests passed against disposable PostgreSQL: explicit cancellation of a single dependent appointment with a second visit preserved, and group rescheduling with a changed finish-by preference only after consent. No removal of eligibility controls, no live provider, no device or production acceptance.

### Split business and branch opening hours
Business Workspace can list two separate same-day ranges, and public web profiles and mobile Explore render both under the weekday. Overlaps and third ranges are rejected. Availability and existing bookings stay independent. Overnight hours are not included. Five backend PostgreSQL tests, two production web Chromium journeys and two Expo web Chromium journeys passed on disposable databases. The latter include real whole-group cancellation that preserved a separate booking. Web production build, 48 web and 71 mobile unit tests, mobile lint/types and Expo web export passed. Web lint retained the existing unused Clock3 warning. No physical device or production acceptance.

### Overnight public opening hours
An owner or manager can publish business or branch hours that close the next day. Web and mobile label this explicitly, and the server excludes overlapping ranges even at the weekly boundary. Opening hours remain independent of actual slots. Six focused PostgreSQL cases, two production-web Chromium journeys and one real Expo web Chromium journey passed. Web build, Expo web export, mobile lint/types and 73 mobile units passed; no physical-device or production acceptance.

### Keyboard-accessible missed-ticket review
Queue Command now reviews the exact missed-ticket number before closure. The Keep button gets initial focus, Keep or Escape returns focus without writing, and explicit confirmation sends the reviewed version. The real receptionist test verified that only the selected missed token closed, the same private QR reported cancellation, the other waiting token and confirmed appointment were unchanged, and the existing rejoin journey passed. Web build and 48 web units passed. No backend policy, release or physical-device change.

### Waiting-ticket cancellation review
Queue Command shows the exact waiting ticket before staff cancel it. Keep or Escape leaves it untouched; explicit confirmation uses the reviewed version and removes only that ticket. Real Chromium and PostgreSQL verified cancellation, preserved an already-called ticket and confirmed appointment, and rechecked missed-ticket closure. A browser fixture rechecked ticket issuance and preview followed by cancellation. Web production build, targeted lint and 48 web units passed. No backend, database, production or device changes.

### Customer waitlist history pagination
Web and mobile load older waitlist entries on demand, keeping active requests first and preserving visible entries if loading fails. Cursor lookups are scoped to the signed-in customer, and viewing history does not book or release a slot. Fifteen PostgreSQL checks and four Chromium journeys passed, including web and Expo web pagination backed by the real test API, staff offer receipt recovery, and retry/reset behavior in a mobile fixture. Web production build, Expo web export, 48 web and 76 mobile units, and targeted lint/type checks passed. No production or physical-device acceptance.

### Published branch address
Business Workspace lets an owner or manager explicitly publish or remove an address. Customers see only the selected branch's public text, labeled as business-provided. Archiving clears the published address and reopening does not restore it. The dedicated PostgreSQL runner passed seven tests and the migration upgrade/downgrade/reapply and schema drift checks. Six web and one Expo web Chromium checks passed, including publish, remove, exact branch switching, and unchanged appointment availability. Web production build, Expo web export, 48 web and 77 mobile unit tests passed. This adds no maps provider, live directions, private data inference, or physical-device acceptance.

### User-initiated map search
Web and mobile branch details can open an external Google Maps search using only the published address. The handoff is absent without a valid published address, sends no origin or customer identifiers, and never opens automatically. Six web checks and one Expo web check passed, intercepting the map launch locally with no external request; 50 web and 77 mobile unit tests and the web build and Expo web export passed. No server API, billing, in-app routing or physical-device verification.

## Phase 1: Reconstructed Locations retry
After restoring the laptop checkpoint, branch equipment retry was rebuilt. Temporary failure preserves the selected branch and prompts a scoped retry. The actual PostgreSQL-backed branch-hours and guarded archival workflow still passes. The rebuild passed three Chromium cases, 50 unit tests, a production build and scoped lint.

## Phase 1: Reconstructed Account saved-business recovery
Restored malformed-response handling, aborted late account requests, and safe removal recovery without repeating a write. Seven built-web Chromium fixtures (including phone-width keyboard and navigation cases), 50 web units, scoped lint, the production build and an independent PostgreSQL favorites privacy regression passed.

## Phase 1: Reconstructed booking waitlist response recovery
The booking page stays usable when waitlist data is unavailable or malformed. Read retry does not book an appointment or accept an offer. Five integrated Chromium checks passed, including two actual API/disposable PostgreSQL flows and adjacent booking-history/expiry coverage. The focused case was rerun at 320 px with reduced motion. Production web build, scoped lint and 50 web unit tests passed.

## Phase 1: Reconstructed walk-in ticket reconnect recovery
Restored localized Check again and immediate browser reconnect in the private ticket status. Six Chromium checks passed including two real API/disposable PostgreSQL kiosk and QR cases, 50 web units, scoped lint and the production build. Physical camera acceptance stays open.

## Phase 1: Reconstructed website booking availability retry
Restored validation and a keyboard-accessible same-date retry before rendering available times. Fourteen Chromium cases passed, including two disposable PostgreSQL real flows; scoped lint, 50 units, and the production build passed. The phone-width check was Chromium only, not native.

## Phase 1: Parallel reconstruction of profile and Overview recovery
Public profiles recover in place after an invalid business response. Staff Overview shows unavailable instead of zero when a board request fails. Twenty-two distinct Chromium cases passed across integration and the focused rerun, including actual disposable PostgreSQL profile/consent and missed-call flows. Fifty units, scoped lint and production build passed.

## Phase 1: Parallel reconstruction of public previews and Reservations
Restored independent read retry for public profile previews and blocked staff reservation writes during failed or pending board reads. The audit includes narrow keyboard recovery, scoped reference lookup, and adjacent local API/PostgreSQL profile consent, location and shift cases. Device and production acceptance remain open.

## Phase 1: Reconstructed mobile availability and grant timestamp handling
The Expo Explore date picker retries safely, and professional summaries remain unavailable until valid availability arrives. Seven Expo Chromium cases, 80 Node unit tests, lint, typecheck and Android/iOS/web bundle exports passed. Nine local PostgreSQL cases and two additional real-browser kiosk/display cases passed, with no migration drift. Native device acceptance remains open.

## Phase 1: Explore photo depth and active-session expiry
Desktop Explore cards have restrained, photo-only hover depth. The title, price and booking actions remain stationary; touch and reduced-motion users get no tilt. A narrow search-grid fix removes 320 px horizontal overflow. Active-session lists show UTC expiry on cookie and bearer routes with no lifetime or permission changes. Seven Chromium cases, 50 web units, the production build, and 21 backend tests passed against the integrated checkout.

## Phase 1: Explore sorting and cancelled walk-in history
Explore sorts by earliest availability or the listed service price shown on a result. It preserves the active filters and booking destination on refresh. Staff have a private, read-only endpoint for today's cancelled anonymous walk-ins in a selected lane, capped at 50. A staff screen and completed-visit history are separate work. Seven Chromium cases, 53 web units, the production build and 15 PostgreSQL tests passed.

## Phase 1: Mobile sorting and staff cancelled-ticket screen
Mobile Explore sorts by soonest availability or the displayed listed INR price. Queue Command lets authorized staff open today's recently closed walk-in tickets for their selected queue. Four Expo Chromium cases and four production web Chromium cases passed, including actual disposable PostgreSQL discovery and staff cancellation. Mobile and web units, builds, lint and types passed. Physical devices and completed-visit history remain open.

## Phase 1: Group receipt and Reception recovery
My bookings keeps one compact group disclosure and validates the receipt before enabling actions. Routine unchanged polls no longer interrupt a review. Reception QR restores keyboard focus after camera close or denial, keeps check-in available when it is too early to start, and does not add a tab or step. Nine distinct production Chromium checks (two with real disposable PostgreSQL), 53 web units, strict scoped lint and build passed.

## Phase 1: Individual appointment recovery and waitlist lapse
My bookings keeps its single Refresh control. When appointment history cannot be verified, last-known cards are read-only; the retry does not reload discovery and an older response cannot override it. An opt-in development-worker regression verifies expiry handoff to the next eligible customer without automatic booking, and no chained offer after restart. Nine distinct Chromium cases, 53 web units, and 30 PostgreSQL tests passed.

## Phase 1: Mobile My Token and Calendar recovery
My Token keeps one appointment-only Refresh action, last-known cards read-only after failure, and old private responses isolated on account switch. Staff Calendar retries the selected date without losing its view or capacity filter. Twelve production Chromium and Expo-browser checks, 137 web/mobile units, both builds, lint and types passed. No physical device was used.

## Phase 1: Account dependent profile recovery
The existing dependent disclosure reloads on open, hides an unverified list and editing actions, and offers one keyboard-friendly retry. Real booking/archive behavior remains unchanged. Three production Chromium checks passed (one with disposable PostgreSQL), along with 53 units, build and scoped lint.

## Phase 1: Preserve branch booking context and retry test evidence
When the limited appointment preview omits an eligible branch, its public profile keeps the verified branch and business-local date in the booking link. No time is selected. Test verification reviewers can retry evidence without leaving the review; eligibility and confirmation stay unchanged. Twenty-six distinct Chromium and 53 web unit checks passed.

## Phase 1: Mobile Updates recovery and sanitized gallery acceptance
Updates distinguishes unavailable proposal data from a verified empty list and retries with one read-only control. Opening the tab again still honors server retry timing. New disposable-stack coverage verifies publishing exactly the reviewed sanitized photo and taking it offline on withdrawal. Nine Expo-browser, 85 mobile unit and 31 integrated PostgreSQL checks passed.

## Phase 1: Responsive overlap acceptance
Added geometry and interaction checks for the customer booking sheet, staff workspace navigation and Expo web booking dates. Native text sizing and the remaining screen matrix are still open.

Queue Command date/search/rail and enlarged-text app tab checks are implemented. The 320 px waiting-ticket confirmation runs with the opt-in disposable API integration test. Real phone scaling and the remaining screen matrix are open.

Localized kiosk actions and Reception QR review now reflow at enlarged text. Test-matrix evidence is recorded in the UI/UX audit; physical camera and kiosk acceptance remain open.

Account review and anonymous waiting-room large text regressions now cover phone through TV-sized browser viewports. Physical display and accessibility verification remain separate.

Scoped large-text checks now cover branch directions/booking links and original-appointment context in the staff proposal dialog. No booking or consent rules changed.

Waitlist review keyboard focus and staff preview validation are implemented with narrow-screen checks. Test data work does not count as production offer delivery.

Narrow self-reschedule retry and private photo review receipt checks are in place. Physical-device and production scanner/storage checks remain open.

Booking headline reflow and disruption inventory retry are implemented. Record equipment incidents only after a fresh branch inventory selection. The responsive audit records verification scope; physical-device and production checks remain open.

Self-reschedule uses separate, accessible finish-by fields; incomplete edits cannot submit, and the explicit Clear action restores focus. Staff retry keeps keyboard focus during repeated inventory failures. Device and cross-engine verification remain open.

Managed business subscription direction: separate operational databases and branded booking sites, with platform-only billing. Isolated demo checks are documented in `docs/managed-business-data-isolation.md`; dedicated application routing, full native backups and production onboarding remain open.

Two individually configured demo APIs now each verify a confirmed booking in their own database and private histories. Managed website routing, centralized entitlement and full backup recovery remain open. The discovery date/finish-by resets restore keyboard focus at all four checked widths.

The demo site registry now maps only ready, explicitly configured keys to a live local catalog. Hosted CI on the last published commit found six web regressions. Repaired the relevant fixtures and the narrow reception layout in the cloud; results are tracked separately from the published commit.

Customer proposed-time review supports keyboard Back without accepting or declining, and repeated kiosk status checks clearly distinguish pending from confirmed data. The fixed-demo rehearsal validates independent API outage and restart; hosted routing, backups and physical device gates remain open.

Independent runs verified native-app proposal review on Expo web, narrow Counter Operator layout and ordinary booking at the unaffected demo during another API's outage. Still open: physical accessibility, production routing, and full backup recovery.

Mobile Explore availability choices reflow without transferring old branch/service/time selections to a different date. Staff closure refresh is retryable by keyboard and does not permit writes from a stale list. PostgreSQL now tests the combined discovery filters and global cap in one journey.

## Business onboarding and platform reporting

Added preparation guidance and an explicit Account application handoff
to all six Business preview steps. Added protected 7/30/90-day UTC
registration chart filters. The separate opt-in PostgreSQL settlement
ledger passed duplicate/concurrent capture and rollback checks. Live
billing and entitlement enforcement are still open.

Verification: 66 targeted PostgreSQL and subscription-policy tests,
54 web and 96 mobile units, 21 web Chromium checks (including an actual
loopback API/PostgreSQL relay), five Expo Chromium checks, and web/Expo
build, lint and types passed. Mobile Explore empty/failed search recovery
now retains search context. Production, provider and physical-device
acceptance are unchanged.

## Invoice preparation and recovery checks

The separate test ledger issues the authorized ₹999 invoice once per
term and does not grant access. Account safely rechecks an unconfirmed
business application. Directory details expand without a read or write,
and My Token prevents stale actions during history refresh. Verified
with disposable PostgreSQL and web/Expo Chromium; provider billing and
physical devices remain outside this run.

## Subscription status and verified group moves

Independent local billing totals and mobile group preview validation
are implemented. Thirty-two targeted PostgreSQL/policy, 54 web and
97 mobile unit checks passed. Fifteen distinct web Chromium cases passed
across separate invocations, including both actual admin journeys.
Two mobile Chromium fixtures and one real disposable PostgreSQL group
move passed. Native-device and production rollout gates remain open.

## Renewal workload, reminder claims and ambiguous offer recovery

Added upcoming renewal counts in the protected test report, a durable
opt-in reminder outbox with exclusive claims, and an unwired owner-only
billing policy. No provider, production route, access change or messages.
Reception handles unrelated QR frames without sending contents or checking
in a customer. Mobile declines verify the exact receipt before showing
success. Keep delivery, provider verification, native and rollout gates open.

Verified: 91 backend policy and disposable PostgreSQL tests; Ruff and
mypy (87 files); 54 web and 98 mobile units; Next build; 9 integrated
Chromium cases plus 6 adjacent reception cases and 8 mobile Chromium
cases in isolated checks. The latter include one real disposable
PostgreSQL decline. Expo web export passed; native device not rerun.

## Existing business application and exact receipts

The public guide links to the private pending application, and the
private test ledger exposes a read-only scoped receipt to server code.
Reminder rehearsal completion is exclusive and does not send notifications.
Mobile acceptance distinguishes an ambiguous reply from a confirmed visit.

Verified: 99 backend policy/PostgreSQL, Ruff/mypy (88 sources), 54 web
units, web lint/build and 14 Chromium (two disposable PostgreSQL).
Mobile: 99 units, lint/types, Expo web, 14 Chromium (one disposable PG).
Real checkout, staff entitlement, delivery, and native checks remain open.

## Business preparation, independent review and private My Token

Test-only preparation checklist saves are versioned and account-bound.
Inactive staff memberships continue to bar reviewing that business.
Admin Directory Find only filters the authorized page and stays local
to the browser. Mobile My Token clears private QR display and pending
issuance during browser page transitions. No production changes.

Verified 14 backend tests with disposable PostgreSQL, Ruff/mypy (89);
web lint, build, 54 unit and 10 Chromium (one disposable API/PG);
mobile 99 units, lint/types, Expo web and 7 lifecycle/QR Chromium cases.
Native device and true browser history-cache coverage remain open.

## Private preparation snapshot and clearer next actions

- Added a test-only, owner-scoped read of an existing checklist for the
  exact pending Business application. No save endpoint or entitlement.
- Account now distinguishes application, verification and subscription.
  Admin directory pagination restores focus near the results.
- A verified empty My Token history offers a direct path to Explore.
- Remaining: test-only Account checklist resume/save integration, real
  verification and billing, and physical native coverage.

Verified: 4 PostgreSQL checks across disposable databases; Ruff and
mypy (90 source files); Web production Webpack/types and 54 units,
17 focused Account/directory Chromium checks plus the isolated real
admin overview journey; mobile Expo web, lint/types, 99 units and five
My Token Chromium checks. No production or device changes.

## Opt-in setup view and conflict-safe draft saves

Account can show an existing saved Business setup for an exact pending
owner application in the test build only; the normal build shows no
control or request. Test-only saves are revision checked: a concurrent
same-revision pair gets one success and one conflict. Account does not
offer editing yet. Mobile Explore respects the server's waitlist read
cooldown after leaving and revisiting the panel.

Verified PostgreSQL (4), Ruff/mypy (90), both web builds, lint and 54
units, 7 opt-in integrated Chromium cases (two real API and disposable
PostgreSQL), 3 default-disabled checks and 7 existing application
regressions; Mobile lint/types, 99 units, Expo web and 15 Chromium.
Live verification, subscriptions and native checks remain open.

## Account setup edit, admin period comparison, and mobile session privacy

Owners can explicitly save the four setup flags on an existing draft in
the opt-in test Account build. Only an exact next-revision receipt
confirms a save. A conflict or uncertain result requires an explicit
reload before editing; neither checklist makes a business verified,
paid, or active. The real disposable PostgreSQL browser scenario verified
save, reopen, stale-version rejection and recovery.

Platform Admin compares complete equal-length UTC registration windows
from the allowed snapshot, showing actual zero or unavailable rather
than guessing. Mobile Account prevents history transitions from
restoring private device rows or a stale revocation review. Native-device,
live verification, billing and entitlement checks remain open.

## Subscription cutoff rehearsal, Business guide, and mobile booking receipt

The disposable tenant and billing tests preserve existing confirmed visits
before and after a verified renewal while another business keeps booking.
The policy denies workspace access at the 72-hour cutoff, without
running route enforcement. Choose and verify bounded continuity for
already confirmed visits before production expiry can be enabled.

The Business guide remembers open guidance until Restart. Mobile Explore
recognizes only the exact confirmed appointment, retains the same key for
a deliberate ambiguous-result retry, and opens My Token from its visible
confirmation. Verified 41 backend PostgreSQL/policy cases and Ruff;
web build/types/lint/54 units and 8 Chromium including real pending
application handoff; mobile lint/types/101 units, Expo export and 5
Chromium including a real disposable API/PG booking and reschedule.

## Exact appointment continuity policy, subscription composition, media fallback

Eligibility for a limited post-grace lookup is now modeled and rehearsed
against an actual persisted synthetic appointment and verified test
billing snapshot. It applies only to one exact eligible booking with
ordinary reception authorization. It does not enable a lookup,
operational access or check-in. Live enforcement and a complete
reception continuity path remain open.

Admin subscription composition shows active plus grace against all
tracked test-ledger businesses and keeps measured zero distinct from
an empty ledger. Missing bundled public business art uses a stable,
localized fallback with booking controls still accessible.

## Private continuity HTTP rehearsal and safer booking controls

The TestClient-only exact continuity read verifies normal authentication,
tenant scope and verified expired term without registering a runtime
route or allowing any mutation. Production enforcement stays off.

Reservations focuses a matching exact reference and keeps the Refresh
button reachable at 320 px with enlarged text. Two real synthetic
businesses using the same numeric reference returned only their own
booking and sent no writes. Mobile My Token marks a decline unconfirmed
until verified from its exact response or an explicit read without
repeating it. Physical device and live continuity remain open.

## Five parallel Phase 1 checks

- Real PostgreSQL group checkout vs dependent archival preserves
  all-or-none capacity and receipts.
- Synthetic gallery withdrawal blocks conditional reads on both public
  aliases while preserving the retained photo. Production scanning
  and storage remain open.
- Web customer declines use an exact read-only recovery; staff waitlist
  counts validate the response and keep the same keyboard retry.
- Mobile archive review identifies the dependent, chooses the safe
  default, and closes when leaving the tab. It does not auto-archive.
- The local verification and privileged MFA regression covered 22
  cases. Real identity delivery and mandatory production recovery
  remain separate acceptance gates.

## Physical test preparation, queue capacity, and display recovery

- Collected a repeatable physical-device checklist for future local
  Android/iOS and camera verification. No device was accessed.
- A standalone real decoder produced metadata-free PNG using an
  available system Pillow. Integrated decoder storage and scanning
  still need the compatible backend and production acceptance.
- Seven PostgreSQL queue/scheduling checks include two professionals
  sharing equipment and a confirmed appointment with buffer. The
  competing reserve uses only safe capacity and one unpublished slot.
- Customer booking shows the selected business-local availability date.
  Waiting-room retry keeps stale tokens off screen. Mobile rating labels
  saved vs unsaved changes and focuses the verified outcome.

## Waitlist restart and local media lifecycle

- A declined offer and an offer that expired while the service was stopped
  each recovered one replacement across real Uvicorn processes and
  disposable PostgreSQL. No booking was created before customer consent.
- A real decoder converted a synthetic JPEG and stripped its metadata
  in the local gallery intake/review/public-read/withdrawal lifecycle.
  The ClamD peers were synthetic; production scanning remains open.
- The 100-concurrent-reception booking acceptance test returned HTTP 503
  `SERVER_BUSY` in both a broad run and a standalone UTC rerun. Keep the
  burst and latency gates open. Admission, rate and connection limits
  were not changed. The three timezone-wire tests and the isolated
  subscription continuity test passed with a non-UTC database session.

- Customers review the exact waitlist service/date before leaving; Keep
  my place performs no write. Mobile receipts explain reception's
  next action and staff-controlled checked-in/in-service states.
- Assigned counters explain the next action while on hold, waiting for
  a reserve, ready, and serving. Resume is not Start; mobile-width
  operator controls use compact spacing and remain keyboard reachable.

## Equipment restoration and expired native sessions

- Tested overlapping equipment faults after staff proposes a new time:
  partial restoration leaves the backup blocked. Full restoration is
  not permission to move the existing booking; an explicit decline
  preserves it and releases the now-eligible backup for another customer.
- An expired native session cannot read the appointment or account
  session list. Fresh OTP sign-in restores access to the same booking
  without reactivating the old session. Physical-device cold restore is
  a separate acceptance check.
- Public branch profiles recover an exact-day preview when a business-wide
  sample omits that branch. They show only matching published times in the
  branch timezone, never select a slot or place a booking.
- Signed-out mobile Updates points to Sign in and withholds private
  information and notification configuration. No push permission prompt or
  native delivery occurs on Expo web.
- Closure and reopening now review the exact business date first.
  Cancelling leaves status unchanged, and uncertain saves trigger a
  read-only check. The Configuration header and neighboring fields no
  longer push the page sideways at 320 px with enlarged text.

## Finish-by bounds, kiosk cooldown, ratings and reminder rehearsal

- A Kolkata visit spanning UTC midnight now has a regression for the
  exact buffered finish-by boundary, route time and a competing booking.
  A quote holds nothing; checkout must recheck and save both or neither.
- Mobile group review labels old/replacement time zones and clears a
  draft deadline when its clock changes rather than interpreting it anew.
- The kiosk distinguishes a confirmed cooldown from uncertain issuance,
  waits for the server delay, and keeps the same attempt for a deliberate
  retry. The public business page offers a refresh when ratings are stale.
- Final subscription reminder due/expiry, deduplication and inactive-hint
  suppression passed with synthetic data. No real reminder was sent.
  Admin aggregate tests now isolate their own fixtures, not shared data.

## Rejoin cutoff and professional verification state

- Duplicate staff rejoin attempts just before the allowed cutoff allocate
  one fresh queue order only. The ticket keeps its number and goes behind
  existing waiters in its service; the neighboring service is unchanged.
- A revoked reviewer cannot change an existing decision. Changed
  professional details hide stale verification evidence/results; archive
  hides the test projection while preserving the historical decision.
  This does not enable production verification or implement expiry.
- On a competing booking, the customer sheet removes the rejected time
  from that open sheet, clears its deadline and consent, and offers a
  scoped availability read. A newly freed time can reappear after
  reopening the sheet. An ambiguous response still keeps its retry key.
- Calendar counts describe the loaded page, not its filtered subset.
  Staff can clear a no-match filter or return from an unavailable later
  page without losing the date or accidentally changing an appointment.
- Mobile group cancellation compares the exact group, each cancelled
  member and its next version before saying the whole group was
  cancelled. Unknown outcome remains visible after close/reopen.

## Branch disruption and expired staff recovery

- Concurrent East branch closure and East checkout serialize: existing
  visits stay booked, unavailable time never partially books, and an
  independent West resource/counter can issue its own ticket only once.
- An expired test-only MFA replacement request leaves the original
  authenticator, active sessions and remaining backup code unchanged.
  Verification used a disposable fixture, not production identity.
- Pending or unconfirmed mobile group cancellation pauses change/check-in
  controls for that group only. Separate appointments remain usable.
  A partial or unchanged refresh cannot clear the hold.
- Anonymous Ticket Status suppresses suspect/stale details if a refresh
  does not match this ticket and local date. Reception distinguishes an
  exact successful QR action from an unconfirmed outcome and offers a
  read-only Reservations check instead of replaying the scan.

## Business preparation and walk-in turnaround boundary

- Completing all four test preparation steps saves the business draft
  but does not grant Operations, Queue or service creation access.
- A late counter start must fit the service and turnaround buffer before
  the next published appointment. Exact fit passes; one microsecond later
  must not start, invent an ETA or change the later confirmed visit.
- Mobile discovery keeps branch, service and finish-by filters when
  eligible professionals change. A withdrawn draft time is not
  automatically restored. Any available changes only the professional.
- The public setup guide separates new applications from checking a
  pending one. No payment, verification or workspace access is started.
- The local subscription dashboard distinguishes a verified empty
  ledger from unavailable data and a populated ledger's measured zero.

## Waitlist priority, private review roles and deadline navigation

- Disposable PostgreSQL verifies normal cancellation restores waitlist
  priority on a separate eligible opening without disrupting an existing
  hold; customers still individually confirm their own offers.
- Downgrading a manager to receptionist leaves the login usable but
  removes private photo preview and approval access immediately. An owner
  can still review the same synthetic photo.
- Mobile Updates opens and focuses the exact active visit from its
  deadline warning without making a booking change. This passed Expo-web
  checks; native handset navigation remains to be verified.
- Queue Command filters already loaded closed tickets by outcome and
  explicitly labels the latest-50 limit. Narrow-screen navigation and
  metrics wrap without changing the assigned-counter layout or queue rules.
- Booking availability shows a focus-safe Clear filters action only when
  the chosen filter is no longer listed. It keeps the business/date
  and does not select or confirm a replacement time.

## Appointment read recovery and post-grace cancellation

- In the test-only post-grace billing rehearsal, a customer cancellation
  immediately ends the limited staff lookup, keeps the original ID in
  customer history and does not reopen the appointment after renewal.
- Expo Home hides unverifiable active appointment details and offers a
  read-only retry without affecting public discovery or fabricating an
  estimate. Native handset use is not yet verified.
- Keyboard focus remains on the comparison panel when its branch or
  professional link expires, and Tab reaches the appropriate refresh.
- Fixed a booking race with ordinary inventory changes: booking and
  replacement reject an archived assignment while preserving existing
  appointments. Restoring equipment requires explicit confirmation;
  a previously successful receipt remains replayable.
- Admin overview access rechecks now keep keyboard context and restore
  the selected trend control only if focus has not moved and the new
  snapshot is verified. No metrics or admin capabilities are added.

## Verification lifecycle and focused recovery

- Historical business approval remains on record after suspension but
  does not grant access to Services, verification results or evidence.
  A separate business retains its own access and decision record.
- Archived equipment suppresses new waitlist holds and queued alerts.
  After reactivation, repeated sweeps create exactly one replacement for
  the next eligible customer, with no booking or actual notification.
- Mobile Profile distinguishes confirmed and unconfirmed archives, keeps
  other profiles visible, and moves keyboard focus to the outcome
  without repeating the request. Expo web verified; native remains open.
- Single web cancellation verifies exact booking, attendee, slot and next
  version before updating history. An unconfirmed reply requires a fresh
  read and an explicit action; it is not treated as a cancellation.
- Staff Reservations recovers from a hung lookup in ten seconds without
  clearing the reference or showing stale mutations. Retrying is an
  explicit read scoped to the selected business.

## Shift pause, renewal reads and guided recovery

- Pausing one queue blocks new calls while preserving its earlier
  receipt and allowing staff to cancel the existing call. The next
  ticket remains first after resume; an independent queue keeps working.
- A two-connection disposable test verifies a renewal stays pending
  until settlement commits. The old paid receipt and exact retry do
  not change. No provider or live purchase is involved.
- Mobile routes directly to the appropriate waitlist or offers heading.
  Arrival at an offer does not review or accept it automatically.
- The anonymous waiting-room board now instructs Called/Called again
  to approach, On hold to wait, and Serving that service is underway.
- An owner can continue to the next incomplete item in the verified
  test-only saved setup, without selecting or saving it automatically.
  Completing the checklist does not change application or access status.

## Previously booked visits and push consent

- Closing a booking date after QR preview blocks new reservations and
  preserves the existing appointment. A real receptionist test session
  can check in once, start, and complete that original booking.
- Opting out deletes pending push hints; re-enrollment does not replay
  them. The original appointment remains unchanged, and only a fresh
  proposal produces one local simulated send.
- Staff Calendar’s Today action uses the business-local date when the
  button is activated, even after an overnight session. It does not
  change the selected date automatically.
- Discovery can clear only the business-name search when that text hides
  otherwise eligible results. Search focus, service, place, date and
  finish-by filters are preserved; no appointment selection or request.
- Mobile verifies the exact new appointment receipt before replacing the
  original after a staff proposal. An unconfirmed reply preserves the
  appointment and retains the same consent and request key for a
  deliberate retry.

## Cross-branch and private-workspace recovery

- An interrupted private media finalization keeps its storage charge and
  does not issue preview access. A restarted worker can process another
  upload without reclaiming an uncertain job. Orphan recovery and live
  scanner/storage acceptance remain open.
- Weekend group rescheduling rechecks directed travel after a preview:
  a one-minute increase preserves all original visits, and restoring the
  route requires an explicit retry to move the whole group together.
- Mobile budget discovery keeps unlisted prices distinct from a listed
  zero amount. A budget-filtered read with unverifiable prices is not
  displayed as either matching inventory or a verified empty result.
  Checkout totals are unchanged.
- Branch profiles distinguish the business's published hours from
  appointment times and give a keyboard-friendly jump to the preview
  without selecting a slot. The link works when hours are missing.
- Unconfirmed staff removal requires a manual read-only roster refresh
  before another deliberate action. An absent row in a bounded result
  is not proof of removal. No authorization/step-up changes.

## Kiosk lane closure and media readiness

- Disposable PostgreSQL confirms a waiting kiosk token blocks its own
  lane closure. After reception resolves the ticket, closure invalidates
  its kiosk and ticket-status reads; the neighboring lane still returns
  its own existing ticket without issuing a duplicate.
- Recovered all five previously skipped real Pillow decoder checks
  using the cached runtime in an isolated test. Real local ClamAV
  remains unavailable; no production scanner claim.
- Mobile makes the reception QR handoff explicit before any code is
  requested. It explains who scans, what to do without a code, and the
  verified validity window separately from check-in guidance.
- Branch travel settings keep keyboard users in the review workflow.
  After a stale write, focus returns to the manual refresh. A fresh
  version still requires review and explicit confirmation.
- A verified empty date offers a return to the calendar without
  selecting another day or hiding the existing waitlist route.
  Browsing filters are kept; a disappeared appointment and its risk
  consent are not restored by a later poll.

## Phase 1: Waitlist reopen and clearer recovery states
- [x] Cover Kolkata-local closure/reopen and newer staff offer supersession without automatic booking.
- [x] Show distinct upcoming renewal and in-grace workloads without claiming reminders were delivered.
- [x] Show mobile past appointments in accessible batches and require a fresh counter read after an uncertain write.
- [ ] Verify production reminder delivery, real antivirus scanning and remaining native/physical acceptance separately.
- [x] Confirm browser sign-out of another session without risking the current session or repeating an uncertain request.

## Phase 1: Expired selections, weekday navigation and renewal continuity
- [x] Clear unavailable appointments from customer review without resetting browsing filters or carrying consent.
- [x] Preserve the selected weekday across staff calendar navigation and expose mobile group receipt size and expanded state.
- [x] Verify tenant-local reminder eligibility after failed and committed renewal against disposable PostgreSQL.
- [x] Keep a prior-day paused lane from resuming; preserve old tickets and support staff cleanup and closure.

## Phase 1: Reception, release confirmation and tenant recovery
- [x] Recover a stalled QR preview without clearing the code or submitting a write.
- [x] Keep public profile keyboard focus on expiry and confirm declined offers on mobile.
- [x] Verify independent booking receipts after tenant restore and group move rollback after archival.

## Phase 1: Directory, history and saved-property navigation
- [x] Return to a previously visited verification page through a fresh scoped read.
- [x] Keep keyboard focus during waitlist history pagination.
- [x] Cancel a pending mobile availability lookup if its saved business is removed.
- [x] Verify overnight branch hours do not override business-day appointment closures.
- [x] Recover a stalled reschedule lookup without changing the selected date or existing appointment.

## Phase 1: Return-visit history and business preparation recovery
- [x] Verify terminal queue ticket isolation and anonymous board chronology.
- [x] Reveal older web appointments in accessible batches without extra reads.
- [x] Distinguish previewed onboarding guidance from completed application steps.
- [x] Require a fresh inventory read after uncertain writes and fix narrow branch-select overflow.
- [x] Bound mobile dependent-profile lookup with deliberate retry and no write.

## Phase 1: Date closure and grace boundary acceptance
- [x] Verify a single appointment move rejects a closed business-local date and succeeds once after reopening.
- [x] Verify that a confirmed visit at a synthetic grace cutoff remains in customer history but is outside the limited staff read.
- [x] Guide keyboard users to confirmed single-booking receipt and back to the selected counter after cancelling approval.
- [x] Bound mobile filtered search without discarding filters or auto-retrying after timeout.

## Phase 1: QR fit, identity rehearsal and gallery withdrawal
- [x] Keep the mobile receipt QR inside its card at narrow enlarged widths.
- [x] Require deliberate confirmation for web offer release.
- [x] Verify fresh test authenticator recovery after an expired setup and preserve the other published gallery photo during a test purge.
- [ ] Production identity, mandatory MFA, real scanner/deletion path and physical device acceptance remain open.
- [x] Keep keyboard context through the test-only owner authenticator flow and describe the available test recovery accurately.

## Phase 1: Waitlist recovery and setup/scan isolation
- [x] Require deliberate entry refresh after an unconfirmed waitlist write.
- [x] Preserve keyboard focus when changing draft hours ranges and announce first mobile Updates read.
- [x] Verify independent same-owner test onboarding drafts and scan-outage privacy without enabling production.

## Phase 1: Queue-only cutover, rating draft and private scan retry
- [x] Verify queue-only mode preserves already admitted FIFO tickets and replays the original dispatch receipt.
- [x] Verify local rating moderation refreshes filtered discovery only as appropriate.
- [x] Separate the saved rating from a discardable draft on mobile.
- [x] Bound private scan status reads and require deliberate verification before review.
- [x] Reset just the chosen service without discarding valid branch or professional context.

## Phase 1: Group operation recovery and explicit rolling review
- [x] Confirm group reallocation is atomic when destination equipment fails after preview.
- [x] Verify scoped republish does not change a separate gallery asset.
- [x] Add a deliberate timeout retry to the web dependent-profile read.
- [x] Allow staff to review Stop/Resume without blocking discovery of an updated rolling rule.
- [x] Recover a stalled mobile group member independently and contain enlarged controls within the member card.

## Phase 1: Account privacy and positive queue continuity
- [x] Require a fresh service-mode read after an uncertain save without retrying the write.
- [x] Preserve customer proposal recovery focus and allow mobile session details to be hidden without logout.
- [x] Verify paused-lane completion for already-serving tickets and inactive-business reminder isolation.

## Phase 1: Positive verification transitions and confirmed receipts
- [x] Verify synthetic verification decisions are reflected only in the relevant business without granting access.
- [x] Verify synthetic purge removes bytes but does not refill a tenant's historical allowance.
- [x] Require exact receipt before announcing a proposal move; keep the recovery button visually separate.
- [x] Restore the board when staff clear a reference and keep mobile QR recovery copy free of diagnostics.

## Phase 1: Calendar actions, mobile categories and queue lifecycle
- [x] Group same-interval reservation and replacement controls; exercise keyboard order and enlarged text from 320 to 1280 px.
- [x] Keep a selected mobile Explore category actionable when a filtered result changes, without dropping other filters.
- [x] Verify one successful concurrent counter completion and uninterrupted service for the next visit.
- [x] Verify waitlist exit releases the held offer and rejoin falls behind an existing waiter.
- [x] Keep the keyboard focus destination in sight after a public ticket recheck.
- [x] Rehearse all local schema migrations in both directions and verify non-UTC session timestamp parity.

## Phase 1: Midnight closures, recurring intake, and recovery
- [x] Verify a previous-day appointment that needs time after business-local midnight cannot use a closed date.
- [x] Verify a repeat photo intake after gallery withdrawal requires separate review and publication.
- [x] Bound a pending mobile push settings read and make its retry explicit.
- [x] Make admin chart gaps reflect dates with no report rather than zero registrations.
- [x] Land shared public branch links on the appointment preview after the branch is verified, without stealing focus.

## Phase 1: Waiting-room and waitlist recovery; business receipt continuity
- [x] Separate an active waiting-room connection check from the offline retry wait.
- [x] Bound staff offer-history reads and keep the same page on deliberate retry.
- [x] Keep mobile keyboard focus inside waitlist entries after the last page loads.
- [x] Verify deliberate onboarding draft conflict recovery without granting workspace access.
- [x] Verify a local renewal rollback leaves its receipt pending until explicit successful settlement.

## Phase 1: Kiosk, appointment recovery, and independent business safeguards
- [x] Keep keyboard context during a kiosk recheck and avoid duplicate pending reads.
- [x] End a stalled staff recovery-options read without changing reservations.
- [x] Verify a stalled mobile rating requires a fresh read instead of resubmitting the write.
- [x] Verify staff return does not reopen a branch that remains independently closed.
- [x] Verify a final synthetic professional rejection preserves other pending reviews.

## Phase 1: Complete group receipts and safe account recovery
- [x] Verify complete scope and distinct members of the received group receipt before announcing success on web or mobile.
- [x] Retry an unavailable saved setup in place without enabling a new action or access.
- [x] Keep keyboard users on safe Keep in dependent archive review and return to the same profile.
- [x] Verify Kolkata midnight queue rollover and successful step-up with a replacement synthetic authenticator.

## Phase 1: Verified branch hours and independent recovery
- [x] Verify branch hours receipts before reporting that staff saved the requested hours.
- [x] Show an explicit refresh rather than presenting a contradictory saved-business list.
- [x] Keep mobile Updates keyboard focus on the current status if a proposal expires.
- [x] Verify opposite-direction group travel and stable receipts after changing route settings.
- [x] Verify an interrupted private purge stays closed during suspension and requires explicit recovery.

## Phase 1: Exact appointment lookup, staff recovery, and separate databases
- [x] Let customers filter the loaded past history by an exact appointment reference without affecting upcoming visits.
- [x] Require a fresh counter roster if an accepted update cannot be verified.
- [x] Clear the test subscription snapshot after a browser page restoration.
- [x] Verify a replayed cancellation cannot free another customer's replacement booking.
- [x] Verify one synthetic tenant database can go offline and reconnect without interrupting the other tenant or restarting either HTTP process.

## Phase 1: Booking, waitlist and accessible discovery recovery
- [x] Recover keyboard focus when live booking availability removes the focused time, without selecting one automatically.
- [x] End a stalled staff waitlist count read and preserve filters and keyboard context for explicit retry.
- [x] Make the mobile Explore rating filter keyboard-operable in Expo web with accessible touch targets.
- [x] Verify that disabling queue rejoin and returning a missed ticket cannot produce a conflicting outcome.
- [x] Verify the exact expiry boundary and fresh proof requirement for local privileged grants.

## Phase 1: Evidence for open acceptance gates
- [x] Guard synthetic MFA enrollment and recovery with disposable loopback PostgreSQL storage.
- [x] Keep private media intake queued if the local scanner is not ready at startup.
- [x] Verify a local recovery snapshot refuses a source with an active connection and leaves its neighbor unchanged.
- [x] Record current local mixed-load results without changing admission or pool limits.
- [ ] Meet the representative mixed-load read and booking latency targets, perform the physical-device checks, and finish the production identity, media, and managed data requirements in the acceptance status document.
- [x] Verify offline Android and iOS Expo JavaScript/Hermes packaging and manifest assets; physical runtime stays open.

## Phase 1: Booking cutoff, handoff and local recovery checks
- [x] Verify that a new branch-local closure blocks the whole group checkout if a buffered appointment crosses midnight, and that reopening requires an explicit same-key retry.
- [x] Verify that automatic waitlist reoffer stops at the authorization cutoff after taking the customer lock, without affecting another business.
- [x] Verify that a pending test onboarding draft stays unchanged after a write timeout and can be saved once after an explicit retry.
- [x] Clear private appointment QR data when Android loses focus without a general background event; require an explicit reload after focus returns.
- [x] Distinguish a professional-specific booking handoff from browsing all times when eligibility is uncertain; preserve focus on expiry.

## Phase 1: Calendar review, dependent recovery and mobile branch context
- [x] Prevent sending a pending calendar proposal if a fresh snapshot removes or changes the reviewed booking or replacement; require a new explicit review.
- [x] Require a read-only profile check after an uncertain write instead of retaining the old draft or consent.
- [x] Preserve service and professional filters across a mobile branch change; clear the old time and never silently broaden the search.
- [x] Verify two independent same-business counter lanes dispatch concurrently and preserve a confirmed appointment.
- [x] Pause a private media batch after a scanner outage, leaving later queued uploads for explicit recovery.

## Phase 1: Verified ticket and price displays, proposal recovery, and capacity
- [x] Show kiosk success only for a complete canonical receipt; ambiguous replies require explicit same-request retry.
- [x] End stalled mobile proposal reads and require fresh review and consent after explicit refresh.
- [x] Confirm competing local professional reviewers produce one private final receipt and one audit, without changing a separate request.
- [x] Verify the transition back to hybrid restores unsold appointments only and preserves the original booked receipt.
- [x] Verify budget-filtered listings before showing them, preserve draft search during retry, and distinguish a listed ₹0 from an unlisted price.

## Phase 1: Verified rolling capacity, reception starts and staff access
- [x] Verify rolling generation skips a newly occupied shared resource and a closed local date during explicit resume.
- [x] Verify simultaneous receptionist actions generate only one serving transition for a checked-in visit.
- [x] Require a verified invitation receipt or explicit roster recheck before more staff invitation writes.
- [x] Require a fresh trusted mobile session list before confirming an uncertain revocation.
- [x] Reflect actual administrative registration coverage, without treating missing days as zero or showing unsupported comparisons.

## Phase 1: Tenant recovery, proposal races and verified receipts
- [x] Restore a stopped disposable tenant cluster into a separate same-version PostgreSQL process without interrupting the neighbor.
- [x] Verify concurrent accept and decline yield one decision and one audit; decline never moves a booking.
- [x] Require verified equipment/resource receipts and read-only reconciliation; keep the resource card usable with enlarged phone text.
- [x] Bound mobile single-booking retries and preserve the exact request and key when a receipt is uncertain.
- [x] Clear stale waiting-room calls when a page is left and require a fresh viewer-grant check on return.

## Phase 1: Area refresh, resource spacing and exact time boundaries
- [x] Hide unverified locality results during failure and allow a deliberate same-filter retry.
- [x] Improve large-text phone resource editor spacing without shrinking accessible touch targets or clipping controls.
- [x] Verify outages overlap buffered slots only strictly before the previous slot's protected end.
- [x] Verify simultaneous renewal and test reminder completion cannot finalize a stale reminder lease.
- [x] Filter mobile past appointment history by recorded status while preserving upcoming visits and exact-reference search.

## Phase 1: Closure uncertainty, reviewed reschedules and consent
- [x] Bound staff closure reads/writes and verify canonical closure dates before allowing another write.
- [x] Verify a customer reschedule receipt against the reviewed replacement and deadline before reporting success; retry uncertain results explicitly with the same key.
- [x] Bound mobile push preference changes and require a fresh read after uncertainty without reissuing the write.
- [x] Verify revoked gallery approval cannot be restored by a concurrent selection.
- [x] Repeat the fixed local 100-request workload on two fresh databases after other project test jobs finish; keep missed performance targets open.

### Dec 11 Phase 1 extra batch: verified read and sign-in recovery

- [x] Check bounded membership pagination before offering a new business
  application; do not expose the form from a partial list.
- [x] Prevent stale staff walk-in opening suggestions and preserve inputs
  for explicit retry after a bounded timeout.
- [x] Require fresh mobile OTP for unconfirmed verification; test with
  Expo web and synthetic responses.
- [x] Check independent privileged MFA key material offline and confirm
  that the synthetic path remains disabled in production.
- [x] Check logical recovery client versions without any database access.
- [ ] Real PostgreSQL client tools and a portable logical restore rehearsal;
  actual privileged MFA rollout and native OTP acceptance remain open.

### Dec 11 scheduled Phase 1 batch: branch dates, ticket history and reception

- [x] Explain the receiving calendar's business-local date beside a
  cross-timezone branch handoff without selecting a time.
- [x] Bound staff closed-ticket reads and make retry keyboard-reachable
  without changes to the queue.
- [x] Explain where walk-in status lives and what booked customers can
  show reception when a QR is unavailable on mobile.
- [x] Verify the booked equipment boundary and independent branches
  under automatic walk-in allocation with disposable PostgreSQL.
- [x] Verify that a staff affiliation narrows the test-only professional
  review queue without deciding the request.

### Dec 11 extra batch: readable dates and reversible recovery

- [x] Bound manual Appointment Offers refresh; remove stale actions,
  retain keyboard focus, require explicit retry and existing consent.
- [x] Reflow the mobile visit date above its two navigation buttons.
- [x] Make local test media deletion status agree with the active
  processing guard; preserve explicit owner confirmation.
- [x] Verify that receptionist sign-out immediately ends private
  test-only appointment lookup at the exact subscription grace cutoff.
- [x] Make stale staff reschedule availability retryable after ten
  seconds without sending a proposal or changing the original booking.

### Dec 11 scheduled batch: reachable discovery and safe rolling availability

- [x] Explain verified discovery results and give scoped empty guidance.
- [x] Validate rolling-rule hours, breaks and weekdays before saving,
  and distinguish saved rule hours from generation results.
- [x] Use natural page scrolling for mobile Home discovery cards.
- [x] Check private media directories before claiming a new upload.
- [x] Verify in PostgreSQL that Stop waits for an in-flight refresh
  and prevents future publication without removing confirmed bookings.

### Dec 11 extra batch: clearer status changes and guarded deadlines

- [x] Limit ticket-status announcements to the current state and guidance.
- [x] Label the inclusive seven-day renewal cutoff in the test dashboard.
- [x] Show the latest verified pending proposal expiry in mobile Updates
  and tell users that individual proposals may expire sooner.
- [x] Verify an opted-in waitlist reoffer waits for released capacity and
  still needs explicit acceptance.
- [x] Rehearse MFA seed-key rotation safely in disposable PostgreSQL
  without changing factor/proof state or wiring production.

### Dec 11 extra batch: keyboard continuity and isolated startup

- [x] Preserve Archive confirmation focus and move it to a verified
  receipt only when the user has not moved focus elsewhere.
- [x] Move retained keyboard focus from a counter's lookup to the exact
  token's reserve review without issuing a call.
- [x] Verify the application lifespan's worker selection with synthetic
  settings and no database or provider connections.
- [x] Exercise concurrent dependent archival and reviewed group moves
  on disposable PostgreSQL without partial moves or held capacity.
- [x] Keep the mobile visit-rating panel open until a pending save settles;
  require a checked result before retrying an uncertain write.

### Dec 11 scheduled batch: booking choices and exact service boundaries

- [x] Preserve keyboard focus during a service-mode save and hand it to
  a verified receipt only if the owner has not moved elsewhere.
- [x] Verify the exact no-show recovery deadline in both appointment-capable
  service modes; require explicit staff action, never an automatic no-show.
- [x] Return from customer booking review to the chosen time or a
  safe availability focus target without changing the review.
- [x] Fit mobile professional cards into the booking sheet's normal
  scroll and announce the current filter to keyboard users.
- [x] Verify combined zero-price, rating and tenant-local deadline
  filters through the disposable PostgreSQL public catalog.

### Dec 11 extra batch: clear owner guidance and reviewed assignments

- [x] Return to the active business setup step without losing guidance.
- [x] Review the exact counter assignment before an explicit removal.
  A hidden or interrupted view must recheck the roster rather than replay.
- [x] Show the verified status breakdown of mobile group receipts at a glance.
- [x] Verify suspended tenant media visibility, no neighboring effect, and
  explicit independent verification when first evidence is concurrent.

### Dec 11 extra batch: clear arrival and fair handoff

- [x] Show distinct service names from the verified published professional
  preview without calling it a complete menu or verified credentials.
- [x] Explain the different states created by QR arrival vs starting service.
- [x] Keep mobile Explore sort near the business search and reachable with
  larger text and keyboard, retaining existing filters and selection.
- [x] Verify the held-token handoff requires explicit transfer and resume
  after a lane pause.
- [x] Verify a test preparation save cannot alter the draft once pending
  eligibility has been lost.

### Dec 11 scheduled batch: accessible controls and exact mode transitions

- [x] Preserve focus when clearing just one customer booking filter.
- [x] Verify queue-only cutover revokes pending offers while retaining
  existing bookings and exact receipts.
- [x] Check coverage of recorded physical observations separately from
  Expo Go, desktop emulation and export. Physical checks remain pending.
- [x] Announce complete waiting-room calls and avoid repeating equivalent
  snapshot rows on poll or reorder.
- [x] Require fresh mobile permission when a dependent name changes,
  without a write until explicit submission.
