# Testing and release rules

## Appointment QR check-in

With a migrated disposable `smartqueue_test` database configured, run `python -m pytest -q tests/test_appointment_check_in.py tests/test_ticket_reference.py tests/test_customer_reschedule.py tests/test_reschedule_proposals.py tests/test_web_session_policy.py tests/test_security_headers.py` from `backend`. Use PostgreSQL's UTC session timezone for the existing scheduling tests that compare serialized timestamps.

Build the web client, then run `scripts/verify-actual-shift.ps1 -Python <backend-python> -Scenario AppointmentCheckIn` from the repository root with the test database configured. Chrome forwards browser requests to the isolated HTTP API, independently decodes the rendered QR, and verifies that the reception Start appointment action transitions the real booking to serving exactly once. PostgreSQL regression also covers early arrival, unresolved earlier work, role and tenant checks, and concurrent attempts.

## General test coverage

Use Pytest with real PostgreSQL integration tests, frontend unit tests and Playwright, mobile component tests and device smoke tests. CI lint/typecheck/build/test and migration checks. Test auth/OTP expiry/rate limits, roles, tenant isolation across reads/writes/events, service configuration, token state transitions, appointment capacity, queue pause, skip/rejoin, audit, ETA range, idempotency, webhook signature/replay, AI tool authorization, consent, delivery retry, subscription limits, responsive UI and accessibility.
## Mandatory scenarios
100 concurrent token requests produce 100 unique sequences and no lost bookings; repeated identical idempotency key produces one token; mismatched payload conflicts. Duplicate webhook creates no duplicate booking. Concurrent call-next never assigns same token twice or overfills counter. Tenant A cannot read/write tenant B data via IDs, search, exports, WebSocket or AI tools. AI outage leaves manual booking working. Notification failure does not cancel confirmed booking. Redis outage does not corrupt queue. Reconnect reconciles snapshot and events. Restore backup in isolated environment and reconcile outbox. Test noisy/code-switched voice and human handoff; verify no clinical triage. No real PII in fixtures. Measure p95 latency and load; targets to be agreed after baseline. Report exact results and distinguish mock/sandbox/live verification. Never claim production readiness with skipped critical tests.
## Risk controls
Provider outages: manual fallback, retries, delivery tracking and alternate channels. Inaccurate ETA: ranges and dynamic recalculation. No-shows: reminders/grace/rejoin. Network outage: documented manual procedure; offline sync only if implemented and tested. Cost: quotas and usage monitoring. Database failure: backups and recovery; Redis cache only. AI misunderstanding: clarification and confirmation. Privacy: encryption, least privilege, redaction and retention. Security review before pilot.

## Verified M1 scope

The local suite checks the approved contract and generated TypeScript definitions, the five implemented auth and tenant operations, mock OTP lifetime and throttling, membership isolation, tenant timezone default and overrides, and production mock rejection. The backend suite uses a disposable PostgreSQL database. Web checks include token and theme unit tests plus a production build browser smoke for keyboard focus, reduced motion and a narrow viewport. Expo checks cover lint, type checking, fixture tests and bundle export for Android, iOS and web.

Native device smoke, hosted CI execution and actual Compose service startup remain open. The queue concurrency, appointment, webhook, recovery and provider scenarios above apply when those features land. See [AUDIT_LOG.md](AUDIT_LOG.md) for exact executed commands and results.

## Expanded scheduling development checkpoint

Run `scripts/verify-scheduling.ps1` on the existing Windows setup after patch review; optionally `-RunClientBuilds`. It uses only `smartqueue_test`, restores process environment, and does not provision services. PostgreSQL integration tests include overlap, replay, role isolation, deadline warning and 12 concurrent reception attempts. Current environment results and limitations in [delivery map](docs/expanded-product-scope.md).

### Availability increment gates

Run the existing `scripts/verify-scheduling.ps1 -RunClientBuilds` after applying the availability patch. The new PostgreSQL test covers generation, replay, protected walk-ins, tenant scope and conflict rollback. See `docs/availability-brand-increment.md` for exact current verification limits and acceptance steps.


## Reservation queue and security increment (review)

New security/queue regression tests and local acceptance steps are described in `docs/queue-security-increment.md`.

The Windows verification script supports `-RunClientBuilds -RunBrowser`. The browser suite tests queue recovery with intercepted synthetic API responses, alongside preview keyboard navigation and reduced motion. PostgreSQL scheduling coverage submits 100 reservation requests with distinct slots and checks that every committed token has a unique sequence. Native device runtime, hosted CI and live provider checks remain open.

Run `.\scripts\test-dev-process.ps1` for the managed launcher safety suite. It creates only harmless test children, checks refusals for stale or incorrect ownership metadata, and verifies that stopping an owned job leaves peers running. Native application restart is a separate smoke test.

## Rolling availability verification

Run `scripts/verify-scheduling.ps1 -RunClientBuilds -RunBrowser` from the project root with Docker and the existing pinned dependencies. Revision 0008 must be tested against `smartqueue_test` before backing up and explicitly migrating development. New tests cover local-date arithmetic, closure dates, capacity reserve, DST skips, strict input validation, bounded horizons, recurring authorization/duplicate/conflict/replay/stop behavior, and a browser fixture switching dates. Local archive-build evidence: selected 28 Python tests passed; one new PostgreSQL integration test skipped (no test DB); 13 JS tests passed on Node 22 with a local design-token link; five contract QA tests passed; 22-operation foundation check and expanded draft schema/ref check passed; shared client strict TypeScript and six TS/TSX syntax checks passed; offline migration SQL generated. Full pinned lint/types/build, browser run, real DB and native checks are pending.

- Tenant lock-order regression: 36 concurrent requests tested; 54 backend, 11 web and 2 mobile tests passed.

## Core candidate verification

New `backend/tests/test_core_access.py` covers strict inputs, invitation identity binding, staff authorization/revocation, recurring revision/resume, calendar paging, private favorites and completed-booking ratings. The PostgreSQL scenarios require `smartqueue_test`. The calendar browser fixture now asserts that the selected date is sent to the server. Available local evidence: 32 Python tests passed, 15 skipped; 19 web and 2 mobile unit tests passed. Run the existing `verify-scheduling.ps1 -RunClientBuilds -RunBrowser` on the pinned Windows environment before migration or activation. No full framework, load, native device or production claim.

## Realistic shift acceptance

`backend/tests/test_walk_in_recovery.py` uses the application API, real PostgreSQL, signed sessions and synthetic accounts for a customer, a supervisor, and two separately assigned counter operators. While the customer books, both operators try to claim the same walk-in. The test checks one winner, restricted role access, skip and capacity release, same-number tail rejoin, redispatch and completion, audit history, and the unchanged confirmed appointment. Run against a migrated `smartqueue_test` database only. The default Chrome workflow uses synthetic API fixtures separately. Also run the opt-in actual browser/API scenario with `scripts/verify-actual-shift.ps1 -Python <project-venv-python>` after building the web app and migrating the disposable database. Set `TEST_DATABASE_URL` only to the local `smartqueue_test` PostgreSQL database; the script refuses other targets. Add `-Visible` to watch the actions in Chrome; it keeps the verified result on screen for 45 seconds under this option. The runner starts a loopback API, adapts the test browser origin, and forwards real API requests/responses. It proves the UI writes missed-call recovery through the application to PostgreSQL and that the customer appointment remains confirmed. The test uses signed test sessions and no real customer records. For the token-only waiting-room scenario, select `-Scenario WaitingRoom` (optionally with `-Visible`). The test opens a real viewer tab, checks the limited public projection, and stops the link to confirm the viewer clears. Select `-Scenario CounterFloor -Visible` for digital ticket and kiosk checks together. Chrome checks the existing ticket and QR link without a Print control. The kiosk check retries a deliberately interrupted response against the actual local API, confirms only one receipt, then verifies visitor reset and revocation. Use `-Scenario TicketStatus -Visible` to see the QR and status flow against the real local API. The test independently decodes the rendered SVG using a QA-only decoder and compares the decoded address to the same-origin status link. It writes `telugu-ticket-status.png` to the Playwright test output: the synthetic status screen with its public ticket number, not the QR or browser address. This is desktop Chromium evidence, not a physical mobile camera test. It verifies redaction, anonymous access with no cookies, and a subsequent status update on cancellation. `-Scenario ServiceModes -Visible` tests real owner switches in Chrome, checks customer catalog and booking behavior, and verifies that a confirmed appointment survives the mode change. Local acceptance does not replace a pilot or production load testing.

The opt-in real Chrome shift suite (`qa/browser/tests/actual-shift.spec.js`, `SMARTQUEUE_ACTUAL_SHIFT=1`) runs with the real local FastAPI and disposable PostgreSQL. Set `SMARTQUEUE_CLOSE_MISSED=1` for the receptionist closure plus the anonymous QR-status case, or leave it unset for the rejoin case. Keep API on loopback and use synthetic OTP/accounts; browser traces, videos and screenshots are disabled for this suite.

## Local verification reviewer workspace

The opt-in Chromium tests use `NEXT_PUBLIC_SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST=true` in the loopback Next.js development server and `SMARTQUEUE_VERIFY_LOCAL_BUSINESS_RESULT=1` for the test runner. The actual-browser case additionally requires `SMARTQUEUE_ACTUAL_VERIFICATION_REVIEW=1`, the disposable `MFA_TEST_DATABASE_URL` at loopback port 55463, and `SMARTQUEUE_FIXTURE_PYTHON` pointing to the pinned backend Python environment. Run the test API only on loopback port 8188 with `SMARTQUEUE_ENV=test`, fixture OTP and `SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST=true`. It provisions and removes only a synthetic reviewer grant. The production reviewer-page negative check runs without the local opt-in.


### Local automatic waitlist replacement candidate
Run the existing offer regression with the migrated disposable PostgreSQL database and targeted staff-offer Chrome suite, including the two-sweep race, inactive assignment and same-key opt-in retry. The isolated advisory SELECT test uses SQLite only and cannot establish PostgreSQL locks or transaction safety. See `docs/phase-1-waitlist-reoffer-runner.md`.

Account/security candidate: run `python -m pytest tests/test_native_account_sessions.py tests/test_verification_snapshot.py tests/test_verification_attestation.py tests/test_media_processing.py tests/test_media_quarantine.py tests/test_web_session_policy.py tests/test_tenant_auth.py -q` in the pinned backend environment with migrated isolated `smartqueue_test` (never the development database). Run Ruff and mypy; mobile `npm test`, lint, typecheck and all-platform Expo export. Archive environment: 35 focused Python tests and 3 mobile model tests passed, standalone TS and Python compile passed; PostgreSQL collection blocked by missing pyotp. Native device and production acceptance remain open.

Local browser acceptance: actual-finish-by.spec.js is opt-in with SMARTQUEUE_ACTUAL_SHIFT=1 against the real loopback test API on 8188 and disposable PostgreSQL. Run with production web build. The Asia/Kolkata browser requires re-consent after a deadline edit, and the stored UTC deadline corresponds to the selected local time.

Combined local check at 79cfab2: 268 PostgreSQL tests passed and 33 skipped, with a fresh schema and no Alembic drift. Standard production Chrome initially returned 72 passed, 43 opt-in skips and one expiry assertion timeout. The assertion now observes enabled Send controls atomically; all 10 proposal tests and 6 extra expiry repeats passed without application changes. The full Chrome suite was not rerun after the targeted correction.

### Combined Phase 1 appointment handoff
The opt-in browser test `qa/browser/tests/actual-phase-one-journey.spec.js` uses the production web build with FastAPI and a disposable loopback PostgreSQL database. It books for a dependent with a business-local finish-by time, releases that slot by cancelling, and tests staff waitlist issuance and explicit acceptance with an exact retry. It then checks in using the appointment QR code's text, waits for the original appointment start, and starts and completes service in Queue Command. The test does not require or claim physical-camera or native-app coverage.

The default PowerShell `-Scenario Shift` selects the missed-walk-in
scenario (`actual-shift.spec.js`), not this appointment handoff. For the
handoff, first build the web client for the exact checkout under test
and ensure FastAPI on `127.0.0.1:8188` is ready against a fresh, migrated
loopback `smartqueue_test` database. The API must be in test mode with
the mock OTP configured for the browser fixture. With the existing test
dependencies available, explicitly select the appointment spec from
`qa/browser`:

```sh
SMARTQUEUE_ACTUAL_SHIFT=1 npm test -- actual-phase-one-journey.spec.js --workers=1
```

On PowerShell set `$env:SMARTQUEUE_ACTUAL_SHIFT='1'` before the same
`npm.cmd test` selection. Record the named appointment handoff actually
passing, not just the runner exit status or a discovered/skipped test.
Do not enable the guard unless the disposable API and database have
been verified.

### Opt-in Phase 1 verification on disposable PostgreSQL

The normal suite skips checks that need dedicated local MFA storage or a real waitlist worker. Run `bash scripts/verify-phase1-opt-in-local.sh` with the backend's Python and two freshly migrated local PostgreSQL databases. Set `MFA_TEST_DATABASE_URL` to the dedicated `winterfell_privileged_mfa_test` database on 127.0.0.1:55463, and `TEST_DATABASE_URL` to `smartqueue_test` on a separate explicit loopback port. Optionally set `WINTERFELL_BACKEND_PYTHON` to the existing backend virtual environment's Python. The runner does not create schemas, change production, or use live credentials. Run with no application data in either database.

This verifies synthetic business verification, exact-action MFA grants and enrollment/recovery, backup-code replay protection, and the opt-in waitlist worker's ability to reoffer once without booking for the recipient. It does not claim native-device behavior, live OTP, or production enforcement.

### Physical phone acceptance

Use [the physical-device checklist](docs/phase-1-physical-device-checklist.md)
when the laptop and test phone are available. Record separate results
for actual camera, mobile browser and native Android/iOS; cloud browser
coverage is not a substitute.

The opt-in actual Platform Admin overview counts all registrations on its
test stack. Run `actual-platform-admin-overview.spec.js` against its own
fresh disposable PostgreSQL instance rather than sharing a database with
concurrent ticket or booking journeys that create businesses. The scoped
dashboard fixture tests can run independently of that database.
