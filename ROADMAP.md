# Parallel development and integration gates
All tracks start together after shared contract review; milestones are integration gates, not sequential department handoffs. Use isolated worktrees/branches and mock adapters. Integration owner merges small changes, resolves conflicts, runs CI and updates tasks. Do not assume Codex can spawn agents in every interface; if unavailable use separate sessions/worktrees or one agent alternating tracks.
M1 Foundation: design tokens/web shell, auth/tenant schema/API, mobile shell, fake communication adapters, CI/local infrastructure. Gate: clean setup, builds, migration and tenant auth tests.
M2 Core queue: transactional engine, receptionist/live queue, mobile booking, fixtures and concurrency tests. Gate: end-to-end manual booking and queue lifecycle.
M3 Live experience: WebSockets, public display, mobile tracking, push adapter, analytics. Gate: reconnect and notification failure tests.
M4 WhatsApp: verified webhook, inbox, tools, templates, handoff. Gate: sandbox tests and approved provider setup.
M5 Voice: call adapter, multilingual flows, DTMF, handoff. Gate: consent, latency and sandbox tests.
M6 SaaS: platform admin, subscriptions, usage and payment adapter. Gate: tenant isolation and billing sandbox.
M7 Production readiness: load/security/recovery, accessibility, monitoring, pilot. Gate: user approval and verified real integrations. Independent work on later tracks may start earlier with mocks; do not bypass gates.
