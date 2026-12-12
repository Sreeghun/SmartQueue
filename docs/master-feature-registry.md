# WINTERFELL — Master approved feature registry

This registry preserves the complete approved product vision and phase grouping. Status describes current evidence, not a completion percentage. Existing [expanded scope](expanded-product-scope.md), product spec, UI design, API contract and earlier audit/testing documents continue to apply. A phase may be labelled complete only when functionality, integration, authorization, migrations, testing, accessibility, performance and documented acceptance are all verified. Provider-dependent features may have a clearly labelled local test adapter; never treat simulation as live operation.

For the current release blockers and what closes each one, see [Phase 1 acceptance status](phase-1-acceptance-status.md).

| Engineering track | Approved requirements | Current status |
|---|---|---|
| 01 Authentication | One identity, customer vs owner/manager/receptionist/counter staff/super-admin role separation, protected routes, persistent browser and native login, OTP resend/expiry/rate limit, account recovery, staff invitations/management, business registration/credential verification and approval, privileged MFA/step-up, session/device controls, user settings and premium authentication. | Cookie sessions, revocation, identity-bound staff invitations and revocation, owner audit, and applications are integrated and locally tested. Native storage and test-only authenticator enrollment are implemented; device acceptance, identity verification, account recovery, granular roles and enforced MFA remain open. |
| 02 Premium UI/media | Original black-violet-silver identity, unified 4.5s cinematic opening (skip/reduced motion), light/dark, editorial/business/professional photos, dedicated profiles and galleries; bento, selective glass, premium typography, floating UI, swipe, parallax, spotlight, magnetic buttons, tilt, spring/stagger/shared-element/morph, pinch, draggable sheets, haptics, pull refresh, animated borders/tokens/waveforms, accessible responsive loading/error/empty/settings. Secure media storage, upload ownership, quarantine, scanning, type/size/dimension limits, re-encoding and moderation. | First premium interface passed prior local tests; original illustration fallback and private scanned photo review are implemented; public galleries and remaining effects are pending. |
| 03 Scheduling | Individual and any available professional, actual dates/times, persistent recurring hours and horizon, edit/stop/resume/replace, holidays/leave/blocked times, resources and equipment, multi-service, families/dependents/groups, multiple branches, appointment-only/queue-only/hybrid, waitlists/expiring offers, deadline finish-by with buffer/range, original start separate from estimate and actual, no silent reschedule, alternatives and consent. | Basic scheduling, protected reservations, deadline estimates, recurring create/edit/stop/resume and date-specific pagination are integrated. Appointment waitlist intake and staff-issued expiring offers are implemented and verified locally; branch/resource assignments and customer location filtering are implemented and verified locally; customer-confirmed moves on web and mobile are implemented for the same business and service; business-local appointment closures are implemented and tested without cancelling bookings or affecting walk-ins; staff proposals with explicit customer accept/decline are implemented for web and mobile; private name-only dependent profiles and atomic group and multi-service checkout are implemented on web and mobile. Whole-group cancellation and rescheduling are implemented. Authoritative directional travel-time checks for the same attendee within a group are verified locally. Broader scheduling acceptance, physical-device acceptance, automated notifications and remaining recovery flows are open. |
| 04 Queue | One authoritative engine for web/mobile/reception/WhatsApp/voice/kiosk, atomic tokens, counters and assignments, FIFO and reasoned authorized priority with audit, starvation/walk-in capacity protection, gap filling without displacing bookings, check-in/call/start/extend/pause/resume/skip/recall/complete/no-show/grace, digital reference/QR tokens, public token-only display, kiosk, offline provisional reconciliation. No AI clinical triage. | Reserved-slot check-in, counter configuration/assignments, session transitions and general waiting-token admission are integrated. An assigned counter can now call a waiting token against reserved walk-in capacity and use the protected booking lifecycle. Counter operators have an assigned-only workspace. A missed called walk-in can be skipped and rejoin once at the tail with the same ticket. Reception can preview anonymous digital queue tickets and operators can configure a scoped kiosk for anonymous check-in. Reception and kiosk tickets carry private, read-only status QR codes. Same-day rejoin has a configurable window or can be disabled; cross-day recovery and broader capacity acceptance remain open. Physical phone-camera checks are deferred. In-app ticket printing is removed; digital tickets and QR remain. The waiting-room projection shows called/serving tokens and numbered counters only. |
| 05 Discovery | Real business and professional details/credentials, branches, location with consent, distance/routing/travel time, services/prices/rating/wait/finish estimate and opening hours, verified completed-booking reviews, favourites, search/pagination/filters/recommendations. | Basic discovery, public descriptions/locality, account-private favourites and completed-booking numeric reviews are integrated. Dedicated branch/professional pages are implemented; published media, credentials verification and routing remain open. Numeric rating hide/restore and private audit exist on the isolated test stack; production moderation and dispute intake remain open. Informational INR pricing and a maximum-price filter are implemented on web and in Expo; staff price editing is in the web workspace. Web and mobile discovery can filter available appointments by service before choosing one result per business. Mobile exports and Expo web verification passed; physical-device acceptance remains open. |
| 06 Realtime | Tenant-scoped authenticated WebSockets, Redis event distribution, transactional outbox and durable replay, reconnect/fallback polling, live queue positions, wait ranges, delay and smart arrival/departure notifications, offline cached/provisional operations, failure recovery, no authoritative offline confirmation. | Polling, event sequencing and partial WebSocket/replay present; distributed reliability and channel delivery open. |
| 07 Business/admin | Premium workspace, interactive drag-drop calendar with conflict validation and confirmation, staff/counters/branches/resources/policies, analytics for utilization/channel/wait/accuracy/no-shows/deadlines, revenue only from actual transactions, platform super-admin separation, verification/moderation/audit/security/support/subscriptions. | Operations calendar, staff roster/invitations, counters, session controls, business descriptions and audit are integrated. Customer, staff/permission, professional, branch, equipment, policy, calendar and media depth remain open; full platform admin stays Phase 2. |
| 08 Agentic AI | English/Telugu/Hindi discovery and booking through authorized tools, confirmation for changes, deadline-aware options, wait and delay prediction, demand forecast, absence/equipment/closure recovery and admin-approved staffing, human handover, no medical advice, no unrestricted access, prompt injection protection, manual operation independent of AI. | Provider interfaces/development mocks only; actual AI tools and prediction pending. |
| 09 WhatsApp and voice | Official WhatsApp and voice-call adapters, conversational booking/cancel/reschedule/status, identity verification, multilingual conversations, consent/opt-out, reminders/human escalation, verified webhooks, replay/idempotency, durable delivery, local simulation without paid activation. | Live provider integrations pending. |
| 10 Payments | Optional deposits, payments/refunds and SaaS subscription billing, authoritative server price/tax/currency/total snapshots (integer minor units), provider verification, order/amount/currency reconciliation, idempotency/replay/authorization, audit, no raw card/CVV, no trust in client payment success. | Pending; no real provider or transaction activation without approval. |
| 11 Production | CI/CD, HTTPS, infrastructure, scalable deployment, accessibility and Android/iOS native testing, load/stress/spike/soak/failover, vulnerability/secret scans, privacy/retention/compliance, branding clearance, monitoring, backups/restore/incident response, independent penetration testing, pilot and release. | Local environment and automated checks exist; production acceptance pending. |

## Final three delivery phases

The numbered rows above remain detailed engineering tracks, not separate user deliveries. Delivery Phase 1 covers tracks 01–05 plus core business operations from 07 (security, performance, reliability and premium design are continuous). Delivery Phase 2 covers tracks 06, 08–10 and remaining analytics/platform administration from 07. Delivery Phase 3 covers track 11 and final cross-platform integration and release verification. The explicitly removed in-app Print action is out of scope; digital tickets and QR remain.

### Reconciled with the owner's master handover, December 7, 2026

Source: the owner's WINTERFELL Master Project Instructions and Implementation Handover, sections 1-32. The original ZIP checkpoint `2c4c1a7` is historical. Actual local branch `development/scheduling-increment` reached `f57afe6` with the integrated candidate, reserved walk-in intake, counter management and queue sessions. The final full backend rerun passed 65 tests; latest web evidence is 19 unit tests, 13 Chrome tests, strict lint, types and a successful webpack build. Mobile lint/types and two unit tests passed at the preceding integrated checkpoint. Migrations 0009-0012 and drift checks were verified only on the disposable PostgreSQL database. Native device/runtime, baseline mixed workloads, and development activation remain separate verification gates.

| Handover areas | Delivery | Acceptance gaps not implied by existing work |
|---|---|---|
| Vision, operating mode and roles (3-4, 26) | 1 for manual operation, 2 for connected channels and complete platform admin | Configurable appointment-only, queue-only and hybrid; branch and professional-specific permissions; actor audit; strong privileged authentication; no URL/client role grant. |
| Discovery, bookings, deadlines (5-7) | 1 | Actual business/location and verification filters; authentic profiles, qualifications and contact/hours; location consent, routing/distance/travel time; pricing and wait/completion filters; family/dependent/group, multiple services, provable resource availability. Preserve original start, do not guarantee finish or boost priority for deadlines, and require consent for changes. |
| Queue fairness, waitlists and recovery (8-10) | 1 deterministic; 2 prediction | FIFO, no starvation, appointment protection, atomic issuance, per-service/professional routing, assignments, transfer/hold/recall/skip/grace; eligible time-limited waitlist offers; expiry/reallocation; deterministic recovery for absence, breakdown and closures without silent changes or clinical triage. |
| Reception, kiosk, public display and dashboard (11-12) | 1 | Reception lookup and walk-in/booking operation, QR/reference/print, multilingual accessible kiosk, token-only display, branches/rooms/resources/policies and full calendar interaction with conflict validation. |
| Premium design and original branding (13-14) | 1 core, 3 final polish | Reuse original assets and both themes; commercial customer/staff/admin and all loading/empty/error/accessibility states; approved motion/gesture catalog, reduced motion, nonblocking approximately 4.5-second intro, fresh-launch-only; no fabricated photography or credentials. |
| AI, WhatsApp, telephone and in-app voice (15-17) | 2 | Official provider adapters, English/Telugu/Hindi, confirmation/consent/opt-out, deterministic local simulation, authorized tools/human escalation, no autonomous irreversible or clinical decisions. |
| Realtime, notifications, offline (18-19) | 2 | Shared authoritative engine, durable replay/Redis failure recovery, scoped notifications/arrival indicators, provisional offline actions that cannot confirm until server reconciliation. |
| Payments, subscriptions and analytics (20-21) | 2 | Verified payment webhooks, server pricing, replay-safe ledgers/refunds, tenant-isolated real data and cost controls. No paid activation without approval. |
| Engineering and delivery gates (22-25, 27-32) | Continuous across all three | Secure images and secrets, tenant isolation, concurrency, free-first design, measured workload targets, exact test/build/product evidence, one consolidated Phase 1 delivery, then independent audit/pilot/release gates in Phase 3. |

The guarded staff walk-in flow is implemented for explicitly reserved capacity: assigned counters can call the oldest waiter and the existing booking lifecycle handles service. The counter-role workspace is scoped to assigned stations. A bounded missed-call flow now supports a same-day, same-number rejoin. Per-service appointment-only, walk-ins-only and hybrid policies are implemented; walk-ins-only still requires explicit staffed reserved capacity. The later tenant policy allows a configurable same-day rejoin window or disables rejoin; cross-day recovery remains open. Automatic allocation remains a separate guarded workflow. A live Chrome test decoded the attendee QR, followed the private status link and observed cancellation. The kiosk intake runs against the same queue and requires a separate explicit, revocable grant. A read-only waiting-room display is available through time-limited, revocable links. This list supplements the existing product specs; it does not replace any of the owner's detailed requirements.

## December 8 integrated evidence

This snapshot reflects local checkpoint a4a7255. Older handover notes above are historical. Coverage below does not remove any approved requirement.

| Track | Integrated evidence | Remaining acceptance |
|---|---|---|
| 01 Authentication | d71b256: native SecureStore with HTTPS-origin binding and server validation on restore; lint, types, tests and native bundles passed. 2756496 and 9886b7e: encrypted MFA factors, single-use grants and guarded authenticator enrollment; targeted PostgreSQL and HTTP checks passed. | Real phone cold start, revocation and backup checks; production recovery, policy enforcement and verification. Guarded enrollment is not production MFA enforcement. |
| 02 Media | f122fed, 6f6bf60, 816ecbc, e8b3008, 38cb4d5: private JPEG/PNG intake, ClamAV/Pillow scan and re-encode, sanitized staff-only preview, explicit revision review and revoke. Real local scanner detected the harmless EICAR fixture and the worker processed a clean synthetic image. Staff review and owner cover controls exercised in Chrome against a fixture API; 0036 and local anonymous cover access verified separately with PostgreSQL. | Publication remains test-only. Gallery, authorized deletion, production scanning/storage and access controls remain open. |
| 03 Scheduling | 4626d2a, 25dd753 and 342c74a: atomic group/multiple-service checkout and private receipts on web and mobile. 27955b5 and b571344: whole-group cancellation and rescheduling, rollback and race tests in PostgreSQL; browser fixtures checked explicit acceptance and retry; Android/iOS bundles built. | Configured directional branch travel for an attendee within a group is integrated at a4a7255; 33 targeted PostgreSQL tests passed and existing appointments remain unchanged. Broader end-to-end and physical-device runtime are open. |
| 04 Queue | b4146f3 and e2f8cdc: appointment QR and staff redemption verified in real Chrome/API/PostgreSQL, including rejection on reuse. Reception can now explicitly start a scanned appointment when due and unblocked, or check in only. The reception panel supports live camera decoding with manual fallback, explicit review and a Reservations shortcut; integrated browser/PostgreSQL verification used a simulated camera stream. b263cdb and d167510: ranked staff-only recovery options; 9886b7e: versioned grace/no-show policy, tested in PostgreSQL. | Broader dispatch fairness and recovery, no automatic transitions implied, deferred physical phone-camera and native acceptance. In-app ticket printing is removed; digital tickets and QR remain. |
| 05 Discovery | 524e31b and a77ba6b: public business, branch and professional details and scoped availability; dedicated profiles verified using public API coverage and Chrome fixtures. | Credentials verification, routing, pricing and moderation coverage. |
| Continuous performance | eacd391: bounded admission. A local before/after 100-request synthetic trial went from 99 timeouts to zero unexpected errors and 20 unique confirmed bookings. Read p95 657.2 ms, booking p95 1130.7 ms. | Integrated 8a46565 rerun: zero errors, 20 unique bookings, reads 691.2 ms and booking 1075.6 ms p95. Both targets remain unmet; also measure on representative infrastructure. See [mixed-load baseline](phase-1-mixed-load-baseline.md). |

Integrated backend regression at code commit a4a7255: 234 passed, 7 skipped, zero failures. Skips were one Windows symlink test, one real ClamAV fixture, and five Pillow-dependent cases. Dedicated MFA database tests ran in this pass. Earlier isolated scanner/image tests cover only the scenarios recorded above.

Current handoff: [unfinished requirements and module ownership](phase-1-module-ownership.md). The metadata-read patch was **not merged**: 27 focused tests passed, but 20 paired benchmark runs did not establish repeatable latency improvement. The original and populated-board median read p95 worsened; [all results](phase-1-metadata-read-results.md) are preserved. Non-critical query/admission/pool tuning is deferred, not removed from acceptance. The [timezone-sensitive API equality investigation](phase-1-timezone-correctness.md) is separate. Private photo review gained Chrome coverage for rejecting non-PNG previews without approval at 1d204cd.
### December 8 UI handoff verification

- Public profiles at `9c9b744`: working global keyboard skip, improved profile/branch previews and business-local timezone labels, checked in Chrome at 320, 390 and 1280 pixels. No change to data, authorization or booking.
- Waiting room at `740e75f`: accessible status and called/serving presentation, runtime validation of token-only snapshots including numbered counters. Invalid, offline and revoked snapshots clear tokens. Verified in Chrome fixtures and a real loopback Chrome/API/PostgreSQL grant-and-revocation flow; no staff names or internal counter labels displayed.
- Kiosk at `c022d84`: English/Telugu/Hindi, verified in Chrome with a synthetic digital ticket. Changing language does not issue another ticket; no physical-device result is claimed.
- Staff can choose and review catalog alternatives in the proposal dialog using the calendar selection component. It uses the existing tenant-scoped proposal route with the booking version; no booking changes until customer acceptance. Chrome fixtures covered keyboard review, same-key retry and unavailable-slot reload. A real Chrome/API/PostgreSQL check covered staff sending the proposal and customer acceptance; 29 web unit tests, lint, TypeScript and the production webpack build passed. Full calendar-grid interactions, real touch-device acceptance and broader scheduling acceptance remain open.
- Isolated Node 24 verification: 29 web unit tests including the standalone prototype, application lint/typecheck, production webpack build, 7 focused Chrome tests, and 1 actual waiting-room Chrome/API/PostgreSQL test passed. No full backend rerun for these UI changes. No performance candidate, deployment or new provider was enabled.

Phase 1 is not complete. No production deployment, live external provider, or production database migration was used. Planned physical device checks were deferred.


## Mandatory cross-phase gates

- **Security:** server-side role, ownership and tenant enforcement, least privilege, MFA privileged roles, session controls, encryption and secrets outside repo, SQL/XSS/CSRF/command/path/prompt injection protection, malicious upload quarantine, dependency/secret scanning, abuse/rate limits, replay protection, concurrency, payment integrity and redacted logs. Review each increment; no weakened tests or insecure shortcuts. Independent penetration testing before production.
- **Performance/scalability/reliability:** bounded and indexed queries, pagination, safe connection budgets and transactions, avoid long-held locks, cache only appropriate data, bounded background queues, backpressure, quotas, retries with jitter, graceful failure, reconnect/recovery, observable latency/error rates. Design for horizontal replication but measure on deployed infrastructure. Test 100 concurrent active users, then 500, 1,000, 5,000 and 10,000 where resources permit; mixed scenarios, contention on one slot, multiple tenants, high WebSocket counts, spike, soak and outage tests. Initial planning targets: ordinary API p95 below 500 ms and booking p95 below 1 s under agreed normal load; <0.1% unexpected errors, zero duplicate confirmed reservations/payments and zero unauthorized tenant exposure. These are acceptance targets, not achieved guarantees. Earlier 100-token and 36-request tests prove only tested scenarios.
- **Free-first/provider independence:** no mandatory paid API subscriptions in development; prefer open/self-hosted tools subject to licensing and resource limits, explicit development adapters, production rejects mocks; no paid provider/real payments/messages/calls without explicit approval. Quotas, per-tenant/provider budgets, cost estimation, duplicate notification prevention, graceful optional-provider suspension and manual booking fallback. External telephony, WhatsApp, payment processing, AI inference/hosting, email/maps/storage may incur usage or infrastructure costs. Never bypass provider terms or public resource limits.
- **Premium UI/accessibility:** every screen including auth/settings/loading/errors is commercial-quality, responsive and accessible, motion respects reduced-motion and performance budgets. No invented ratings, credentials, photos, analytics or guarantees.
- **Integration:** one reviewed integrated patch per phase when practical; actual test results, remaining tasks, blockers and source baseline recorded. No destructive Git/data operations, unapproved deployments or paid activation. Preserve existing bookings, data, secrets and user changes. Keep manual operation independent of AI/communication providers.

### Five-module independent handoff verified locally

- Waitlist: staff can preview anonymous eligibility and expiry counts without holding or booking a slot. Issuance still revalidates eligibility and requires customer acceptance. The read is tenant scoped and no-store. Offer and slot timestamps are UTC on the wire; calendar dates remain business-local.
- Recovery: reason-specific bounded recommendations for delay, closure, staff absence and equipment failure stay read-only. No automatic rescheduling. The later follow-up connects fresh recovery suggestions to the existing proposal review, explicit send, and customer acceptance. The original booking and replacement availability remain unchanged until acceptance.
- Calendar: week overview/day grid with DST-offset labels and distinct capacity states. The workspace owns the selected day even on empty pages and tab remount. Reception handoff retained. Full calendar-grid drag-to-proposal remains open.
- Mobile: upcoming, overdue active and terminal appointment history, actual finish where known, independent concurrent catalog/history refresh and stale-action safeguards. Expo runtime and physical-device acceptance remain recorded separately.
- Public profiles: branch and professional comparisons use published availability, include expiry and retry, and suppress results from previous routes. The generic booking link remains functional. The later follow-up adds validated contextual booking links without preselection or a write. Informational INR pricing has API/PostgreSQL and web/Expo Chrome fixture coverage. Native physical-device pricing, routing, credentials, and production media remain open.

Evidence: all six handoff checksums verified, all five compatible with current Git; 34 web unit tests, web lint, production Next.js/TypeScript build, 12 Chrome fixtures, 34 mobile unit tests plus lint/types, 11 focused PostgreSQL tests in each of UTC and Asia/Kolkata, and two real Chrome/API/PostgreSQL flows covering waitlist preview/explicit booking and staff proposal/customer acceptance passed. No new dependency, schema migration, production release or performance tuning.

Follow-up verification of the integrated application at fc87a6e: full backend pytest on disposable PostgreSQL completed with **225 passed, 20 skipped, 0 failed**. Skips were not counted as passes; the quiet run did not capture individual skip reasons. Android, iOS and web Expo exports passed from the authoritative checkout with existing dependencies. A synthetic Chrome smoke at 390 by 844 checked history loading independently from a failed catalog request, active overdue status, expandable past appointments, failed refresh disabling actions, and retry restoring them. This is not physical Android/iOS verification or production acceptance. The source at d29e308 contains the next two exclusive assignments; no rejected metadata changes were included.

### Contextual booking and staff recovery follow-up

The two supplied patches based on d29e308 were locally checksum-verified and tested on top of df57497. Fixed a professional-profile TypeScript state-narrowing error before integration. Node 24 web lint and production build (including TypeScript) passed. All 40 web unit tests and 26 focused Chrome fixture tests passed, including duplicate, stale, contradictory and foreign discovery contexts; scoped and expired recovery; unavailable replacement; booking-version changes; and same-key retry. Chrome with the real loopback API and disposable PostgreSQL passed two scenarios: the existing manual staff proposal, and a new integrated test that opens business, branch and professional booking links without preselecting or writing, reviews a staff-absence suggestion without writing, explicitly sends without holding the replacement or moving the original, then moves the reservation only on customer acceptance. No backend, migrations, security controls or performance tuning changed. Production, physical-device, broader recovery automation and Phase 1 acceptance gates remain open.


Staff MFA backup-code groundwork: migration 0038 stores only protected digests and verifies atomic single-use consumption on disposable PostgreSQL. The 51 targeted tests, lint, types and schema-drift checks passed. No recovery UI or API, privileged policy activation, production identity delivery, or development database changes are included.

Test-only backup-code issuance now commits with initial authenticator enrollment and displays once in the owner panel. Verified: 53 focused backend migration/HTTP tests and checks on disposable PostgreSQL, web lint, webpack production build with TypeScript, and 5 synthetic Chrome scenarios without recordings. No recovery endpoint, production identity delivery, enforcement or native check is claimed.

Test-only lost-device recovery proof (migration 0039): a fresh, account/session/business-bound identity proof and unused backup code can record replacement authorization. No session or permission is granted, no authenticator is replaced, and no setup key is returned. Migration, drift check, Ruff, mypy and 54 focused tests passed; database changes were applied only to the disposable MFA PostgreSQL cluster. Replacement completion, revocation, real identity delivery and production enforcement remain open.

Test-only pending replacement setup (migration 0040): the same active owner session can retrieve a pending authenticator key once after verification, only while the original factor is current and the proof is fresh. Only the encrypted seed persists. The original factor and all permissions stay unchanged. Schema drift, Ruff, mypy and 54 focused tests passed on disposable PostgreSQL. New-authenticator confirmation, safe revocation and production identity delivery remain open.

Test-only recovery confirmation (migration 0041): after validating the new authenticator, atomically changes the factor, invalidates backup codes and revokes all sessions and cascaded grants for that account. Uses the login identity lock before locking account sessions, then the existing MFA challenge and factor locks. No new session is returned. All 54 focused tests, Ruff, mypy and schema drift checks passed on disposable PostgreSQL, including concurrent confirmation, invalid code, old grant removal and unrelated-session preservation. The recovery interface, real identity delivery and production enforcement remain open.

Test-only browser recovery finished: owner identity proof, one-time backup code, protected replacement setup, new authenticator confirmation, and the signed-out card. Web lint and webpack build with TypeScript passed, along with six Chrome fixture tests and one real Chrome/local API/disposable PostgreSQL flow confirming old-session invalidation. Browser recording was disabled. No production OTP delivery or rollout; physical-device testing remains deferred.

Business verification intake (migration 0042): active owners can attest existing business details and submit one private, idempotent, audited request. It neither verifies a business nor changes its active status, booking availability or public profile. 55 focused backend tests on disposable PostgreSQL, schema drift, lint/types/build, and two Chrome fixture tests passed. Platform reviewer authorization, evidence review, decisions and public verification remain open.

Test-only business verification reviewer queue (0043): separate fixture-only reviewer authorization and private, capped pending reads for active businesses. Verified with 55 focused tests on disposable PostgreSQL, migration/drift, Ruff and mypy: ordinary users denied, affiliated and prior own submissions hidden, suspended tenants hidden, stable capped results, revocation effective and routes disabled outside test. Evidence review, decision recording, public badges and production access remain unimplemented.

Missed walk-in closure: authorized reception staff can close a skipped ticket from the queue workspace after confirmation. The same anonymous QR reports cancelled; the skipped dispatch history, appointment slots and FIFO stay unchanged. Six PostgreSQL queue/QR tests and one Chrome fixture, web lint/build and backend checks passed. No new schema or deployment; broader queue fairness and final acceptance remain open.

Real missed-call acceptance: both opt-in Chrome/FastAPI/PostgreSQL shift tests passed. Receptionist closure updated the original anonymous QR, kept FIFO and preserved a confirmed booking; the original rejoin workflow still passed. Production, physical devices and Phase 1-wide acceptance were not tested by this increment.

Secure media withdrawal (0044, local test only): an owner can explicitly withdraw a photo. Later preview and test-cover reads fail closed; a worker cannot finalize an already-withdrawn photo. Retains private bytes and storage charges. 17 focused PostgreSQL tests and three Chrome fixture cases passed; live ClamAV was skipped. Production rollout, physical deletion and gallery remain open.

Test-only business verification decisions (0045): private reason-coded approval or rejection, one final decision under competing reviews, exact same-reviewer retry, and a scoped owner result. Decided items leave the pending test queue. No production verification, real evidence review, reviewer UI or public badge is included.

Private test reviewer workspace: opted-in local reviewers can list eligible requests and record one reason-coded outcome with explicit confirmation. Authorization remains server-side; the UI clears prior data on lost access or session change and does not retry unconfirmed writes. Production builds do not show the test workspace. No real evidence, public badge or production permission changes.

Synthetic verification evidence (0046): private fixture owner intake and reviewer read; new test approvals require a saved reference. The loopback UI accepts a made-up registry reference only. No files, external registry validation, real documents or production changes.

Calendar moves now open the existing customer-consented proposal flow from the business calendar by drag/drop or button selection. Only the same service in an available published appointment interval can be considered. The current slot remains confirmed and the target is not held. Availability is checked before sending and the backend checks again at acceptance. Native phone acceptance remains open.

Same-day missed-ticket recovery is now tenant-configurable with a bounded window or disabled setting. A second miss or elapsed window stays visible for staff closure. Rejoining always puts the existing ticket at the back, protects appointment capacity and uses no new public number. Cross-day recovery remains disabled.

Test-only business gallery (0048): active owners can explicitly publish, reorder or remove up to six currently approved, tenant-matched sanitized photos. Public fixture routes expose only ordered IDs and verified PNGs; withdrawal, review revocation and corrupt bytes fail closed. PostgreSQL migration upgrade/downgrade/re-upgrade and drift, Ruff, mypy, and 16 focused tests passed (1 real ClamAV test skipped; synthetic scanner fixture used). The local Business Profile owner UI now stages up to six approved images, supports reordering/removal/clearing, and requires confirmation before a version-checked save. Chromium covered stale saves, revoked images and manager/API denial with fixtures. Customer business profiles now render the ordered sanitized gallery on the opted-in loopback test stack. An unavailable or withdrawn photo does not block the profile or booking. Native gallery rendering, persistent byte deletion and production scanner/storage/serving remain open.

Withdrawn-photo byte purge (0049, local POSIX test only): exact verified original
and derivative can be deleted after explicit owner confirmation. Durable
intent and completion support safe retry and preserved review/audit history.
Production lifecycle and quota accounting remain open.

The local owner UI now confirms test purge and shows the durable completion
receipt again after navigation or refresh. A storage failure requires checking
status before an explicit retry. The browser flow is verified with synthetic
fixtures; the real destructive operation remains confined to disposable POSIX
backend tests.

Scheduling timezone parity: receipt, proposal and staff arrival/recovery read
models emit UTC ISO timestamps consistently, while window selection and displayed
timezone remain business-local. New PostgreSQL regression coverage verifies a
read-only reception QR preview and stable booking/proposal deadlines and replay.
This is not a full audit of all API timestamps.


### Staff offer receipt status (`00f12a0`)
Business Workspace shows server-confirmed status for the issued receipt, with scoped manual refresh and bounded visible polling. No automatic reoffer, notification, booking change or customer details. The local Chrome/API/PostgreSQL acceptance flow passed; automatic offer reallocation remains open.


Staff can review the same slot after a server-confirmed closed offer, with fresh availability and eligibility checks before any explicit reissue. This does not automate offer reallocation.


Automatic waitlist reallocation is partial: the internal one-off replacement transaction is implemented and verified on PostgreSQL, including concurrent replay, tenant scoping, decline, expiry and revocation. Tenant opt-in and a background trigger are still open; no automatic delivery or booking occurs.

One-time, manager-authorized reoffer opt-in is persisted and defaults off. PostgreSQL verifies older offers are unchanged, only the original authorized issuer may run a replacement and concurrent replays do not create multiple holds. Scheduler and staff UI remain pending.


Waitlist runner candidate (2865d86 archive): a bounded, local opt-in background sweep and explicit manager/owner authorization UI are implemented for review. No automatic booking or outbound message. Isolated advisory-query and web unit tests passed; real PostgreSQL, UI/build and integrated acceptance remain open. Production runner and broader automatic waitlist policy are not enabled.

Account/security candidate (`0b8b714` archive): bearer-only session listing and explicit other-session revocation in native profile share the existing browser account policy. Private-media anchored reads require both secure flags, and synthetic verification approvals reject changed attested business details. Focused unit checks passed; PostgreSQL/browser regression and native export/device acceptance pending. This does not activate production MFA, identity/evidence providers, public verification or production media storage.

Counter stale-review protection verified in Chrome: changed token ID/version invalidates reviewed reserves; refresh blocks submitting; older responses cannot reopen stale controls, and identical uncertain retries keep their key. Existing FIFO and capacity rules are unchanged.

Local-only professional verification intake is verified on disposable PostgreSQL and Chrome fixtures. The owner request and its snapshot remain private. No real evidence intake, independent credential review, or public verification is enabled.

Professional test reviewers can now read eligible synthetic requests. A changed snapshot or reviewer affiliation removes the request from visibility; Chrome confirms revoked access clears rendered rows. Production route remains disabled; independent decisions and real evidence are still open.

Professional credential verification remains partial: a gated local owner can attach a synthetic reference to an unchanged attestation; the independent reviewer queue is read-only. Production evidence, independent decisions and public verification remain open.

Professional credential verification remains partial. Gated local synthetic intake, evidence and independent reviewer decisions are implemented, including owner result retrieval. Real credentials, production policy and public verification remain open.

Scheduling: single-booking and reschedule acceptance now require a JSON boolean for explicit finish-by risk consent. Existing deadline estimation and remaining broader acceptance are unchanged.

Scheduling acceptance: verified single-customer finish-by estimate, consent reset after deadline change, and exactly one persisted booking in real Chrome, local API and disposable PostgreSQL. This does not cover native or production acceptance.

Mobile single-booking finish-by review binds consent to the displayed estimate, slot, attendee and deadline. Unit/lint/type checks passed; physical mobile acceptance remains open.

Queue fairness: staff can observe read-only waiting counts and queue aging. Rejoined tokens do not imply continuous waiting; dispatch ordering and capacity are unchanged. Starvation prevention remains open.

Queue dispatch progress: archived resources and branches are excluded from offered walk-in capacity and rejected under lock on confirmation. FIFO and booked appointments are preserved. Broader fairness intervention remains open.

Queue wait after rejoin: the observer reports elapsed minutes since an authorized rejoin when recorded, and deliberately leaves legacy timestamps unknown. No priority or capacity behavior changed.

Queue dispatch guidance: the staff-only monitor now gives the observable blocker or the earliest explicit walk-in reserve. Existing FIFO and tenant-locked confirmation are unchanged. Automatic starvation prevention and dynamic allocation policy are not complete.

Manual walk-in capacity recovery: a current no-reserve warning links to the scoped reserve form. The existing locked scheduling endpoint rejects overlapping appointments and only creates new explicit capacity after staff confirmation.

Phase 1 functionality: published-locality discovery filters combine with service on web and mobile. Owner/manager one-shot queue priority is audited with a protected FIFO head and no appointment displacement. The actual default-off local waitlist startup and customer consent path were verified against disposable PostgreSQL; production activation, device acceptance, and dynamic allocation remain open.

Manual gap finding: staff can preview the earliest fit including buffer, without reserving or shifting any appointments. Ongoing work and overlapping resources are checked conservatively. Verified local scope only; working hours are supplied by staff and automatic allocation is open.

One-shot queue capacity: an owner or manager approves a window and the server adds at most one walk-in reserve only when needed. Existing bookings and queue order are untouched. Continuous unattended capacity allocation is not enabled.

Staff security: test-only exact-action MFA is now wired to staff removal and verified under rollback and concurrent use. Regular production behavior and login remain unchanged; production enrollment/recovery, UI and broader action coverage are open.

The staff screen now handles the test-only staff-removal step-up end to end in the browser UI, without saving temporary codes or grants. Other actions, general login enforcement and production activation remain open.

- Single-branch recovery now offers explicitly assigned alternatives at other active branches of the same business, without changing or holding a booking. The local API consent flow and Chrome fixture passed; incident tracking and broader disruption policies remain open.

- Web and Expo appointment selection now filter the currently loaded business/day by the conservative finish estimate. This is not a globally ranked finish search, a stored deadline, or a queue-priority change. Global wait and completion filters remain open.

- Web and Expo discovery support an optional minimum verified business rating. Visible ratings are averaged before choosing the available result per business; unrated businesses remain visible without the filter. PostgreSQL and browser fixture checks passed.

- Discovery supports filtering across businesses by the customer’s selected visit date, in each business’s local timezone, before the result limit. Web and Expo carry matching results into the existing business-local appointment picker. Verified with PostgreSQL and headed Chrome fixtures.

- Public appointment discovery now skips slots tied to archived branches or equipment before ranking and pagination, while preserving existing reservations. Verified against PostgreSQL and the real local Chrome/API workflow.

- Disruption tracking: private, audited branch closure, professional absence, and equipment failure records with an affected-appointment preview. Recording or resolving is advisory only. No automatic availability blocking or appointment moves; the existing explicit consent workflow still applies.

- Disruption scheduling: owner/manager opt-in blocking is wired into new appointment availability, checkout and waitlist offers. Existing incident records default to advisory, and existing bookings and walk-in capacity remain intact. Automatic recovery and live notifications remain open.

- Queue capacity: a manager-approved, limited window can create an unpublished reserve as part of an assigned counter’s Call Next. It preserves the current head and existing appointments, creates nothing when an ordinary reserve is available, and has no unattended worker.

- Long-wait protection: the next waiting walk-in cannot be passed over by a new priority action after 30 minutes of measured current wait, or when a legacy rejoin makes the wait unknown. Queue Command shows the reason. Already-approved priority, existing appointments and normal dispatch are unchanged.

- Waitlist delivery: active offers are discoverable on the signed-in web booking page while it is visible, including those arriving after page load. The alert expires locally and only opens the existing manual review. No email, SMS, WhatsApp, push or background-tab delivery.

- Mobile waitlist receipt: foreground Explore now alerts signed-in customers to new active offers and uses the existing manual review. It preserves exact acceptance retries for uncertain outcomes; no notification permission, background polling or external delivery was added.

- Rating disputes: an owner/manager can flag a numeric rating version for independent test review. Reports do not change visibility; only the independent reviewer can hide the current version. No customer identifiers or production activation.

- Web appointment history: shared native and web grouping keeps overdue active visits visible, with distinct upcoming and collapsed past lists. Verified with the production web build and Chromium fixtures; this is not a new server or native-device acceptance result.

- Reception booking lookup: staff can find an exact reference within the selected business's loaded Reservations list. No new public lookup, database reads, booking changes or access grants. Browser fixture verified business switching and overlapping token numbers; older records beyond the loaded list are not covered.

- Favorites on web: signed-in customers can save a dedicated public business profile, view it from Account and reopen it without starting a booking. Signed-out browsing makes no private favorites request. Verified in Chromium fixtures; no new backend or deployment.

- Reception historical lookup: exact booking reference now checks the full selected business history through the staff API. Older results remain read-only. PostgreSQL verifies a booking beyond the recent page and colliding references in separate businesses. No customer names, public lookup or changes to reservation state.

- Advance appointment QR: web My bookings and native My Token offer a one-time appointment-day code after a future visit is confirmed. Early and wrong-business scans cannot alter the booking. The browser/API/PostgreSQL flow and dedicated appointment-day service tests verify the boundary. Native package exports do not imply a physical phone scan.

- Customer cancellation: the web card now explicitly reviews the visit and keeps unrelated group appointments unchanged. Confirmed in a real browser with the disposable scheduler database.

- Business discovery opening hours: public web profiles show explicit business-local hours maintained by authorized managers or owners. Unlisted hours remain unknown; neither customer appointment slots nor internal schedules are republished as hours. Later local verification covers split daily hours on web and Expo web for business and branch listings. See later overnight-hours coverage; physical-device acceptance remains open.

- Mobile opening-hours parity: Explore reads listed hours only when requested, without credentials or booking writes. Expo web and the real PostgreSQL-backed API verified the explicit hours, error recovery and unchanged time-picker access. Earlier Android/iOS bundle export passed. See later split-hours verification for branch coverage; physical-device acceptance remains open.

- Mobile finish-by booking UX: single appointments accept a plain business-local time on the appointment date or the next day, keep the original appointment start separate, and require fresh explicit risk consent after edits. Booking API, server-side risk enforcement and idempotency are unchanged.

- Mobile group finish-by booking UX: the group reservation can use a readable local date and time rather than an ISO timestamp. The latest appointment anchors the timezone and the lower bound. Staff permissions, transactional checkout, dependent privacy and exact retry behavior are unchanged. Group rescheduling and physical devices are separate surfaces.

- Web finish-by booking UX: single and group checkout use the displayed business timezone, including when the visitor is in another timezone. The server still receives an absolute instant and enforces booking and risk rules. Single-visit consent expires when its displayed forecast or attendee changes. Existing appointment dates and reschedule inputs are unaffected.

- Web individual reschedule displays the existing deadline in the replacement appointment's timezone without rounding the stored instant. Edits use that timezone and invalidate prior risk acceptance; customers can explicitly clear the preference. This does not change staff proposal rules or native/group reschedule screens.

- Mobile individual rescheduling accepts a custom replacement-local date and time. Omitting the edit preserves the prior instant, clearing it sends an explicit null, and changes require a fresh risk decision where the server detects risk. Existing group and staff proposal rules are unchanged.

- Owners/managers can explicitly publish and clear one opening interval per weekday for a branch. Only already eligible public branch profiles display these hours. They never infer hours from staff schedules, inherit business hours, or change a booking.

- Mobile Explore displays branch-local opening hours on demand for a named appointment location. It looks up the exact branch without authentication, never substitutes business-wide hours, and keeps appointment selection independent of hours. Native hardware acceptance is separate.

- The kiosk's English/Telugu/Hindi selection now carries into its walk-in status QR and link. The status view translates all six queue states and recovery messages. Locale selection is presentation-only; it does not issue a ticket, change queue priority, or attach staff credentials.

- Waitlist staff receipts distinguish the original offer outcome from the single automatic replacement's confirmed state, with no customer identity or new action. The local worker's opt-in and transactional consent protections are unchanged. Production operation and outbound notifications are not enabled.

- Mobile My Token now shows the exact service, appointment reference, business-local time and dependent, when present, before individual cancellation. Keep appointment does not write. Stale or uncertain responses require refreshed history; the existing version-checked API changes only the confirmed visit, not its other group members.

- Mobile Updates shows a foreground-only alert for valid active waitlist offers. It opens the existing Explore review, preserving explicit acceptance and exact retry behavior. Malformed snapshots do not produce alerts or offer actions. This is not background, push, SMS, or WhatsApp delivery.

- Business Workspace waitlist receipts let owners and managers withdraw a live temporary offer after review. The action is version-checked, tenant scoped and audited. It releases only the selected hold, races safely with customer acceptance, and neither removes the customer from the waitlist nor creates a replacement offer.

- Business Workspace can find and reopen active waitlist receipts after reload, in earliest-expiry order. Lookup is tenant scoped and read-only, capped at 50, excludes expired or withdrawn offers and never shows customer identity. Existing rules still govern withdrawal and acceptance.

- Assigned counter operators can repeat one already-called walk-in before starting service. The existing anonymous display shows “Called again” without exposing names, changing the original call time, reshuffling the queue or adding an extra booking. Transfer, hold and external announcements remain separate.

- Cumulative web acceptance verified a single dependent booking with business-local finish-by, cancellation, another customer's explicit waitlist acceptance of the released slot, exact retry, and QR-code check-in followed by start and completion. Separate-tenant reads remained scoped. This covers one production-build browser journey with disposable PostgreSQL, not native or deployed acceptance.

- Mobile Updates now shows pending appointment changes while the customer is signed in and viewing the foreground tab. The alert opens My Token without changing the appointment. Expo web with disposable PostgreSQL verified a new alert arriving after opening the tab, no proposal exposure to a separate customer, and retention of the original slot until explicit acceptance. No background or external notifications, production, or native-device acceptance is implied.

- Phase 2 early work: opt-in native push pilot for proposed appointment changes and waitlist offers. It uses session-bound encrypted device registrations and generic, non-sensitive alerts. Delivery is off by default. PostgreSQL and simulated transport verification do not satisfy physical delivery, durable device consent, or production rollout acceptance. See [Mobile push pilot](mobile-push-pilot.md).

- Assigned staff can put today's already-called walk-in on hold before service, move it while held to another free assigned counter for the same open service queue, and explicitly resume the call at that counter. Token identity, reserved slot, professional and waiting order do not change. The public board and private ticket page show an anonymous hold; no reschedule or new dispatch, and no transfers after service starts.

- Whole-group rescheduling can keep, replace or explicitly clear the group finish-by preference. Web and mobile interpret a replacement finish-by in the business timezone and invalidate earlier review after edits. New preferences apply to all replacement visits; omitting the field preserves existing group and individual deadlines. The original checkout receipt stays immutable for retries. Previews are read-only and new times are committed together only after explicit confirmation and any required risk consent.

- Disruption Tracker now opens reason-specific recovery directly from an affected booking. Staff can review alternative branches, professionals or equipment without copying a booking reference. The incident, booking and suggested alternative are rechecked before a new proposal; expiry, resolution, or mismatched scope stops a stale send. Existing reservations move only after explicit customer acceptance. Bulk or unattended recovery is not implemented.

- Discovery can filter across businesses for a buffered finish estimate on a selected visit date. The time is local to each business; ambiguous times never match. Matching runs before grouping and result limits, with an explicit narrow-your-search error when safe forecast bounds are exceeded. This does not reserve an appointment or set an actual booking deadline.
- Adding an assignment to a service counter now has an independently tested, test-only authenticator approval gate. Grants are single-use and bound to the exact counter, staff member, business, action and signed-in session. This does not activate production MFA or cover all privileged actions.

- Staff can reopen a disruption and see the customer decision for proposals sent from it, even after resolution. The list remains read-only and excludes customer identity or unrelated proposals.
- Counter Workspace shows the current projected end of service and lets staff update the minutes remaining. The server keeps future published or reserved appointments safe for the same professional or shared equipment; it does not move bookings.
- Mobile Explore offers optional professional summaries from fresh, published appointments for the selected business and day, including services, specialties, locations and next available time. “Show times” narrows the list and clears any old selection without booking. It does not imply credential verification or use private inventory.

### Customer discovery and staff waitlist history additions

- Premium customer discovery: booking web and mobile Home/Explore have a consistent new visual hierarchy and a single reduced-motion-aware reveal. Booking rules and access controls are unchanged. Native-device appearance remains unverified.
- Staff waitlist: closed offers and direct replacement status are now readable after reload, scoped to the selected business. Includes no recipient details and performs no booking writes.

### Product-wide premium design pass

Visual refinements cover web discovery, public business/professional/branch profiles, account, Operations, Queue Command, kiosk, waiting room, ticket status, and shared test-only reviewer presentation. Mobile Home, Explore, My Token, Updates, Profile and the appointment picker share the same look. No access or workflow changes. New routes, release accessibility audit and physical devices remain separate.

### Calendar consent and mobile cancellation acceptance
- Business Workspace Calendar supports a keyboard-selectable replacement and returns focus to the initiating control when the review closes, or to the sent confirmation after submission. The real browser/PostgreSQL journey confirms preview and Escape do not write, sending does not move the original or hold the replacement, and only customer acceptance changes the confirmed slot.
- My Token cancellation review passed in Expo web with the real API and disposable PostgreSQL: a dependent's visit shows the original reference and business-local time, Keep sends no write, and explicit confirmation cancels only that visit with its expected version. A second visit stays confirmed. Physical-device acceptance remains open.


### Split public hours and whole-group cancellation acceptance
- Owners and managers can publish up to two non-overlapping ranges per weekday for both a business and a branch, such as morning and afternoon hours with a lunch break. Web and Expo web group both ranges under one weekday, use the listed local timezone and never infer appointment hours. At this slice the API rejected overlap, a third range, and overnight ranges. The later overnight-hours update retains overlap and range-count validation. This is public display metadata, not an availability or reservation rule. No new migration.
- Real Expo web cancellation verifies the Keep action is read-only and explicit confirmation cancels all reviewed group members in one version-checked request; an unrelated booking retains its time and status. This adds verification, not a new cancellation policy.


### Overnight public opening hours
Business and branch listings can show a range that closes after midnight. The editor previews when the range closes the next day, and customer web profiles and mobile Explore label next-day closing. The API rejects equal times, overlaps across adjacent days and across the Sunday–Monday boundary, and more than two starts on one weekday. Adjacent intervals may touch. The business or branch timezone remains authoritative for the displayed hours; this metadata does not define appointment availability or take booking capacity. No migration or new API field.


### Missed-ticket closure confirmation
Queue Command gives reception staff an accessible review of the exact missed ticket before closing it. Keep is the default focus, Keep or Escape makes no changes and restores focus, and an explicit close submits the reviewed ticket version. If the ticket disappears or the queue becomes unavailable in the current view, confirmation is disabled. The server, rejoin policy and authorization are unchanged; the real test verifies that only the selected ticket closes, its private status QR reports cancellation, another ticket remains waiting and an existing appointment remains booked.

### Waiting-ticket cancellation confirmation
Queue Command reuses the accessible ticket review for a currently waiting walk-in. The review identifies the exact ticket and explains that other tickets and appointments are unaffected. Keep or Escape does not write. Confirmation applies the reviewed version to the existing waiting-ticket cancel endpoint. A stale or missing row in the visible waiting list cannot be confirmed. A successful cancellation removes only that waiting ticket; focus moves to the waiting-list refresh control. Missed-ticket closure remains a separate, explicit action.

### Customer waitlist history pages
Signed-in web and mobile users can request older entries without losing the current list. The 25-entry UI page keeps active entries first; the server retains its 100-entry default for other clients. Customer-bound cursors preserve the active-first, newest-first order with a stable ID tie-breaker. A cursor outside the signed-in account returns the same not-found result as an unknown cursor. Loading is read-only, and failed pages do not erase visible entries. This does not change offer eligibility, staff counts, appointment availability or notifications. No schema change.

### Explicit public branch address
Owners and managers can publish or remove a branch street address. A new location starts without an address, omitted updates preserve it, explicit removal unlists it, and archiving clears it so reactivation never republishes it implicitly. Only the existing eligible public branch read exposes the explicitly entered text. Web and mobile label it as business-provided, without verified directions, coordinates or third-party lookups. No appointment availability, hours, capacity or role changes. Migration 0070 adds one nullable column.

### Optional map search for a published address
The branch detail pages offer an explicit Google Maps search for the visible, business-published address. The shared formatter uses the fixed Maps search host and encodes only that address. WINTERFELL does not request device location, provide an origin, call a maps API, add tracking parameters, or open an external service before a customer acts. No action appears for unlisted, invalid or overlong addresses. This is not a verified map pin, in-app routing, booking integration or travel estimate. [Maps URL contract](https://developers.google.com/maps/documentation/urls/get-started).

### Branch equipment read recovery
The Locations tab offers a keyboard-accessible retry for a failed initial read of the selected branch's equipment. It preserves branch selection and issues a single scoped read without a write or full inventory refresh. Reconstructed after cloud restore and verified in Chromium, with separate live disposable PostgreSQL regression for branch hours and archival.

### Saved-business recovery after cloud restore
Account validates the private saved-business list before rendering controls. An ambiguous removal must be followed by a read-only refresh before another write. No API, storage, or authorization change. Reverified on the restored web app and separately checked private favorites in disposable PostgreSQL.

### Booking waitlist response recovery after cloud restore
Invalid waitlist option, entry or offer payloads no longer reach state used by booking screens. Read retries recover in place, a real empty list remains distinguishable, and a stale offer confirmation is closed. Confirmed and uncertain mutation receipts keep their existing handling. No endpoint, booking action, storage or authorization changed.

### Walk-in ticket reconnect recovery after cloud restore
Ticket status offers localized manual recovery and immediately rechecks after browser reconnection. Recovery reuses the current read, clears stale display during outages and does not retry a closed reference. The existing private fragment, credential-free read, and terminal and booking policies are unchanged.

### Same-date website booking retry after cloud restore
Website discovery and the appointment picker reject malformed catalog snapshots before rendering choices. The scoped picker keeps business/date on read retry and will not offer mismatched data. Existing contextual fallback, checkout consent, and server behavior remain unchanged. Mobile parity is not claimed in this rebuild.

### Public profile and staff Overview recovery after cloud restore
Business, branch and professional pages validate returned public business facts and preserve the difference between unavailable and genuinely missing. Staff Overview distinguishes pending or unavailable counts from actual zeros without disabling quick links. Retry is read-only; no booking, permission, or API behavior changes.

### Public preview and Reservations recovery after cloud restore
Public branch and appointment previews validate and retry independently and do not enable a booking from unavailable data. Staff Reservations keeps exact lookup readable during a failed or pending board read, but service actions and existing cancellation/no-show reviews require a fresh matching booking version. No API, permission, or data changes.

### Mobile availability and management grant time recovery
Mobile Explore validates appointment data before browse, search, the date picker and the Saved business entry; retry keeps scope and preserves explicit booking consent. Kiosk and waiting-room management consistently return the same UTC expiry on creation and read, without changing lifetime, authorization or public visibility.

### Explore motion and active-session timestamp parity
Premium UI now includes scoped, photo-only depth on fine-pointer Explore hover without moving labels, prices or actions. The effect is absent for reduced motion and touch; 320 px simulated touch and real desktop Chromium interactions passed. Native motion remains a separate requirement. Account active-session lists serialize expiry in UTC on both account transports; disposable PostgreSQL confirmed identical instants across UTC and Asia/Kolkata. TTL, roles, storage and cookie policy are unchanged.

### Explore ordering and staff cancelled walk-in history
Customers can order validated Explore results by soonest availability or the INR service price shown, with unlisted prices last; sorting is local to loaded results and does not add calls or change the booking context. Ratings are not returned by the catalog, so highest-rated sorting is not included. A staff-only same-day, lane-scoped history returns up to 50 cancelled anonymous walk-in token numbers and UTC cancellation times. The API is tested; staff UI and completed-visit reporting remain open.

### Staff cancelled-ticket UI and mobile ordering parity
Queue Command now exposes recently closed tickets on demand to authorized staff (cancelled anonymous walk-ins from the selected queue and business day only). Only public token numbers and local closure times are shown; the scoped list does not write or change dispatch. Mobile Explore shares the website's soonest and displayed-INR-price order semantics with responsive touch targets and tested web keyboard controls. Rating sort, physical native interaction and completed-visit history remain open.

### Compact group-history and reception recovery
Private group history uses one disclosure; unchanged polling does not close a review, and changed or unreadable data cannot leave old receipt actions usable while checking. Reception camera close/rejection returns keyboard focus without another screen. Explicit review and confirmation remain required, and early start refusal still offers Check in only. Actual synthetic QR flow and private group checkout passed with disposable PostgreSQL; physical camera acceptance remains open.

### Single-appointment history and waitlist development acceptance
Appointment history validates new data before enabling actions. The existing Refresh is read-only and stays keyboard accessible; last-known cards are view-only during failed verification and cannot reappear from a superseded account read. The opt-in development worker now has an actual PostgreSQL lifespan regression covering expiration, FIFO reoffer without automatic booking, and one-shot behavior across restart. Production operation and real delivery are not enabled by this test.

### Mobile booking recovery and date-scoped staff Calendar
My Token retries just private appointments, keeps verified cards read-only after failure and prevents an earlier account from restoring rows after sign-out. Staff Calendar retries the date in place with the same view/filter and does not change appointments. A real disposable-database test confirmed a staff proposal leaves the original booking untouched until customer acceptance. Device and production sign-off remain open.

### Account dependent profile recovery
The dependent profile list only reports empty after a valid authenticated response. Failed or malformed reads show one retry and no stale profile actions. Browser recovery and real dependent booking/archival passed against a disposable database; physical device and production sign-off remain open.

### Branch booking handoff and synthetic reviewer read recovery
Branch booking hands off a verified location and date if the limited public preview omits that branch. It never preselects a time and rechecks availability on booking entry. The synthetic local reviewer workspace can retry a failed evidence read without changing the selected decision reason or eligibility. Real identity and evidence verification remain separate production requirements.

### Updates proposal retry and sanitized gallery lifecycle
Mobile Updates distinguishes verified no pending changes from a failed check, keeps one read-only retry, and does not bypass the server's cooldown on tab return. Local gallery verification uses a real image decoder and synthetic scanner responses to show that only reviewed sanitized bytes are published by the owner, and withdrawal blocks public reads. Production scanning, independently verified scanner identity, storage, and native delivery acceptance remain open.

### Mobile dependent profiles and staff kiosk controls: response recovery

Mobile Profile now rejects incomplete or malformed dependent lists without showing them as empty or permitting a change against them. The same private list decoder protects Explore. Expo web add/archive with disposable PostgreSQL and a focused retry, account isolation and uncertain-write fixtures passed; 86 mobile unit tests, lint and TypeScript passed. Physical native acceptance remains open.

Staff kiosk management now clears an expired or unconfirmed link, requires a fresh status check before another change, and never automatically repeats issuance or revocation. Production webpack build and scoped lint passed; 320/390 px browser fixtures, adjacent kiosk language coverage and the real disposable PostgreSQL one-ticket/revocation path passed. Five targeted database tests passed across dependents and kiosk with no migration drift. No change to kiosk authorization, grant expiry, ticket allocation or production access.

Mobile navigation: all five labels fit at 320 and 390 px, with no change to tab identity or workflow. Expo Chromium verified keyboard focus and the light/dark colors behind the rounded corners; native physical-device insets and assistive gestures remain unverified.

### Mobile waitlist and staff waiting-room response recovery

Mobile replaces unverified waitlist data only after validating the response. An uncertain change requires one explicit read-only reload before another join/cancel; it is never sent again automatically. Verified reload preserves a still-eligible selection. Actual Expo web/API/PostgreSQL exercised history, join and cancel with no new booking and a separate offer that booked only after explicit acceptance. 87 mobile units, lint, typecheck and Expo exports passed.

Staff display management clears Open and Copy if expiry or an uncertain change makes the link unusable, and requires a fresh status check before another change. The anonymous projection and authorization are unchanged; only numbered counters and tickets are displayed publicly. Production webpack, lint, four Chromium checks including actual display/revocation with disposable PostgreSQL, and six targeted PostgreSQL tests across waitlist/display passed with no migration drift. Real hardware release acceptance remains open.

### Saved businesses and listed-price recovery

Mobile Saved businesses now validates private data and distinguishes verified empty from unreadable, without blocking Explore discovery. The list is re-read before another action after an uncertain change; no write is automatically repeated. 89 units, lint, TypeScript, Expo web export and five root browser checks passed, including actual PostgreSQL removal and a separate existing waitlist flow. Native operation remains unverified.

The staff listed-price editor checks the current service price before permitting another edit after an uncertain write, including when the server reports the same version. Malformed receipts do not determine the displayed price. Actual Chromium/API/PostgreSQL verified exact minor units and no automatic write replay after a lost response. Production webpack build, scoped lint, five web browser tests and three focused database tests passed. The public budget fixture now uses the real catalog response shape; no change to checkout, payment behavior or permissions.

### Completed ratings and rolling-schedule recovery

A completed-visit rating now distinguishes an invalid read from no prior rating and verifies an uncertain save with a read-only check before another edit. The active session and booking still scope every read and write; no public aggregation, eligibility or moderation changed. Actual Chromium/API/PostgreSQL verified a completed visit and exactly one rating write with a simulated lost response. Web unit, lint, TypeScript and production webpack checks passed.

Rolling schedules now distinguish unreadable data from verified empty and serialize polling, editing and recovery. After an uncertain stop or update, staff explicitly recheck the saved rule; previous published intervals and confirmed bookings remain unchanged. Two viewport fixtures, eight adjacent Operations checks, and actual Chromium/API/PostgreSQL stop recovery passed. Four focused database tests and schema drift checks passed. Physical devices and production operations remain separate.

### Mobile completed ratings and anonymous closed-ticket outcomes

My Token now lets signed-in customers rate an eligible completed visit. Its disclosure fetches nothing until opened; only the authenticated booking is ever read, and uncertain writes require an explicit verification read. Expo web and the real disposable PostgreSQL flow verified that only one rating was written after a lost response. 90 mobile units, lint, types and Expo web export passed; physical Android/iOS remain open.

Staff Queue can now include same-day completed and cancelled anonymous walk-ins in one read-only, capped list. It uses the actual completion time of the linked walk-in booking and omits appointment/customer/staff details or records from other queues. The cancellation-only API remains compatible when the opt-in parameter is absent. Production webpack, scoped static checks, Chromium/real test API and PostgreSQL passed; no migration, role change or change to dispatch. Dates beyond today and broader reporting remain open.

### Mobile device review and owner verification request recovery

Account Security confirms only the specific reviewed non-current session, with Keep as initial keyboard focus. Backgrounding clears the active review, and uncertain revocation requires a fresh scoped list. Actual Expo web and disposable PostgreSQL verified one revocation after losing its response while the current session remained usable. 90 mobile unit tests, Expo export and scoped static checks passed; native hardware and assistive technology remain open.

Owners now get explicit verified request or unavailable status, and an uncertain submission cannot repeat without a read and fresh attestation if still unsubmitted. Actual API/PostgreSQL verified one persisted request and no public verification or booking change. Production webpack, lint and five browser cases passed. The optional local reviewer UI and production identity/evidence gates are unchanged.

### Branch appointment hints and professional test-request recovery

Mobile branch details now show an explicitly published next appointment in branch-local time, separate from opening hours and not a reservation. The hint expires and can be rechecked without selecting or booking a time. Actual Expo web/API/PostgreSQL displayed distinct India-local times for two branches. 91 mobile unit tests and targeted keyboard/touch fixtures passed; physical devices were not tested.

The professional verification test request validates status and receipt, distinguishes absent from unreadable and requires a scoped read after an unconfirmed write. The actual opted-in loopback workflow verified recovery without a duplicate request; a separate production-build Chromium check verified the test UI and reviewer route stay unavailable. No real credentials, public verification, schema, allocation or authorization changed. Seven focused PostgreSQL tests and schema drift check passed.

### Responsive no-overlap acceptance (partial matrix)

Customer discovery and booking review now keep Refresh and Close reachable under large text, with the modal review focus inside the scrollable content and the exit outside it. Staff Workspace navigation wraps labels to their own cards rather than letting them spill across fixed tracks. These are targeted layout changes; booking APIs, persistence and access policy are unchanged. The Expo browser suite now checks date controls at different widths and font sizes and retains five-tab baseline coverage. Physical device scaling, safe areas, assistive technology and untested workflow states remain open. See the overlap rows in the UI/UX audit.

Evidence: the final production build and all 11 targeted Chromium cases passed, including two through the real local API and disposable PostgreSQL (discovery and missed-call rejoin). Seven Expo Chromium cases passed. The preliminary expanded web run had 18 passes and one narrow-screen overflow failure; the final targeted run retested the failing case successfully without weakening the width assertion.

### Queue Command and mobile navigation responsiveness

Queue Command date, search/status and sidebar links stay within their regions when large text needs more space. The visible search label persists while typing. In the Expo browser the bottom tab labels can enlarge and reflow without covering page content, while normal text keeps the existing single row. No scheduling, queue, permissions, authentication or database behavior changed. The audit matrix records tested widths, keyboard and representative disposable-API evidence; native device acceptance remains open.

Build checks: production web webpack/TypeScript and Expo web/Android/iOS exports completed. Android and iOS exports are bundle evidence, not screen or hardware evidence. Mobile unit suite passed 91 tests; Expo Chromium passed the final 11-case targeted set, including one actual API/PostgreSQL branch-hours journey. The narrow interim tab-build failures were fixed by removing the web tab bar's fixed inline height and rechecking glyphs and final scroll position.

The final 11 production Chromium cases passed, including owner/counter layouts, adjacent estimate and stale-review checks, and one deliberate cancellation at 320 px through the disposable PostgreSQL API. Earlier layout failures were retained as regression assertions. No full release, physical-device or production-service verification was performed.

### Kiosk, ticket status and Reception QR layout

The kiosk and ticket status keep larger translated actions readable and reachable inside their own cards. Reception's service name no longer gets squeezed by the token badge when text is enlarged. The fixes are scoped to layout and do not change camera permissions, review, check-in, QR lifetime, idempotency or kiosk authorization.

Production webpack/TypeScript and web lint passed. Final targeted Chromium: 17 passed, including three actual local API/PostgreSQL journeys. Kiosk issuance recovered a single ticket after an ambiguous response and stopped on revocation; the private ticket followed cancellation; a rendered appointment QR decoded through a synthetic camera stream and started only after explicit staff confirmation. No physical camera, kiosk hardware, production security/service or complete release sign-off was run.

### Account review and token-only waiting-room legibility

Account's inline dependent archive review keeps choice labels intact and separates actions on narrow screens. The public waiting room fits unusually long token and counter identifiers to their card without truncating digits, changing normal ticket size or exposing any underlying label. Offline, empty and revoked displays continue clearing private/stale content. No booking changes, permission changes, queue transitions or schema changes were introduced.

Final evidence: production webpack/TypeScript compiled and 15 targeted Chromium cases passed, including two using the real local API and disposable PostgreSQL. In those, archiving the dependent left the confirmed booking and redacted staff projection unchanged, while the public waiting room displayed only numbered tokens and counters, followed a held/moved call and cleared after revocation. No physical device or live service was used.

### Public branch directions and staff proposal layout

Profile directions and booking links remain readable with large text and long addresses. Staff proposal context wraps a long original service name without clipping or horizontal dialog overflow. These are layout fixes only: guest booking entry does not preselect a slot, and a proposal does not move the original booking unless the customer accepts.

Final production webpack/TypeScript and 14 targeted Chromium checks passed, including two with the actual local API and disposable PostgreSQL. Both Calendar and staff recovery proposals preserved the original booking until explicit customer acceptance. Browser fixture coverage included the masthead and theme control before and after scrolling. No physical hardware, external map request, laptop sync or deployment was performed.

### Waitlist review focus and staff eligibility validation

Mobile waitlist review keeps Back separate from confirmation and moves keyboard focus safely in the Expo browser. The service-specific accessible names and explicit booking confirmation remain in place. Staff eligibility preview validates its complete response before displaying eligibility or allowing automatic replacement opt-in. A malformed or unavailable preview clears the old choice and requires a fresh eligible result before that slot can be issued. Direct issuance when a preview was never attempted and an already-authorized idempotent retry are unchanged. No new external delivery or automatic booking was enabled.

Final evidence: production web webpack/TypeScript and Expo web export passed; 10 web and 9 Expo Chromium cases passed, including two actual local API/PostgreSQL journeys for staff issue/recover/withdraw and mobile acceptance. The mobile unit suite passed 91 checks. The validated staff preview failure and same-request recovery were exercised with synthetic responses; no production worker, live notifications or physical devices were used.

### Customer rescheduling retry and private photo receipt verification

Self-reschedule keeps a reachable Close and preserves keyboard focus during same-date availability retry, with no automatic selection or booking change. Private photo review only displays authoritative state after validating the exact photo, review state, revision and timestamp. After an unconfirmed decision it clears stale actions and requires a read before another decision. Approval is not publication. Server policy, existing booking and idempotency behavior, scanner/provider configuration and publication gates are unchanged.

Final production webpack/TypeScript and Chromium: 17 passed, one opt-in withdrawal case skipped by default and verified separately in the worker's explicit opt-in suite. Three real API/PostgreSQL browser journeys included the new 320 px self-reschedule and existing proposal consent paths. Seven disposable PostgreSQL media cases passed with the already cached decoder and simulated scanner protocol. The booking backdrop now stays inside the document at the tested widths; the 320 px extreme-text decorative inner column and native date-time placeholder remain open. No real malware scan, production storage, publication or hardware was verified here.

### Booking text reflow and equipment-disruption recovery

The customer booking headline now wraps within its own column at enlarged text. The optional finish-by control has more room on narrow screens without changing native input behavior, timezone conversion, or the confirmation rules. Staff equipment disruptions require a fresh, branch-scoped selection after inventory refresh. An unavailable read clears previous equipment and blocks submission while preserving the draft branch and local times. An explicit retry reads only; recording remains deliberate and the existing booking-consent workflow is unchanged.

Verified: production webpack and TypeScript, scoped web lint, 54 web unit tests and 17 production Chromium cases including four actual local API/PostgreSQL scenarios. The real equipment journey confirmed no write or reduced availability while the inventory read was down, then one intentional incident after re-selection; the proposal preserved the original booking. Native date/time segments still clip at 320 px with 200% text. No backend contract, migration, device or deployment changes.

### Accessible finish-by editing and staff retry focus

Customer self-reschedule uses separate business-local date and time controls. A partial edit cannot confirm or silently clear; clearing and changing remain explicit, risk consent resets after editing, and an untouched stored instant is preserved. Staff equipment retry preserves keyboard focus across repeated failures and does not steal focus after the operator moves elsewhere. The operation remains a scoped read and does not authorize or record an incident.

Production webpack and TypeScript, scoped ESLint, 54 web unit tests and 14 Chromium regressions passed, including five actual loopback API/disposable PostgreSQL scenarios. The actual finish-by scenario used a different browser timezone, verified local-time conversion, partial edit without a write, reset consent, successful deliberate rescheduling and clearing. No changes to native app, database schema, roles, or production behavior.

### Managed business service proof (target architecture)

A subscribing business should receive a maintained booking site, staff dashboard and dedicated operational database; billing and platform configuration remain separate. The current application still uses its shared database with tenant-level authorization. The [isolation and recovery proof](managed-business-data-isolation.md) records the two-business fixture restore, two actual application-schema migration checks, separate roles and 15 public booking browser regressions. Website-to-database routing, native backups, payment integration and production onboarding are not yet implemented or approved.

Two-backend follow-up: independently migrated test APIs under distinct non-admin operational database roles each write a real synthetic booking and return only their local customer and staff history. No production routing, billing store integration, full recovery, or cutover. Discovery filter reset keeps the corresponding input in keyboard focus, and the phone masthead no longer blocks the controls at the tested large text sizes. Web build/lint, 54 units and 11 production Chromium cases passed, including actual API/PostgreSQL discovery.

Demo site registry follow-up: two known keys return only their explicitly configured, live synthetic catalogs while both catalogs are available, and unrecognized or disabled keys do not fall back. Fixed-instance booking behavior is unchanged. Real domains, identity routing, subscriptions and full backup recovery remain open. This pass also restores keyboard focus through uncertain customer cancellation and removes a narrow reception review overflow found by hosted web CI.

Fixed-demo process isolation: Coral can be explicitly offline while Marigold returns its own booking and public slot; restarting Coral keeps its exact booking and original route without fallback. No production failover or backup proof. Customer proposal review now offers a keyboard-safe Back action that does not decide, and staff kiosk status shows an in-progress read rather than a stale expiry. Production web build/types, scoped lint, 54 unit tests and 14 focused browser tests passed, including actual API/PostgreSQL proposal and kiosk journeys.

The fixed-instance outage rehearsal now proves an **authorized new booking** can complete for the unaffected demo, while the other site's API remains unavailable with no fallback. The affected site's exact booking and public slot are restored after process restart, not a database restore. Mobile proposal consent supports labeled Space and touch input and back-out without a write; staff Counter Operator long labels and controls reflow without requiring horizontal page scrolling at the tested sizes.

Mobile Explore long branch and service controls now wrap and preserve explicit fresh selections only. Staff Configuration retries closure reads without losing keyboard focus or allowing writes from unavailable data. A PostgreSQL regression confirms archived-branch, locality, service, listed-price, business-local buffered finish, and result-limit rules compose. Native camera/phone and production verification are still separate.

### Physical Android reception verification

On the isolated Windows demo at 8850e2c, Android Chrome showed the synthetic appointment review for WF-0001. The test API still reported Confirmed at review and later reported Checked in after a staff action. No real customer or appointment was involved. This verifies the phone-browser review/check-in path; a physical Start-to-serving transition, native app, and kiosk/walk-in QR hardware remain separate acceptance checks.

### Dedicated database recovery rehearsal

The loopback rehearsal uses PostgreSQL to copy one stopped synthetic business database into a separate recovery database on the same temporary cluster. The recovered runtime serves the original booking and availability, with database grants scoped to the recovery database. A new recovery-only booking does not affect either live demo business. This does not demonstrate portable dump/restore, cluster-loss recovery, or production failover.

The same-cluster database rehearsal additionally checks that exact seeded appointment start and end instants and the Asia/Kolkata business timezone survive snapshot recovery and live restart in both customer and staff histories. This is not a production or portable-backup sign-off.

### Waitlist worker and occupied capacity

The disposable PostgreSQL application lifecycle test verifies that a filled slot receives no replacement offer while a confirmed booking occupies it. After ordinary cancellation and development app restart, only the next eligible waiter receives an offer; no booking is created automatically and the replacement cannot chain. Fifteen targeted PostgreSQL tests passed. Production worker deployment and delivery remain open.

A disposable PostgreSQL walk-in recovery scenario verifies that an open lane stops accepting missed-ticket rejoin at local midnight in Asia/Kolkata even while the UTC calendar date is unchanged. Rejection preserves ticket number, version, history and FIFO position of the next waiting ticket. Seven targeted tests passed; a cross-day recovery policy remains open.

A separate real PostgreSQL disruption test verifies that failure of backup equipment after a staff move proposal prevents acceptance and preserves the original confirmed booking. Resolving the newer disruption permits the same customer-consent request to retry and move the booking. Thirteen scoped tests passed.

Real PostgreSQL moderation regression verified that hiding a rating changes only the affected business's public average/count, editing a hidden rating leaves it hidden, and restoring it recomputes the public summary. Three scoped PostgreSQL tests passed.

Real PostgreSQL group-reschedule regression verifies that accepting deadline risk cannot override newly insufficient directional branch travel after preview. Both original bookings remain unchanged. After the route is restored, explicit consent remains required and both bookings move together. Fifteen focused group and route tests passed.

On disposable PostgreSQL, a Kolkata appointment just after local midnight belongs to the correct business date even when UTC is still yesterday. Resuming a rolling rule after a local closure creates no new closed-day slots and preserves the original confirmed booking and slot. Seven targeted recurring and closure tests passed.

### Missed walk-in configured deadline boundary

The staff API regression now checks the saved missed time against the configured rejoin window. With a five-minute window, the staff view offers rejoin immediately before the cutoff and marks it expired at the cutoff itself. A late request leaves the missed ticket's number and version and the waiting line unchanged. Seven focused tests passed against disposable PostgreSQL. No queue policy, production data or hardware was changed.

### Branch booking clarity and mobile attendee recovery

Customer-facing branch pages now distinguish a verified branch booking link from general browsing. Mobile booking for a dependent separates pending eligibility from confirmed removal, keeps retry keyboard access, and clears a stale deadline acknowledgment after a definitive rejection. There is no silent substitution or auto-booking. Targeted checks: 25 production-mode Chromium, four Expo Chromium, 54 web units and 93 mobile units. The changed web production build, mobile web export, focused lint and type checks passed. No production or native verification.

Local backend regression on the 2506d16 baseline: 335 passed, 32 skipped, zero failed, and no Alembic drift with a disposable PostgreSQL database using Asia/Kolkata. Skip reasons: privileged MFA/reviewer configurations, optional Pillow/ClamAV adapters, and the opt-in waitlist worker lifecycle. The new missed-walk-in boundary was separately verified on the updated source; skips are not evidence of completion.

### Dedicated local verification and MFA tests

The dedicated disposable PostgreSQL cluster ran the 22 previously skipped business-verification and privileged-MFA tests (reviewer routing, enrollment, step-up state and backup-code storage). All 22 passed, with no skips or failures in that separate run. The enforced production identity and staff recovery gates remain open.

### Automatic waitlist withdrawal across startup

A fresh opt-in worker lifecycle test verifies that after a staff withdrawal, application startup and a completed sweep do not restore the offer, hold its slot, or create any booking. An ordinary booking then claims the original slot. All four opt-in lifecycle cases and adjacent offer tests passed (16 total) on isolated PostgreSQL. No live notifications or external services were used.

Staff exact-reference lookup now removes old results/actions as soon as a different reference is drafted and keeps Clear keyboard-reachable. Mobile single-appointment rescheduling rejects unverified dates and requires a new manual selection after definite slot loss. Four production web and two Expo Chromium fixtures passed; production web build, mobile web export, targeted lint and type checks passed. Fixture actions did not modify bookings. No native or production verification.

### Local Pillow decoder and gallery recheck

The actual installed Pillow decoder and a fresh disposable PostgreSQL database ran 16 gallery-lifecycle and adapter checks with no skips. Those checks cover re-encoded files, local approval/withdrawal and failure handling. The scanner adapter tests use fixtures, not a running ClamAV service; production malware-scanning, storage and publication remain open.

### Local counter concurrency and review recovery

Each of two assigned counters tried to call the same FIFO ticket against one automatic-capacity budget. Exactly one call used capacity, the next ticket stayed in line, and the existing confirmed appointment remained unchanged. The prior same-key concurrent replay case still passes; eight targeted disposable PostgreSQL tests passed altogether.

Kiosk focus stays reachable during issuance and returns safely on ticket reset. Mobile proposal review disables new decisions when the read can't be verified and requires fresh consent when the proposed details change, even for the same proposal. Six production Chromium and three Expo Chromium fixtures passed; the production web build, Expo web export, focused lint and types passed. No deployment or physical checks performed.

### Business subscription foundation (owner priority)

The approved Business entry sells a ₹999/month business plan with a three-day renewal grace period and pre-expiry reminders. Paying WINTERFELL is separate from a business's customer-payment QR, UPI ID or bank details. See [Business subscription and onboarding](business-subscription-onboarding.md) for the owner setup sequence, required payment verification, privacy boundaries and open rollout gates. Complete test-mode billing integration, scoped authorization and safe suspension before calling this live.

Platform operator dashboard is an explicit owner requirement: registration and verification totals, protected verification work queues, audited grant/suspend/restore, billing and delivery status, and scoped support. Existing review tools are local-only; no live platform admin access has been granted. See [Platform Admin dashboard](platform-admin-dashboard.md).

Verified in the cloud: the Business website entry and six-step no-write setup preview, including QR/UPI/bank guidance; 35 local policy tests for price/grace/access/reminder timing and 21 tests for separate platform-admin capabilities and target-bound step-up. Existing test reviewer paths are unchanged. Policy tests are not evidence of live enforcement, payment reconciliation, user onboarding, grant persistence, or reminder delivery.

Local Platform Admin overview now reads PostgreSQL registration and test
verification aggregates behind an explicit account grant, with no access for an
ordinary business owner. The 90-day trend and verification counts were verified
in Chromium and disposable PostgreSQL. Subscription and revenue figures remain
unavailable rather than zero. Production access, actions, and live billing
remain open. Mobile waitlist cancellation now requires review and explicit
confirmation (including real disposable API/PostgreSQL acceptance in Expo web).

Local Admin also includes a status-filtered verification directory with
independent read permission and bounded cursors. It does not approve,
reject, or grant access. The subscription reconciliation rules enforce the
₹999 amount and exact verified invoice/payment binding locally; no provider,
persisted billing event/entitlement, reminders or live collection were enabled.
The mobile QR presentation now displays the actual expiry and rejects advance
codes for the wrong business-local appointment day before rendering.

The local Platform Admin overview now measures actual review throughput,
median time-to-decision, pending volume and oldest pending age in disposable
PostgreSQL. Renewal reminder deduplication and freshness rules are tested
without a persistent worker or delivery. Mobile Account Security retires
expired session lists and open reviews without a revocation or automatic read.

Guided Business setup now explains preparation and provides an Account
application handoff without granting access. The protected admin chart
filters registration totals and daily counts by 7/30/90 UTC calendar
days without changing verification totals. The separate subscription
ledger was exercised with disposable PostgreSQL; duplicate captures,
exact replay, stale terms, and atomic audit rollback passed. It is not
connected to billing providers, entitlement enforcement, or revenue
reporting.
Mobile Explore retains search context during an empty or failed search
recheck. Clearing only advanced filters preserves name search and sorting.
Verified in Expo Chromium, not on a native device.

The separate test ledger now issues fixed ₹999 INR invoices without
granting access. Immutable replay and one invoice per expected term
were verified in disposable PostgreSQL. Account rechecks an unreadable
business application receipt without sending another request to create
the business. Platform directory details use the existing authorized
read only, and My Token suspends stale actions during history refresh.
Production billing and native-device acceptance remain open.

A separately authorized, local-only Platform Admin status view reads a
dedicated test billing database. Active, grace, expired, and no paid
period are distinct; a failed read does not show zero. Production
subscription gating, checkout and provider/revenue integrations remain open.

Mobile group move requires a verified, matching preview before showing
consent. Retry does not send a booking write, and the actual disposable
group workflow verified the single intentional atomic move.

The subscription rehearsal persists unique, exclusively leased reminder
jobs in a disposable ledger and rechecks the current audited term before
claiming. The admin dashboard shows the upcoming seven-day renewal workload
as a subset of active subscriptions. An owner-only renewal policy keeps
billing eligibility distinct from expired workspace access. Production
staff gates, payment provider, notification delivery, and detailed billing
operations remain open.

Reception recognizes an unrelated QR and lets staff continue scanning
without showing or sending its contents; a matching code still only
opens review. Mobile Waitlist Updates checks the exact decline receipt
and hides stale decisions until refresh when the response is uncertain.

Business setup's public guide now hands off to Account and prioritizes
checking an existing pending application before showing a different
business's form. Real disposable auth/database tests found the pending
item without creating another or granting staff permissions.

The separate test ledger exposes an owner-scoped receipt read to server
code only; issued and settled are distinct and prior paid-through is
preserved after renewal. Receipt reads do not route or take payments.
Reminder rehearsal completion needs the exact live lease and verified
period, never marks a notice delivered. Mobile waitlist acceptance now
requires a confirmed self-booked receipt matching the offered slot,
service and time. An unverified reply uses an explicit same-key check.

Business preparation has a test-only resumable checklist scoped to an
explicit account/application binding; no UI connection or sensitive data.
Platform Admin can find already-loaded directory rows by business name
or category without transmitting the search term. In the separate
synthetic reviewer workflow, inactive as well as active tenant memberships
now count as conflicts: former staff see neither the review queue item nor
its evidence and cannot decide it. Independent reviewers still can.

The pending Business application panel now separates verification from
the ₹999 monthly platform subscription and states that no payment is
taken there. A test-only authenticated, private/no-store snapshot now
returns saved setup progress for the active owner of the exact pending
application and a pre-provisioned binding in the separate draft database.
It does not create a draft, recognize payment, or grant workspace
access. Account integration and live checkout are not yet available.

The opt-in Account preview now reads saved setup on demand only for the
chosen pending owner application. It clears private progress on page
hide and refuses a mismatched or malformed snapshot. The separate
test-only save API updates existing checklist flags with an exact
revision precondition; duplicate concurrent revisions cannot both save.
The opt-in Account preview also supports explicit editing and saving of
existing setup items. It recognizes an exact next-revision receipt only;
a conflict or uncertain result requires an explicit fresh read before
further edits. No live workflow uses this path to verify credentials,
take a payment, or enable workspace access.

Mobile Explore now defers waitlist offer reads until the server's
Retry-After interval has elapsed, including repeat clicks and reopening
the same panel. It does not change eligibility, acceptance or billing.

Platform Admin compares recent and previous equal-length registration
periods when both are complete. It excludes the newest potentially
partial UTC date, distinguishes a measured zero from a missing day,
and uses only the authorized snapshot. It does not report revenue.

Mobile Account clears device sessions and any revoke prompt on browser
page history transitions. A late response cannot bring private rows
back, and the user must recheck before revoking a session. Physical/native
behavior and actual history-cache restoration remain open.

The subscription cutoff rehearsal keeps confirmed appointments unchanged,
shows the policy moves from grace to locked at exactly 72 hours, and
shows a separate tenant can still book. A verified test renewal resumes
the same business's entitlement; replay adds no duplicate settlement.
The API remained ungated in this rehearsal. Reception continuity after
real expiry, new-booking cutoff handling and enforcement are release
gates, not completed features.

The public Business guide remembers which preparation disclosures were
opened during that visit. Restart clears them. This is not the Account
draft, does not write browser storage, and does not submit a business or
collect payment.

Mobile Explore verifies the exact single-appointment receipt before
displaying confirmation, including reviewed slot, tenant, service,
start, deadline and dependent where applicable. An uncertain reply offers
a deliberate retry using the same request and key, not a new booking.
A verified confirmation remains visible after closing the booking sheet
and links to My Token without any extra booking write.

A server-side decision function now rehearses limited post-grace
eligibility for one exact, previously confirmed appointment. It checks
verified expired billing, active authorized reception membership, tenant
and booking identity, and the immutable pre-cutoff booking timestamp.
It does not expose a lookup, contact information, check-in, or workspace
access. Production policy, endpoint authorization, and reception
continuity remain open. A disposable PostgreSQL case exercises the
decision against persisted booking and billing facts.

Platform Admin's test-only subscription widget now shows the share of
tracked businesses that are active or in grace, using only the existing
authorized ledger snapshot. It distinguishes an empty ledger from a
measured zero and does not represent verified workspace access,
registrations, or revenue.

If a bundled public business illustration is unavailable, the image
area now keeps its size and offers a neutral fallback. It does not
fetch another image, change verification, show private media, or affect
appointment availability. Secure photo publication remains a separate
production gate.

An isolated HTTP rehearsal now uses real test authentication and
PostgreSQL to verify only a confirmed-status read for one exact
eligible appointment under the continuity policy. The test app is not
registered on the runtime. Production expiry enforcement, live
reception access and check-in continuity remain open.

Mobile My Token now checks a staff proposal decline against the exact
proposal, booking and slots before calling it successful. A lost or
mismatched response leads to a deliberate read-only status check, not
a second decline or stale action. An actual disposable database test
committed the decline while dropping the response and verified one
decline, unchanged appointment and no additional write on recovery.

The five-way acceptance pass adds a disposable PostgreSQL regression for
dependent archival racing group checkout: archive-first leaves no
partial group or consumed slot, and checkout-first preserves the whole
group and its exact retry receipt. Secure gallery verification checks
both public aliases after withdrawal and verifies that a different
retained sanitized derivative is unchanged. The new gallery assertion
uses a synthetic scanner adapter, not production scanner verification.

Customer web upgrades the staff proposal decline flow: an unverified
result is not success and a deliberate read can verify it without a
second decision. Staff Waitlist rejects malformed, duplicate or
wrong-filter rows before showing a count, and can recheck the same
filters using the keyboard. Mobile dependent archive review names the
profile, focuses Keep profile first and clears pending review when
leaving Profile. None of these change booking or authorization rules.

The added zero-reserve acceptance scenario uses two professionals
sharing equipment and a confirmed appointment with buffer. It denies
a window that would consume that capacity and verifies that two
concurrent eligible requests create only one unpublished reserve.
The confirmed appointment, general waiting ticket and receptionist
restrictions remain unchanged. No runtime dispatch change.

The existing real image decoder and PNG encoder successfully converted
a synthetic JPEG into a metadata-free PNG in a standalone local
check. The fully integrated decoder, scanner and publication path was
not rerun. Physical browser and native-device acceptance steps are
now collected in a runbook, separate from browser simulation evidence.

Customer booking displays the full selected availability date even
when paging another calendar month. A new date discards the previous
chosen time; paging alone does not run a booking. Mobile Visit Rating
distinguishes the saved stars from another unsaved selection and
confirms only a verified save. The waiting-room display offers a
read-only reconnect on transient failure; old tokens stay hidden
and the normal anonymous output and viewer grant scope are unchanged.

### Local restart, gallery decoder and booking burst evidence

One durable replacement per original waitlist slot was verified across
real local service restarts for both decline and expiry. Customer consent
was still required to create a booking. Multi-replica and live delivery
requirements remain open. The local gallery lifecycle now covers a real
decoder end to end, including metadata removal and post-withdrawal read
blocking; its scanner peers are synthetic, so production malware
scanning/storage/publication gates remain open.

The 100-concurrent-reception booking test returned HTTP 503 SERVER_BUSY
both in a broader run and in a standalone UTC rerun. This is distinct
from the prior mixed-read/write latency baseline and does not close
performance or burst acceptance. The targeted timezone/continuity
checks passed with a non-UTC database session.

Waiting customers keep or explicitly release one selected waitlist
entry after reviewing its details. Mobile appointment guidance
distinguishes showing a reception QR, verified arrival and staff
starting service. The assigned counter shows the appropriate next
action for held, scheduled, ready and serving states. These are
disposable local and browser checks; physical acceptance is unchanged.

### Equipment recovery and native session expiry

Real disposable PostgreSQL scenarios keep the original confirmed booking
unchanged through two overlapping backup equipment faults. Repairing one
fault is insufficient; repairing both does not apply prior failed consent.
An explicit decline is respected, and eligible restored capacity can
be booked by another customer. Native booking and session-list queries
reject an expired session; a new test OTP session sees the original
appointment. Production identity delivery and native-device cold
restore are not implied by these checks.

Public branch discovery now recovers a scoped read when a limited
business-wide preview misses the branch. Mobile Updates gives a clear
sign-in path without exposing private content or asking for push
permission. Configuration reviews closure changes and trusts only an
exact save receipt. No production delivery or data changed.

### Exact deadlines, public rating freshness and retry boundaries

Non-UTC PostgreSQL verification covers a Kolkata-local visit day crossing
UTC midnight, including an exact fit after travel and buffers, then a
conflicting reservation and an atomic same-key retry after release. Mobile
review explicitly uses the selected replacement clock for deadline edits.
The kiosk recognizes a confirmed cooldown, waits for the server and
never issues automatically. Expired public rating summaries are hidden
until a verified read; unrelated profile content stays visible.

Reminder rehearsal tests confirm the final UTC due/expiry boundaries
and suppression for inactive input; live dispatch, recipient/cancellation
persistence and delivery remain open. The aggregate status suite's
temporary schema prevents it from counting other synthetic test rows
without modifying the underlying admin query or authorization.

### Rejoin and professional evidence state

Real disposable PostgreSQL verifies a simultaneous receptionist/owner
rejoin just before the configured cutoff: one approved operation
preserves the number and FIFO order without affecting a neighboring
service. In the synthetic professional flow, grant revocation disallows
new decisions, and changed or archived details no longer show stale
evidence or approval. Auditable historical decisions remain recorded.
Live identity, policy for expiry/reverification and rollout remain open.

Customer appointment conflicts preserve explicit choice, and staff
calendar distinguishes no matching page rows from read failure. Mobile
group cancellation does not infer success from an incomplete response.
These do not alter capacity, booking rules or customer consent.

### Branch closure and recovery lifecycle

A real database race verified that one branch's temporary appointment
block affects only the correct new checkout while an independent
branch's assigned counter can dispatch. Previously confirmed bookings
remain intact. A synthetic expired staff recovery proof does not replace
the factor, revoke established sessions or consume an extra backup
code. Production identity delivery and mandatory staff MFA rollout
are separate gates.

Public ticket refresh no longer displays inconsistent anonymous
details. When a private staff QR action or group cancellation is
unconfirmed, the UI guides the person to verified read recovery rather
than declaring success or replaying a write. Mobile limits the
temporary change hold to the affected appointments, leaving other
visits available. These do not imply native hardware coverage.

### Exact counter fit and readiness versus access

The local PostgreSQL counter test accepts an exact service-and-buffer fit
before a currently advertised appointment; an overrun by one microsecond
is rejected without changing the called ticket, publishing a finish
estimate or consuming the next slot. The test-only onboarding checklist
remains saved after all steps without granting pending businesses staff
operations or queue permissions. Neither check enables live access.

Mobile availability remains scoped when a professional or selected
time drops out. Business onboarding UI and admin empty reporting are
test-aware: no live checkout, no inferred activation, and no
fabricated subscription metrics. Existing manual access controls remain.

### Waitlist priority after a conflict and private media role boundaries

A disposable PostgreSQL test maintains the order of a waitlist when an
earlier customer temporarily has a conflicting appointment. Canceling
that appointment restores priority on a separate eligible opening, without
reassigning another customer's hold or booking until each customer
accepts individually. A downgraded manager loses private image review
and preview access immediately, even with a formerly valid preview.
This does not certify production scanning or storage.

When availability refresh drops a selected filter, the customer may
clear the affected sheet preferences explicitly; discovery scope and
booking consent are unchanged. Mobile deadline warnings open only the
matching active appointment. Staff can filter already loaded closed
tickets by completion/cancellation without changing the queue.

### Assigned equipment lifecycle and previously booked visits

The existing booking transaction now checks an active assignment before
committing new or replacement reservations. A proposal cannot move a
booking to archived equipment, an unrelated station remains bookable,
and restoring equipment does not accept the proposal for the customer.
A previously successful receipt still replays without a second booking.
The synthetic post-grace support lookup stops showing a customer-
cancelled visit, including after renewal; live access gates remain off.

### Suspended business and historical verification

The disposable verifier harness now tests suspension after an approval:
the past approval is preserved for audit, while the suspended owner's
service access and private verification views are unavailable. A second
business retains its records and access. This is not a production
verification or workspace activation.

The disposable waitlist worker keeps opted-in reoffers paused on
archived equipment. Restoring equipment allows exactly one replacement
and private queued alert across repeated sweeps, preserves the earlier
declined receipt, and does not deliver a push or book an appointment.

Single web cancellation now validates the exact receipt before changing
history; mismatches require fresh data and are not automatically
retried. Staff reference lookup has a bounded retryable read; no last-
known service controls become active after a request times out.

### Queue pause and renewal visibility

Pausing a service queue preserves its called receipt and current
cleanup actions while preventing a new dispatch; another service
remains available and resuming retains FIFO. A separate test ledger
proves a new renewal stays pending during an uncommitted settlement
and does not modify the original paid receipt. Neither verifies live
provider settlement or entitlement activation.

The opt-in owner checklist resumes at the next unfinished saved
step without writing or affecting workspaces. The anonymous display
keeps call actions separate from hold/service status; mobile routing
opens only the selected waitlist view, not an acceptance action.

### Previously booked visits on a closed date and push consent

On a closed appointment date, disposable PostgreSQL proves an existing
confirmed booking can still be previewed, checked in, started and
completed by reception without changing its slot. No new bookings are
admitted. The push opt-out rehearsal removes queued hints; signing up
again does not replay them or mutate appointments. A later proposal
stages one new hint to the local simulated sender. Physical QR or
provider delivery is separate evidence.

Calendar Today derives the current business date at activation, not
mount. Discover can clear a nonmatching business search without
affecting other verified filters. Mobile staff-proposal acceptance
requires the reviewed appointment receipt before replacing the original
display. No new booking, authorization or queue rules.

### Media finalization recovery boundary

An interrupted final DB write does not create a usable media preview or
expose private bytes. Storage remains reserved for the uncertain item;
restarting the worker processes later uploads without duplicating the
unfinished item. This is a local interruption rehearsal, not orphan
recovery or production scanning/storage verification.

A Kolkata Saturday-to-Sunday group move keeps three booked slots and
token counts unchanged if the travelling attendee's route grows by one
minute after preview. An independently scheduled dependent does not
need that travel route. Restoring the route permits only an explicit
same-key retry of the entire group.

Mobile budget discovery checks the returned listed INR prices against
the verified filter, distinguishes a real zero from an unlisted price,
and offers retry or scoped clearing if the read cannot be verified.
This does not calculate or alter payment amounts.

Public branch hours and bookable times are separate; the profile
jumps to its existing preview without a booking mutation. Staff roster
recovery after uncertain removal requires a scoped fresh read and never
repeats the operation automatically.

### Lane isolation and local decoder acceptance

A pending kiosk ticket must be resolved before its lane can close.
Closing that lane does not disable a second kiosk; its request still
replays its own original ticket. Local verification with an available
Pillow installation passed the five real decoder cases previously
skipped. The actual ClamAV path and production media processing are
still separate acceptance gates.

The mobile appointment QR tells customers that reception scans and can
help without a code. Staff branch travel version conflicts now guide
users back to a read-only refresh, without repeating the save or moving
an existing booking.

The booking sheet guides customers to the calendar for a verified
empty date without selecting another day or booking. A temporarily
empty read preserves browsing preferences but not an unavailable
appointment selection or its risk consent.

### Waitlist replacement and subscription continuity regression

A waitlist successor is not issued while its appointment date is closed
in the business timezone, even when that date starts on the previous
UTC date. Once reopened, the original automatic offer can advance to
the next eligible person once; a newer staff offer supersedes it even
after that newer offer has been declined. No booking is created in
either case. Separate fresh local PostgreSQL checks exercised the
opt-in reoffer worker lifecycle and standalone process.

The subscription continuity and reminder-outbox regressions passed on
disposable PostgreSQL (41 checks). They do not verify live delivery,
production entitlements, or payment collection.

Customer web session management uses an explicit review for signing
out another session and a read-only recovery if confirmation is lost.
A disposable PostgreSQL browser scenario verified that the other
session ended, the current browser stayed signed in, and the write
was not repeated. Billing workload, mobile history, and counter
status recovery were verified against the UI audit matrix.

### Renewal rollback and timezone verification

A synthetic renewal whose audit transaction fails leaves the paid period
and its reminder eligibility unchanged. After retry commits, the next
reminder period is only eligible for that business; another business's
leased reminder remains valid. The disposable ledger records rehearsal
completion, not delivery, and no payment or reminder was sent.
Seven targeted scheduling and queue-grant tests also passed in each of
two non-UTC PostgreSQL session timezones.

A paused queue cannot resume after its business-local date changes.
Disposable PostgreSQL verified the Kolkata midnight case while the
UTC date was unchanged: the old lane stayed paused and its waiting
ticket remained, while staff could resolve and close it before
opening today's empty lane. Same-day resume remains available.

### Independent writes after local tenant recovery

The original Coral demo and its restored snapshot independently booked
the same copied spare slot and received different booking IDs. Authenticated
customer and staff histories stayed separate, and neighboring Marigold's
two bookings remained intact. This verifies a disposable same-cluster
snapshot, not production routing, failover or portable backups.

Archiving a dependent after a successful group-move preview makes
later preview and same-key move attempts reject without changing
the original group, using the destination slots or preventing
explicit cancellation. Verified with synthetic group records.

Mobile requires a deliberate confirmation before releasing a
waitlist offer. Reception QR lookup can now recover from a timeout;
neither UI automatically repeats a write.

### Overnight public hours versus appointment closures

Local PostgreSQL verified that a Kolkata business-date closure hides an
affected appointment even when UTC and the Los Angeles branch calendar
still show the previous day. The branch preview and limit-one catalog
show the next available visit without changing overnight published hours;
reopening restores the original visit. No production code changed.

### Public queue chronology after terminal actions

Disposable PostgreSQL verified that stale or otherwise invalid staff
actions after cancellation leave the cancelled ticket unchanged. A
distinct ticket still progresses through Called, Serving and Completed.
The public waiting-room snapshots contain only anonymous expected
entries and do not expose terminal tickets.

### Single-visit date closure and retry
A move to a closed Kolkata business date rejects at the local midnight
boundary even when UTC shows the previous date. Repeated attempts preserve
the original booking. Reopening permits one deliberate same-key move,
and repeating the committed request returns its exact replacement receipt.
Disposable PostgreSQL verified this alongside the closure cases.

A disposable continuity harness used two persisted confirmed visits
and a synthetic paid term whose grace cutoff matched the second receipt
exactly. Only the earlier visit stayed eligible for the limited staff
read; both visits remained confirmed in their customer history and
the ledger was unchanged. No production entitlement enforcement changed.

### Authenticator recovery after expired setup

A disposable PostgreSQL identity rehearsal confirmed that an expired
replacement neither rotates the old authenticator nor ends existing
sessions. A separately verified recovery with an unused backup code
preserves sessions until explicit authenticator confirmation, then
rotates the factor and requires a new sign-in. This does not enable
production MFA, recovery or identity delivery.

### Scoped gallery withdrawal and purge
The local gallery rehearsal published two test photos. Withdrawing and
confirming deletion of one removed it from the manifest and both public
asset paths without changing the still-published sibling. The deleted
photo could not be republished. Real antivirus scanning and production
storage and deletion remain unverified.

### Test-only scanner recovery and independent applications
A local synthetic scanner outage leaves the failed upload private when
the scanner adapter returns. A separately submitted fresh upload
requires a new review. Neither original file is publicly served.
This does not verify a real malware scanner.

Two drafts from the same test owner stay independent. Completing one
does not change the other draft. Separate activation in the test
fixture closes only the activated application's draft; the other
remains editable but cannot access operations. No real activation,
payment or provider integration was exercised.

### Queue-only cutover and moderated discovery evidence

Switching an active service to queue-only still lets staff resolve a
previously called ticket. The already waiting visitor stays ahead of a
new arrival, and replay of a successful dispatch returns the same
receipt. Verified on disposable PostgreSQL.

A test reviewer hiding or restoring a rating updates only that
business's public minimum-rating result. Edits while hidden do not
count until restoration; the neighboring business remains visible.
Verified through local HTTP and PostgreSQL, not production moderation.

### Group move equipment recheck
After a successful group-move preview, a new equipment failure on
one destination blocks the entire move and preserves both original
visits and their token counts. The unaffected target remains listed.
Resolving the failure permits one deliberate atomic same-key move
with exact replay. Verified on disposable PostgreSQL.

Explicit unpublish of an approved test cover leaves it private and
still approved; stale republish is refused and a current-version
request can restore the sanitized cover. The separate gallery item,
manifest and guest asset bytes remain unchanged. This does not
verify production scanning, storage or publishing.

### Renewal lease stays scoped when a business becomes inactive
In the local reminder rehearsal, an inactive business could not
complete a previously leased reminder. Its lease and completion
state remained unchanged, while an active neighboring business
could complete its own rehearsal. No notification was delivered.

A paused lane still lets its assigned staff finish an already-serving
walk-in. It blocks fresh dispatch and keeps its waiting ticket and
neighboring counter unchanged, then resumes with the same ticket.
Verified on disposable PostgreSQL; no production rule changed.

### Verification directory states
An explicit synthetic approval or rejection moves only the targeted
business from Pending to Verified or Rejected in the authorized
directory. Both owner-facing receipts match the decision, another
application stays pending, and neither decision grants workspace
access. Verified through disposable HTTP/PostgreSQL, not production.

Confirmed test-only purge deletes a synthetic photo's private bytes
without resetting that business's historical upload allowance; a
different business still has its independent allowance. The tests
verify disposable storage and database behavior, not production
deletion or malware scanning.

### Calendar, queue lifecycle and mobile category acceptance
- A Day calendar interval keeps both actions together based on its available width.
  Mobile Explore keeps its selected category actionable if results change, and
  resetting it leaves the service and area filters unchanged. A keyboard ticket
  recheck reveals the focus destination without moving focus on an untouched control.
- Disposable PostgreSQL verifies that competing staff completions of one serving
  visit finalize it once, leaving the counter available for the next FIFO ticket
  and a separate confirmed appointment unchanged. A waitlist exit revokes its
  hold; rejoining does not restore priority, and a later offer still requires
  acceptance. These two scenarios are test coverage, not new production behavior.
- Fresh disposable PostgreSQL passed schema upgrade, downgrade to base, upgrade
  and drift checks. Fourteen focused UTC-wire contract checks passed across
  New York and Kolkata database sessions. This is not an exhaustive timestamp,
  actual deployment, native, or performance acceptance result.

### Closure, media re-intake and read recovery
- A disposable PostgreSQL scenario verifies that closing a Kolkata date
  removes a previous-day option whose buffer crosses midnight, but not one
  that ends exactly at midnight. It preserves the existing confirmation;
  reopening requires the customer to retry explicitly.
- A real Pillow decoder and two benign scanner fixtures verify independent
  review and publication after a repeat photo intake. A withdrawn original
  remains private. This is not production antivirus or storage verification.
- Mobile push settings time out on a stalled status check and expose a
  manual read-only retry. Native logic was unit tested; Expo Chromium
  verified that browsers do not prompt or enroll. No delivery was tested.
- Shared branch appointment links land after verified data without stealing
  existing focus. Platform Admin leaves chart gaps for missing reported
  dates without changing any metric values or access.

### Waitlist and waiting-room recovery; business receipts
- Waiting-room reconnect distinguishes checking from offline wait without
  changing the public token projection or polling. Staff history ends a stalled
  read without changing the page or mutating an offer. Expo web verifies
  final-page focus stays with the entries only when its pagination control was
  focused; native phone testing remains open.
- Disposable two-database onboarding tests verify recovery from a stale save
  preserves the other accepted change and sibling draft and still does not
  grant workspace access. Synthetic ledger tests verify failed renewal
  remains pending; exact retry records one ₹999 receipt, preserving the
  previous and neighboring receipts. No payment or reminder was sent.

### Confirmed recovery and independent business state
Kiosk status rechecks preserve keyboard focus, staff alternatives time out
without modifying bookings, and stale mobile rating saves require a fresh
read without replay. Synthetic browser checks cover narrow enlarged text
and only the changed behaviors. Disposable PostgreSQL confirms a returned
professional can reopen availability at an open branch without bypassing
an independent branch closure or changing an existing booking. A final
local credential rejection remains immutable and removes only its target
from pending review; receipt and audit remain private. No production
credential or native-device acceptance is implied.

### Group receipt, queue rollover, and temporary account recovery
- Web and mobile require a complete exact group receipt before confirming a
  checkout. Uncertain success keeps the original same-key recovery. Browser
  regressions check incomplete responses; actual local integrations verify
  the valid full-group path.
- Pending saved setup offers a read-only retry, and dependent archive
  defaults keyboard focus to Keep. Neither changes the status or writes
  until the existing explicit action.
- Disposable PostgreSQL checks that old queue tickets are not carried
  across Kolkata midnight; old waiting visits are resolved before opening
  a new same-service lane. A fresh synthetic owner session can step up
  with the replacement authenticator. These tests do not enable live
  verification, MFA enforcement, or production access.

### Verified hours and opposite-direction travel
- Staff verify the branch-hours receipt before showing success. Saved
  businesses recheck a contradictory list without replaying removal.
  Mobile Updates preserves keyboard focus on verified expiry or withdrawal
  without adding a read or write.
- A disposable PostgreSQL group case proves that one attendee's infeasible
  reverse-direction trip blocks the complete checkout. Corrected travel
  only books after explicit retry, and later route changes do not alter
  confirmed receipts.
- A disposable private-media purge case proves that temporary suspension
  keeps the existing cleanup and private bytes, does not republish a
  withdrawn preview, and requires an explicit resumed purge. This is
  test-only lifecycle coverage, not production storage or scanner sign-off.

### Local database outage and recovery
With the managed-business test API still running, a disposable PostgreSQL
rehearsal suspended only Coral's database connections: Coral reported
unavailable readiness and served no fallback catalog; Marigold kept its
database connection and booked normally. Coral regained its own booking
history and spare slot without restarting HTTP. Portable backup, loss of
the separate database cluster and production routing are still unverified.

Mobile exact-reference search applies only to loaded past appointments.
Counter roster recovery and browser-restored test subscription figures
require a fresh read rather than displaying stale information. Disposable
PostgreSQL confirms repeating an already completed cancellation cannot
affect a replacement booking or adjacent visit.

### Booking focus, staff waitlist timeout and queue/MFA verification
Live booking availability sends keyboard focus back to the time heading only
when refresh removes the focused time. No replacement is selected. The staff
waitlist count recovers from a stalled read with an explicit retry, retaining
service, date and focus; delayed responses cannot overwrite the fresh count.
Mobile Explore has keyboard-operable minimum rating choices with 44 px touch
targets; the existing rating filter endpoint remains read-only.

Disposable PostgreSQL verifies a queue policy change and a simultaneous missed
ticket rejoin are serialized, retaining the ticket number and FIFO tail when
rejoin succeeds. A privileged test grant works immediately before expiry, has
no effect at or after expiry, and requires fresh proof for a new one-use grant.
These checks enable no production MFA, payment, database or provider behavior.

### Booking cutoffs and private mobile foreground handling
Disposable PostgreSQL verifies a changed branch-local closure blocks all
group appointments when one buffered visit crosses midnight; reopening only
permits an explicit same-key retry and leaves existing appointments intact.
Automatic waitlist reoffer respects the exact exclusive authorization cutoff
even after obtaining the customer lock, leaves the existing offer unchanged
at or after expiry, and does not book without the customer's explicit accept.
A local onboarding draft lock timeout retains the last accepted version and
does not block the neighboring draft from being read.

Mobile appointment check-in now clears private QR data and cancels pending
reads on Android focus loss, including the lifecycle event used by the
notification shade. Returning focus does not restore or reissue a code.
Simulated focus events, offline Android packaging and Expo Chromium passed;
physical shade/runtime acceptance is still open.

On public professional profiles, a generic browse action is distinct
from selecting this specific professional. Changed or expired data
cannot imply a verified reservation or credential. Current verified
availability can restore only the exact scoped handoff after recheck.

### Calendar conflicts, dependent changes and independent lanes
The staff calendar keeps a stale move review open for explanation and close,
but never reactivates its expired choice or sends it after the authoritative
booking or replacement changes. Starting a fresh review requires explicit
staff action. Dependent profile writes have a bounded wait; an uncertain or
mismatched receipt requires a read-only review of the current list before
any new write and does not preserve old consent. Switching a branch on
mobile keeps the service and professional filters, clears old time, and
offers explicit broadening if the chosen service is not available.

Disposable PostgreSQL verifies two separate same-business lanes can each
call their own FIFO head concurrently without consuming a confirmed
appointment. The local private media worker stops claiming further files
if the scanner fails during a batch; earlier derivatives and the currently
failed claim remain private. This does not certify production scanner or
storage behavior.

### Kiosk receipts, budget results and independent verification
A kiosk confirms issuance only after a complete canonical receipt; an
uncertain reply requires an explicit retry with the same request key.
Customer web discovery distinguishes unlisted from truly zero-priced
services. A contradictory or failed budget-filtered snapshot is not
shown; a manual retry preserves the active search. The mobile My Token
proposal list times out and stops its stale read; only a fresh explicit
review may collect consent.

Disposable PostgreSQL verifies that competing professional verification
decisions yield exactly one authoritative private receipt and audit.
The unaffected request and public profile remain unchanged; live
verification is not enabled. A full service-mode round trip back to
hybrid repopulates unsold slots only and preserves an existing confirmed
appointment exactly.

### Rolling capacity, reception start and access verification
A local paused-rule test verifies that editing a rule publishes nothing.
On explicit resume, a newly occupied shared resource and a closed local
date are skipped. The eligible slot is generated without disturbing
existing capacity or either confirmed receipt. An independent PostgreSQL
check verifies that two authorized receptionists starting the same
checked-in visit generate exactly one serving transition after the allowed
time. The original check-in credential does not start a second service.

Staff invitation recovery keeps unverified roster changes uncertain until
a read-only check. Mobile distinguishes a revocation acknowledgement from
verification: a fresh list must still identify the current session and
exclude the revoked session. Test-only admin trends show a complete period
independently from an unavailable comparison, never guessing missing data
or treating it as zero. No live identity provider or subscription feature
is enabled by this increment.

### Isolated recovery and reliable booking/review receipts
An offline same-version copy of a stopped disposable tenant database
cluster was restored into a separate process. Coral recovered its exact
visit and spare slot while Marigold maintained its original connection
and accepted a booking. This verifies local physical recovery, not an
encrypted off-host, portable logical or production backup.

PostgreSQL verifies concurrent customer accept and decline produce one
authoritative decision and one audit, without touching an unrelated visit.
Staff equipment lifecycle receipts now match the branch, action and
expected revision before showing success. On mobile, an uncertain booking
request can be checked explicitly using its exact payload and idempotency
key. Waiting-room calls clear when a page is left; returning requires a
fresh viewer authorization check. No new real devices or providers used.

### Locality recheck and evidence at the availability boundary
Customer web locality results cannot remain actionable after an unverified
read. Apply the same filters to check again; clearing locality returns
focus to its input. The displayed locality is what the business listed,
not a measured customer location. Resource editor spacing now preserves
readable inputs and touch targets under enlarged narrow text. Mobile can
filter loaded past appointments by status and exact reference together
without a new request or hiding upcoming visits.

PostgreSQL validates equipment outage boundaries against the protected
appointment buffer. An outage starting at the exact end does not block
the preceding interval; overlap does. Independently equipped availability
remains usable without modifying confirmed appointments. In the synthetic
subscription ledger, committed renewal invalidates the prior period's
reminder lease even when completion was already waiting on the entitlement
lock; the neighboring tenant is unaffected. Nothing was sent or billed.

### Verified closure, reschedule and preference recovery
A bounded staff closure request never treats a late or invalid date
reply as success; an uncertain result rechecks the current list without
replaying the write. Web self-reschedule verifies the exact replacement,
attendee, service/location, reviewed deadline, and booking receipt
before confirming. Unknown results preserve reviewed consent and
permit only an explicit same-key recheck. Mobile push preference
writes are bounded and require a fresh settings check on uncertainty.
Native permissions, live enrollment and delivery remain unverified.

A disposable PostgreSQL approval-revocation race verifies an old
gallery selection or preview capability cannot republish the revoked
derivative, while neighboring test content remains unaffected.
No production media publication is enabled.

### Recover verified application, walk-in preview and mobile sign-in state

Account uses the existing membership cursor to find pending applications
beyond the first page. It checks at most five pages in one bounded read and
does not offer a new application based on a partial or repeated page.
A staff opening preview is read-only, stalls for at most 10 seconds, and
does not show a delayed opening as actionable after the working-window
inputs change. This changes neither reserve capacity nor existing bookings.

Mobile OTP sign-in requires a fresh code after an unconfirmed verification
and ignores late responses after navigating away. Expo web evidence is not
native runtime or live OTP delivery. Offline key and PostgreSQL client
checks document operational prerequisites only; production MFA and portable
logical recovery are still open.

### Branch time-zone handoff and local queue/review acceptance

A cross-timezone branch preview keeps its branch-local times and shows
the exact business-calendar date its link opens. No appointment time is
selected. Staff can retry a stalled closed-ticket history without showing
unverified rows or writing to the queue. Mobile My Token distinguishes
the walk-in status link from an appointment's reference at reception;
the reference guidance appears only from verified appointment history.

Disposable PostgreSQL verifies that automatic walk-in allocation respects
a booked visit's shared equipment buffer, even with another professional.
An exact boundary is permitted; a one-microsecond overlap is not. A
rejected allocation does not spend budget, move the queue or change
either confirmed appointment. Test-only professional review removes
an affiliated business from the reviewer's queue only after invitation
acceptance, without deciding its request. These checks do not activate
production verification or replace physical-device acceptance.

### Customer offers, date navigation and local production prerequisites

Stalled manual Appointment Offers refreshes time out after eight seconds.
An unverified list cannot expose an old offer for acceptance; refresh
retains keyboard focus and no booking action is replayed. Mobile shows
the selected visit date on a separate live-labelled row, preserving
date-only Previous/Next even when large text wraps.

Local test photo deletion does not advertise readiness while a withdrawn
item's processing claim is active. After it settles, late sanitized
bytes are discarded and only an explicit owner confirmation deletes
the files. The subscription continuity HTTP harness verifies that actual
staff sign-out ends access at the exact 72-hour grace cutoff without
changing the owner's lookup, the customer's appointment, or settlement.
These are guarded development checks, not active production processes.

Staff reschedule availability also times out with a keyboard-friendly
retry. A retry resets selection and requires a new explicit review;
an unverified snapshot cannot send a proposal. The original booking
is unaffected, and customer acceptance is still required.

### Visible discovery context and rolling availability protections

Discover labels the number of displayed businesses from a verified result
and clarifies that each card previews one published appointment time.
An unavailable response does not assert an empty result. Mobile Home
discovery cards use normal page scrolling and still open the intended
business filter without choosing a time. Rolling rule drafts validate
same-day hours, complete in-range breaks and selected weekdays before
sending; the saved policy shows its business-local hours separately
from generation counts. The server continues to authoritatively validate.

Disposable PostgreSQL verified that an in-flight rolling refresh
finishes before a concurrent staff Stop takes effect; the already
committed slot and prior booking remain unchanged, and the next
refresh publishes nothing for the stopped rule. The private media
worker checks both storage directories before each claim. An outage
between items leaves the next upload unclaimed; restored storage
requires a fresh worker. Neither behavior certifies a production rollout.

### Ticket announcements, verified deadlines and local workflow ordering

The public ticket page limits its live announcement to the current state
and instruction, leaving ticket number, date and Retry outside it.
The test admin dashboard shows the inclusive seven-day UTC cutoff from
the verified snapshot, not the clock of the viewing device or a record
of reminder delivery. Mobile Updates labels the latest verified pending
proposal expiry in device-local time with an offset; individual proposals
may expire sooner. None of these views makes a booking or changes data.

Disposable PostgreSQL verifies the opted-in waitlist replacement waits
while the source slot is booked, then offers it to the oldest eligible
waiter only after the customer moves. Acceptance remains explicit, and
the confirmed moved receipt remains unchanged. A synthetic MFA key
rotation rehearsal preserves the exact factor state and existing grant
while permitting the next fresh code with only the new key. That
rehearsal does not implement a production rotation service.

### Account archive and assigned counter interaction

Keyboard focus survives dependent archive confirmation and moves to its
verified receipt only when the user has not moved focus away. Existing
appointments are not cancelled. A reserve lookup at an assigned counter
retains focus during the read; keyboard activation with retained focus
opens a token-specific review. The operator must still choose the reserve
and submit explicitly. No service starts automatically.

Startup task selection now has an explicit local verification matrix:
copied test reoffer opt-ins do not start that worker in production,
copied push credentials alone do not start dispatch, and a test
environment starts no background work even if configured. Worker code
and the engine were stand-ins: there is no delivery, database connection
or production activation in this test.

The local dependent-archive/group-move race preserves one complete
confirmed group, whether archival wins or the move completes first.
The checked outcome agrees with an exact retry, and does not rewrite the
original checkout receipt or hold a partially released replacement.

Mobile completed-visit rating keeps its disclosure open during the
bounded save to show success or uncertainty. It releases the control
after settlement and requires a read-only recheck if no receipt is
confirmed; it never resends automatically.

### Focused service settings and queue policy verification

Service-mode editing keeps keyboard focus on the pending save and hands
it to the verified result only if the owner leaves focus there. An
uncertain result still requires a fresh scoped read. No authorization or
service rules changed. Disposable PostgreSQL also verifies that hybrid
and appointment-only no-show recovery still waits for an earlier visit
to finish and for the exact grace boundary. Time alone does not mark
a visit no-show; an authorized receptionist confirms explicitly.

The booking sheet can return focus to the chosen time without changing
the date, reviewed deadline or URL. If that control is disabled or
absent, it targets the availability heading or refresh rather than
selecting another time. Mobile professional selection wraps into
normal page scrolling with a visible and accessible selected state.
Picking a professional filters times without booking or picking a time.

In the disposable PostgreSQL public catalog, zero-price budgets exclude
unlisted prices, the cutoff includes the protected finish estimate
in each business's local calendar, and an unlisted or hidden rating
does not qualify under a rating filter. These predicates apply before
the global limit. This is correctness evidence, not a new route or speedup.

### Owner guidance, assignment review and independent verification

The Business setup preview provides a focusable route back to the active
step after long guidance without resetting it or granting access.
Counter Settings reviews the exact assignment removal before asking
for explicit confirmation; it does not revoke the staff member's role.
Leaving during a pending removal requires checking the roster again
rather than replaying the request. Mobile group receipts show counts
for verified appointment states without a new read or write.

Disposable PostgreSQL verifies a suspended business's saved test gallery
and derivative are not served publicly; a neighboring gallery is
unchanged. The parallel first-evidence/independent-review case requires
a new explicit decision if approval arrived before evidence. Reading an
updated request does not itself approve it. No production modes or
external providers were enabled.

### Arrival clarity and scoped preparation

Public professional pages list separate service names from the currently
published preview; they are not a full menu, evidence of credentials or
a booking. Reception describes which QR action records Checked in vs
starts Serving, and confirms when service has not started. Mobile
Explore exposes limited sort options alongside search without changing
which results or availability qualify.

Disposable PostgreSQL verified that a held queue transfer is blocked
while paused, lane resume does not move or call the held ticket, and
staff must explicitly transfer and resume the call while the booking,
neighbor and FIFO remain distinct. The anonymous display reveals only
fixture token/counter state. In the separate test-only onboarding
stack, a pending draft save is denied after the tenant becomes active;
the previous saved revision stays intact. Production grants, checkout
and actual phone-camera acceptance are not implied.

### Scoped filter controls and physical acceptance evidence

Clearing a service, budget or finish-by constraint returns keyboard
focus to a relevant date heading or input. It does not reset unrelated
filters or select another appointment. In disposable PostgreSQL,
switching to queue-only revoked the pending offer without changing the
confirmed booking. Returning to hybrid released eligible capacity,
but did not reactivate the revoked offer.

The offline physical-acceptance checker summarizes manually recorded
cases for an exact candidate and exact installed artifacts. It does not
treat Expo Go, export or emulation as physical evidence, and separates
QR arrival from Start → Serving. No native checks or notification delivery
were claimed by the checker itself.

Waiting-room calls announce the anonymized token, call state and counter
as one message. Equivalent polls and reordering do not repeat it.
Mobile dependent consent binds to the exact trimmed name; changing
it, including reverting after an edit, requires fresh confirmation.
The existing Add action and authorization checks remain explicit.

The offline PostgreSQL tool preflight now leaves caller input untouched
while checking installed client versions. Its local fixture tests do not
open a database or run a backup or restore. The portable recovery gate
remains open.

Directional branch travel is covered by a local PostgreSQL regression:
disabling or re-enabling one route leaves its reverse unchanged. A
stale revision cannot re-enable the disabled route. No production
database was accessed.

Focused browser coverage now exercises exact booking-card focus return
and independent mobile Explore budget clearing. The audit records the
tested widths and preserves the separate native-device acceptance gate.

A disposable PostgreSQL group-checkout case verifies that taking one
previewed slot leaves neither group visit booked and consumes no group
tokens. When the other customer cancels that slot, an explicit retry
can book both visits atomically; the unrelated confirmed visit and
receipt replay remain unchanged.

The portable recovery checklist separates a logical restore into a
fresh cluster from the existing same-cluster rehearsal. The cloud
client preflight still lacks pg_dump, pg_restore and psql; no logical
archive or restore was attempted.

The public branch's limited published-date preview has a named,
visibly focused recovery region. Repeated failure and recovery were
verified in narrow Chromium viewports without a write or a refetch
of the full profile.

Staff equipment pagination retains keyboard position through an
unconfirmed next page and moves to the first newly shown item on
success when staff were still on the pagination control. The
responsive gated-read test exercises failure and retry with 25 prior
items and sends no mutation.

The mixed-load report requires a confirmed receipt matching the booking
request and a positive integer token; an unexpected receipt stays in
elapsed-time statistics without being counted as confirmed. Offline
tests verified reporting only, not latency or capacity.

A disposable PostgreSQL regression confirms a same-day appointment
closure blocks new appointment bookings without changing a confirmed
visit or the walk-in order. The reserved walk-in slot still dispatches
the first token exactly once, and reopening restores appointment
availability without dispatching the next walk-in.

Reception QR review keeps focus on the chosen arrival action while
pending without allowing duplicate activation. An explicit check-in
or start shows its verified receipt without stealing focus if staff
moved to another control. My Bookings keeps keyboard context when a
background refresh removes past-appointment pagination. Both were
verified in narrow production-build Chromium with synthetic data.

Waitlist mode-change coverage verifies that temporary walk-in-only
mode revokes but does not revive an old offer when hybrid returns.
The reopened slot goes to the next eligible guest who has not
already received that slot; a different slot still respects the
older eligible guest. Existing bookings are unchanged.

Discover's category-only recovery preserves the active search and
filters. Staff Calendar date buttons communicate their actual load
state, and mobile Profile's Escape dismisses a session review
without revoking a session. The UI audit records narrow Chromium
coverage; device and assistive checks remain separate.

Two receipt-validated synthetic cloud runs at `523232c` each
confirmed 20 unique bookings out of 100 mixed requests with no
unexpected results or invalid receipts. Read and booking p95 missed
their targets in both runs; no tuning, production validation or
controlled performance comparison was performed.

The source recovery checklist records how to verify a committed
differential bundle in isolation and preserve local changes when
histories diverge. It is not a database backup, deployment, or
restoration of an actual user checkout.

A fresh local PostgreSQL regression confirms that a waitlist hold
prevents an explicit reschedule while retaining the original booking.
Once the hold is declined, only an explicit retry moves the booking;
the original slot is released and replay returns the same receipt.

Mobile Home labels Confirmed, Checked in and In service independently
of scheduled time. It hides status when verification fails and uses a
read-only recovery from the home card.

An exact Reservations lookup now distinguishes an unavailable board,
a newer lookup than the board, and an entry absent from the current
board. The existing authorization and current-board action checks
are unchanged. Narrow Chromium verified the recovery descriptions.

The public Business setup guide now centers and focuses the current
step when that step is activated from the list. At narrow widths,
this preserves open guidance without changing setup state, making
a payment, or activating the workspace.

A two-service group regression on fresh PostgreSQL covers staff
absence and equipment failure at once. Resolving staff absence
restores only that slot to the catalog. Group checkout remains atomic
until both are available; the explicit same-key retry then creates two
visits and replay returns the original group receipt.

A disposable PostgreSQL regression verifies a missed walk-in can
rejoin the same day while the lane is paused. Its number is unchanged,
it joins behind the already-waiting guest, and rejoin claims no reserve.
Resuming neither calls nor reorders tickets; the earlier guest receives
the available reserve only through explicit in-order dispatch.

A disposable PostgreSQL check uses two slots on the same UTC date
but opposite sides of Kolkata midnight. Each local visit date has
its own waitlist ordering. After an offer is declined, the next eligible
guest for that same local date is offered the slot; the other date
remains independent and nothing is booked without explicit acceptance.

A disposable PostgreSQL boundary check compares buffered finish times
at two branches in the same business timezone. A slot finishing exactly
at the chosen cutoff appears and books without late-finish consent; one
finishing just past it is excluded, and direct booking still requires
explicit late-finish consent. Booking one branch does not consume the
other branch's appointment.

A disposable PostgreSQL rolling-schedule regression checks a confirmed
visit whose shared-room buffer ends at Kolkata midnight or continues
just past it. Midnight generation respects that boundary while the
independent room remains bookable and the existing receipt is unchanged.

A disposable PostgreSQL receptionist workflow confirms that switching
to walk-in-only preserves an existing reception booking, blocks new
manual appointments, and permits in-order walk-in dispatch. Switching
back to hybrid preserves both receipts and permits an explicit
same-key manual appointment retry exactly once.

A disposable PostgreSQL regression verifies an active waitlist hold
prevents accepting a receptionist-proposed replacement. Neither the
original visit nor hold changes. A waitlist decline releases the slot;
only explicit customer acceptance replaces the visit, and replay returns
the same replacement receipt without duplicating a token.

A disposable PostgreSQL group journey verifies that one delayed
provider does not block an attendee assigned to an independent provider.
The delayed member keeps the original booking through the recovery grace
window; reaching its cutoff does not change the booking until staff act.
The other member's service can start and finish without a group-wide
status or receipt-version change. See the [UI audit](phase-1-ui-ux-audit.md)
for complementary Calendar-to-Reception selection, offer review consent,
and mobile proposal timezone evidence.

Disposable PostgreSQL confirms that cancelling a pending priority
ticket restores the protected FIFO head. Reception cannot let a second
customer bypass that head; the assigned counter can deliberately call
the head, after which a new priority review may be used. An adjacent
queue stays unchanged. See the [UI audit](phase-1-ui-ux-audit.md) for
row-specific Queue Command guidance, fresh waiting-room calls after tab
return, and mobile Profile session verification.

Disposable PostgreSQL verifies that an equipped rolling rule skips the
repeated autumn daylight-saving hour in America/New_York. Local starts
on either side keep the intended civil times with their respective UTC
offsets. Stop and resume preserve the existing confirmed visits and
create no duplicate slots. See the [UI audit](phase-1-ui-ux-audit.md)
for the saved rolling policy review, professional preview recheck and
mobile booking preference continuity.

A disposable PostgreSQL branch-closure journey confirms that a blocked
waitlist hold does not silently become an appointment at a different
branch. Staff explicitly withdraw and issue a fresh offer, and the
customer explicitly accepts before any visit changes. Reopening the
branch does not revive the withdrawn offer or alter neighbors. See the
[UI audit](phase-1-ui-ux-audit.md) for exact branch and appointment
handoffs and interrupted saved-business removal.

A disposable PostgreSQL group move verifies that disabling appointment
capacity for one service cannot move only part of a group. Both original
receipts and tokens stay unchanged; returning to hybrid restores the
target choices, and only a deliberate retry moves both once. The
[UI audit](phase-1-ui-ux-audit.md) records separate waitlist-receipt,
Reception QR and mobile history recovery.

A disposable PostgreSQL pause/resume journey confirms that an already
reviewed priority and the protected FIFO head survive a lane pause.
Resume does not dispatch anyone: the assigned counter explicitly calls
the priority once, and the protected head cannot be bypassed again.
The same-service confirmed appointment stays unchanged. The
[UI audit](phase-1-ui-ux-audit.md) records complementary kiosk
availability, counter setup and mobile applied-date behavior.

Disposable PostgreSQL verifies independent late-arrival handling:
staff record a no-show for one provider without changing the status,
token or original slot of the other provider's appointment. The late
arrival can still present its QR and begin service only after the
authorized staff action. See the [UI audit](phase-1-ui-ux-audit.md)
for repeated-time labels, loaded reservation filters and mobile
group preview recovery.

Disposable PostgreSQL verifies kiosk replacement with an existing
cooldown and live ticket: the original ticket stays valid, reception
can continue manual issuance, and the replacement follows the existing
cooldown. The assigned counter calls in FIFO order and leaves the
confirmed appointment untouched. The [UI audit](phase-1-ui-ux-audit.md)
records Discover focus continuity, disruption resolution review, and
mobile offer-decline reconciliation.

An end-of-shift PostgreSQL rehearsal verifies that closing the walk-in
lane after its last active visit does not change a separately checked-in
appointment for the same service. Staff start that appointment under its
original booking and token, without opening a walk-in lane. See the
[UI audit](phase-1-ui-ux-audit.md) for companion cancellation, reception
lookup and mobile dependent receipt checks, and the
[acceptance status](phase-1-acceptance-status.md) for remaining gates.

The booking latency test harness now measures successful tenant-row
acquisition and protected booking work through commit, only in
explicitly enabled loopback tests. Five 100-attempt trials matched all
100 booking receipts with no unexpected outcomes. Tenant acquisition
p95 was 121–130 ms in the measured mixed bursts versus 2.6–5.0 ms
one request at a time. Admission remained the larger observed delay,
and both burst targets are still open. See
[the baseline and next comparison](phase-1-mixed-load-baseline.md).

A controlled booking-placement experiment under the same 100-request
mix increased median tenant acquisition when placing all 20 bookings
on either one of two synthetic businesses, but did not show a
consistent change at p95. All five bursts returned 20 correct
receipts and zero errors. The independent single-slot PostgreSQL
race verified one booking, event and token, with stable winner replay.
Both performance targets remain open; see
[controlled tenant concentration](phase-1-mixed-load-baseline.md#december-12-extra-run-controlled-tenant-concentration-6221cfaa).

A receipt-only scheduling candidate was **not merged** after four
paired mixed bursts and a serial sanity pair showed no repeatable
latency improvement. Nine PostgreSQL-backed checks passed on each
version. Retained the overrun/deadline receipt and dependent privacy
regressions; booking runtime and admission settings remain unchanged.
See the [experiment evidence](phase-1-mixed-load-baseline.md#december-12-extra-run-receipt-projection-candidate-not-merged).

The native logical recovery checkpoint passed locally with three
disposable PostgreSQL 17.12 clusters. After the original was stopped,
the restricted restored API reproduced its synthetic booking, waiting
queue and catalog, while the independent neighboring business preserved
its records and accepted a new booking. The verified migration head
and normalized public schema matched. See the
[portable recovery receipt](phase-1-portable-recovery-rehearsal.md).
Production encryption, storage, retention and tenant recovery were not
tested.

The local secure media scanner rehearsal now repeats with a verified
real ClamAV and Pillow. The clean image and its sanitized derivative
passed both scans, the benign marked image and malformed image did
not yield a preview, and a stream limit or stopped scanner failed
closed. A separate fresh PostgreSQL run verified the private worker
could stage a metadata-free image; no upload or publication was
enabled in production. See the
[local scanner and worker receipt](private-media-worker-adapters.md).

Disposable PostgreSQL verifies that sign-out ends a pending staff-removal
approval and that revoking a staff member prevents an earlier counter
assignment for that member. A newly authorized current action still
works and the other business remains unchanged. The narrow default
Workspace build keeps normal Staff access available without test MFA
controls. See the
[privileged access decision checklist and local receipt](phase-1-privileged-policy-decisions.md).
No production identity or MFA enforcement was enabled.

### December 12, 10:30 p.m. IST: CI and queue acceptance

- The CI contract job now includes the existing physical-evidence, Git bundle,
  logical-recovery, portable launcher, and synthetic timing/receipt checks.
  All 51 passed locally with the exact-version recovery tests included, plus
  the 5 API contract tests and 22 checked operation definitions. Hosted CI has
  not run for this local candidate.
- Fixed the backend static type-check failure for an absent ASGI server
  address. The test-only, exact-route, loopback and port restrictions remain
  in place. The full 93-file backend mypy check, Ruff, and 31 timing and
  admission tests passed. No new latency measurement or tuning was performed.
- Fresh disposable PostgreSQL passed all 5 live queue endpoint tests.
  While dispatch is paused, reception can still issue general walk-in tickets;
  repeating the same request returns the same ticket. Pausing and resuming
  one service does not reorder or dispatch either waiting list or change the
  second service. This was an API regression, not a physical reception test.
- The portable recovery preflight can require the exact PostgreSQL client
  minor release used by a recorded drill. Missing or mixed versions stop the
  strict check before database work. This checked version fixtures, not a
  new restore, staging, or production backup.
- Customer group cancellation now starts on Keep and restores focus to the
  same receipt after dismissal; enlarged narrow layouts passed the targeted
  production Chromium fixtures. Mobile appointment QR backs off in-place
  after a rate-limit response and requires an explicit retry; 15 Expo web
  Chromium scenarios passed. Read the UI audit for exact scope. The integrated
  client run passed 54 web and 117 mobile unit checks and both type checks.

### December 12, 11:00 p.m. IST: migration and scoped integrity

- A fresh offline PostgreSQL 17.12 instance passed the CI migration
  sequence through `0070_public_branch_address`: upgrade, downgrade
  to an otherwise-empty schema, re-upgrade, and no migration drift.
  This used cached Python 3.12 and did not exercise hosted CI or a
  rollback with populated records. No migration changed.
- Six real disposable PostgreSQL disruption API tests passed. An
  equipment fault overlapping a booking's turnaround blocks new
  conflicting bookings, not the appointment at the exact fault end.
  Resolving restores the unavailable time and preserves the original
  and neighboring business receipts.
- Catalog load checks now reject same-business duplicates, unseeded
  slots, and omission of slots guaranteed to be visible. A real
  concentrated-loopback correctness run returned all 80 valid reads
  and 20 confirmed bookings with no duplicates; 22 offline harness
  checks include the negative fixture. No target or speed claim.
- The bounded source bundle header check now covers legacy as well as
  exact-prerequisite receipts; 8 offline synthetic Git checks passed.
- Mobile waitlist now verifies a new join receipt and the exact next
  cancellation revision before showing success; unsupported receipts
  require a read-only reload. Business profile booking links now have
  a keyboard return target instead of losing focus on close. Ten Expo
  web Chromium checks and the focused production web fixtures passed.
  The integrated clients passed 54 web and 117 mobile unit checks and
  both type checks. Physical devices and hosted CI remain open.
