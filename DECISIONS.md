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
