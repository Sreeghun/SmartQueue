# Testing and release rules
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
