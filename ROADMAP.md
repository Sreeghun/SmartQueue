# Parallel development and integration gates
All tracks start together after shared contract review; milestones are integration gates, not sequential department handoffs. Use isolated worktrees/branches and mock adapters. Integration owner merges small changes, resolves conflicts, runs CI and updates tasks. Do not assume Codex can spawn agents in every interface; if unavailable use separate sessions/worktrees or one agent alternating tracks.
M1 Foundation: design tokens/web shell, auth/tenant schema/API, mobile shell, fake communication adapters, CI/local infrastructure. Gate: clean setup, builds, migration and tenant auth tests.
M2 Core queue: transactional engine, receptionist/live queue, mobile booking, fixtures and concurrency tests. Gate: end-to-end manual booking and queue lifecycle.
M3 Live experience: WebSockets, public display, mobile tracking, push adapter, analytics. Gate: reconnect and notification failure tests.
M4 WhatsApp: verified webhook, inbox, tools, templates, handoff. Gate: sandbox tests and approved provider setup.
M5 Voice: call adapter, multilingual flows, DTMF, handoff. Gate: consent, latency and sandbox tests.
M6 SaaS: platform admin, subscriptions, usage and payment adapter. Gate: tenant isolation and billing sandbox.
M7 Production readiness: load/security/recovery, accessibility, monitoring, pilot. Gate: user approval and verified real integrations. Independent work on later tracks may start earlier with mocks; do not bypass gates.

## 2026-12-06 integration checkpoint

M1 is integrated on `master` in `D:\SmartQueue-AI`. Local contract tests, PostgreSQL migration and tenant isolation checks, the web build and browser tests, and Expo exports provide implementation evidence. M1 remains in acceptance review while hosted CI, Compose service startup, Redis runtime, and native device smoke are unverified.

M2 uses the approved FIFO and audited priority rules, transactional outbox and optimistic versioning. Appointment capacity and rejoin policy remain open. Keep the end-to-end booking and concurrency gate in place.

## Expanded scheduling development checkpoint

Expanded owner-approved scope is in [delivery map](docs/expanded-product-scope.md). This increment adds appointment foundation alongside (not instead of) the M2 queue engine. All integration/acceptance gates remain open.

On 2026-12-07 the Winterfell development branch passed local PostgreSQL and client verification for its reservation queue and security increment. The full queue-only engine and production gates remain open. Docker service health and basic Redis connectivity were observed locally. Redis failure recovery, hosted CI and native devices still require separate verification.

Rolling availability review: initial persistent professional rules, bounded rolling generation and date-specific selection added. Safe rule edits/slot provenance, full calendar, secure media, payments, walk-in sessions, production event infrastructure, native testing and commercial UI remain acceptance/release work.

Premium editorial interface candidate: initial customer, operations and mobile composition revised; full commercial visual acceptance, real media, native gestures, real-time and security feature expansion remain open.

## Phase-based delivery

The [Master Feature Registry](docs/master-feature-registry.md) maps eleven internal engineering tracks to exactly three delivery phases, with security, load testing and cost controls mandatory across every phase. Phase 01 is in review, not complete.

## Final delivery grouping

Three major deliveries: (1) core platform and premium experience, (2) intelligence, real-time integrations and commercial functionality, (3) production readiness. Smaller engineering increments are internal evidence, not completed delivery phases. The core candidate adds staff access, recurring revision, calendar retrieval and customer discovery foundations; remaining scope is explicitly tracked in `docs/master-feature-registry.md`.

Phase 1 now includes optional branch and resource assignment for individual, batch and rolling appointment availability. Phase-wide acceptance and native-device verification remain open. See [the task board](TASKS.md).

The Phase 1 appointment arrival workflow includes a web QR for the booking owner and a reception confirmation for the current business day. Native issuance and physical scanner acceptance remain open.

The Phase 1 group increment covers atomic checkout for two to five appointments at one business, a private itinerary, and individual appointment changes. Multi-item changes, travel-aware scheduling across branches for the same attendee, and physical-device acceptance remain open.
