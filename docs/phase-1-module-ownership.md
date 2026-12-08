# Phase 1 handoff and module ownership

This is the committed source for parallel implementation, not a Phase 1 sign-off. Start any proposed patch from the exact SHA in SOURCE-GIT-STATUS.txt. Preserve existing behavior and use synthetic data. Do not apply external patches without local review. Do not commit across another owner's boundary or make a shared API/schema change without coordination.

## Safe modules for independent ChatGPT patches

1. **Public business/professional profile UI polish (recommended first).** Own only `apps/web/app/business/**` and public-profile fixture tests (`qa/browser/tests/public-business-profile.spec.js`, `profile-fallback.spec.js`). Improve keyboard/accessibility, reduced-motion, responsive loading/error/empty and navigation states using the existing public projection. Keep credentials, reviews and media honest; do not invent data or change discovery APIs, pricing, routing, or media authorization.
2. **Staff calendar interactive UI prototype.** Own new leaf components under `apps/web/app/operations/calendar-*` and standalone fixture tests. Build accessible drag and keyboard selection with a confirmation preview. No booking writes, no new endpoint, no reusing an appointment timestamp as a commitment. The integration owner owns the existing calendar entry point and will wire validation only after the contract is agreed.
3. **Anonymous waiting-room presentation.** Own `apps/web/app/waiting-room/**` and its presentation tests only. Improve accessible high-contrast/large-screen empty, stale, revoked and reconnect states. Keep the token-only data view and fail closed; no changes to grants, authentication, payloads, polling contracts, or kiosk.

This handoff was used for the three UI patches. Public profile and waiting-room presentation are integrated after local verification. The calendar selector is integrated only in the existing customer-consented staff proposal dialog. The standalone review prototype is retained on review/phase1-calendar-preview. Any further patch requires its own scoped paths, tests and documented integration needs. No deployment or provider activation.

## ZUKO ownership

- Authoritative integration and Git checkpoints; timezone correctness; web kiosk and QR behavior; security-sensitive gate implementation (staff MFA/recovery, tenant authorization and secure media); migrations and shared API/query models; scheduling and queue correctness; consolidated browser/PostgreSQL/native acceptance.
- Keep the public catalog and staff board unchanged for non-critical performance work. The metadata candidate stays unmerged. Evidence is preserved in the benchmark documentation. No speculative query, admission or pool tuning.
- Independent kiosk work: English, Telugu and Hindi are integrated at c022d84; physical-device acceptance remains open. No native Codex task is started by this handoff.

## Remaining Phase 1 acceptance

- Enforce privileged MFA with safe recovery and review identity/business verification; complete scoped permission checks.
- Secure media production scanning/storage and authorization, gallery/deletion, deployment checks; local sanitization, private review and test-only cover publication do not imply production readiness.
- Finish scheduling/calendar depth, queue fairness/rejoin/recovery, waitlist allocation and remaining reception/business-workspace acceptance; preserve consent and manual operation.
- Finish the public discovery and profiles workflow (verification, approved pricing, routing and moderation) and premium accessible UX, with no invented data.
- Close timezone correctness, cross-surface integration, physical phone/device verification when resumed (printer is out of scope), and consolidated security and regression tests.
- Keep performance acceptance open: ordinary reads p95 below 500 ms and bookings p95 below 1000 ms under agreed representative load, no duplicate bookings and the documented error-rate target. Do not sign off merely because localized tests pass.

Current assignments: [five independently owned ChatGPT modules](phase-1-parallel-handoff.md). The precise ownership table there supersedes the historical handoff above; ZUKO owns integration and does not edit those paths during parallel implementation.

All five December 8 ChatGPT patch candidates were returned and the scoped integration is complete. The historical assignments stay in phase-1-parallel-handoff.md for review; ZUKO resumes maintenance after integration until any new handoff explicitly claims a path.

Next independent assignments (pending delivery): [contextual booking links and recovery-to-proposal](phase-1-followup-ownership.md). ZUKO retains all other paths.
