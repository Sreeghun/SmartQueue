# Foundation checkpoint ? 6 December 2026

The project owner approved the [OpenAPI baseline](openapi.draft.json) and the engineering defaults recorded in [DECISIONS.md](../DECISIONS.md). The primary integration checkpoint is `D:\SmartQueue-AI` on `master`. All seven isolated worktrees are retained. The [task board](../TASKS.md) records owners, codes, source commits and acceptance status. Shared schema changes require review.

## Implemented foundation

- Next.js staff shell and Expo customer shell share design tokens and use OpenAPI-derived token types with labeled synthetic data.
- FastAPI implements OTP registration, login and verification, membership-scoped tenant listing, atomic tenant and owner creation, and health and readiness endpoints. Omitted tenant timezone defaults to Asia/Kolkata, and explicit IANA zones are accepted. Tenant pagination uses a signed, principal-bound cursor.
- OTP delivery and the WhatsApp and voice adapters are local, deterministic mocks. Explicit development or test runtime is required. An unset environment defaults to production, and an unknown value is rejected.
- The repo configures PostgreSQL and Redis services, CI and release checks, and a dependency lock for every toolchain. Native loopback PostgreSQL verified real migration and auth behavior. Compose CLI validation verified the configuration.

Later tenant-scoped API endpoints still require server-verified tenant membership or verified customer identity, scoped idempotency, and redacted responses. Queue booking will use PostgreSQL transactions, eligible FIFO order, audited overrides, sequence constraints, and a transactional outbox. Appointment allocation and rejoin policy are open.

## Host and acceptance

Initial host inspection found Git 2.54, Node 24.19.0, npm 11.17.0 and Python 3.13.9. Docker runtime, WSL and Android device tooling were unavailable. A temporary PostgreSQL 18.6 instance served the local integration checks and was stopped. Hosted CI, Compose service startup, Redis runtime, and native device smoke remain unverified. Keep these gates visible when reporting progress. See [AUDIT_LOG.md](../AUDIT_LOG.md) for exact evidence.
