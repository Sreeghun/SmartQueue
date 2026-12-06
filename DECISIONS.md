# Decision log
Confirmed: multi-tenant SaaS, mobile + WhatsApp + voice + walk-in/kiosk, dark/light black-purple UI, parallel workstreams, central queue engine, stack in ARCHITECTURE.md.
Proposed defaults requiring review: FIFO with audited overrides, Asia/Kolkata default timezone, UUID IDs, transactional outbox, optimistic versioning, local Docker Compose. Open: authentication/OTP provider, voice and AI provider, payments/push/hosting, appointment capacity policy, exact subscription tiers, retention/consent, pilot partner, performance targets, dependency versions. No paid services authorized. Record decisions with date, rationale and affected contracts.

## 2026-12-06 Foundation review

- Contract proposals: tenant selector plus server-side authorization, cursor pagination, request IDs, action-bound AI confirmations and actor-scoped idempotency. Affects all API consumers. Review exact permission matrix, OTP/session/CSRF and refresh/revocation, customer-account linking and kiosk provisioning, public discovery and guest booking, webhook signatures, and WebSocket cursor transport and payloads before their implementation.
- Initial HTTP list omits pause/resume and audited priority changes. Initial WebSocket list omits serving, cancellation, rejoin and resume. Resolve endpoint and event names, event ordering and reconnect gaps before M2/M3. Resource versions and replay cursors serve different purposes.
- Ordering, overrides, rejoin, call-next retry semantics and appointment capacity/cutoffs affect transactions and require explicit policy review before M2. Proposed FIFO among eligible tokens and Asia/Kolkata default remain review items.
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
