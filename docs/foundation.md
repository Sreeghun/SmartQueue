# Foundation checkpoint — 6 December 2026

The integration worktree owns the [OpenAPI review draft](openapi.draft.json), root configuration, decision log, task board and branch integration. Backend, client and QA/infra agents independently reviewed the requirements before drafting. The project owner approved this draft as the M1 baseline on 2026-12-06. Changes to shared API schemas still require review. The original API specification remains the requirements baseline.

## Contract behavior

- Tenant selection uses X-Tenant-ID on tenant-scoped session requests. An inactive or missing relationship returns 403. Cross-tenant resource IDs and another customer's resources return 404. Role alone never authorizes a counter assignment or customer record.
- Booking sources must match the authenticated channel or that staff role's allowed sources. Customers cannot select a different customer ID. Tool credentials bind the tenant and verified customer on the server.
- Pagination uses an opaque cursor scoped to principal, tenant and filters. Pick a stable sort and tie-breaker for each list before finalizing cursor semantics.
- ETA bounds are both null when unavailable. When populated, lower bound cannot exceed upper bound. A stale expected_version returns 409 and clients refresh the affected snapshot before further action.
- Generate request IDs at ingress and correlate redacted logs with errors. Do not include personal information in errors, public display events, or event cursors.
- The bearer/OTP shapes are proposals. Browser credential transport, session renewal/revocation, temporary challenge limits, and delivery are review items. Keep mobile credentials in platform secure storage once session behavior is agreed.

## M1 ownership and sequence

| Branch suffix | Owns | First increment after agreement | Evidence |
|---|---|---|---|
| integration | docs/openapi.draft.json, root configuration, DECISIONS.md, TASKS.md | Resolve review items and publish the baseline, then coordinate type generation and integration | Contract validation and clean integration gate |
| web | apps/web and packages/design-tokens | Lock the Next.js toolchain and build accessible themed shell with synthetic mock states | Lint, typecheck, build, keyboard and reduced-motion checks |
| backend | backend app, migrations and exported API | Lock dependencies, migrate tenant/user/membership tables, implement principal and membership guards and tenant routes | Real PostgreSQL migration up/down/up and tenant isolation tests |
| mobile | apps/mobile | Lock compatible Expo packages, add navigation and fixture-backed states | Typecheck, export/build and device smoke when device tooling is available |
| ai | backend/app/ai_agents, backend/app/integrations and their dedicated tests | Define deterministic fake WhatsApp and voice adapters with failure simulation | Repeatability and failure tests with no outbound calls |
| qa | QA fixtures, contract checks and integration scenarios, coordinated with backend for backend/tests | Validate OpenAPI, generated types and synthetic fixtures, build authorization and expiry coverage | Repeatable checks and CI results |
| infra | infrastructure and CI workflows | Pin local PostgreSQL/Redis containers, add health checks and CI service jobs, document host alternatives | Compose config, dependency installs, checks and database readiness |

Branches are named codex/smartqueue-<suffix>. Integration merges small increments in dependency order. M2 adds actual booking on PostgreSQL, transactional sequence allocation and outbox, state transitions, and concurrent call-next. Queue ordering and appointment capacity require approval before M2 implementation. The core gate includes 100 concurrent bookings, tenant isolation and manual operation through AI and Redis outages. M1 remains open until its backend, client and infrastructure gates pass.

## Host inspection

Git 2.54, Node 24.19.0, npm 11.17.0, Corepack 0.35.0, Python 3.13.9 and Java 24 are present. Use npm.cmd in PowerShell. FastAPI 0.110.1, Starlette 0.37.2 and HTTPX 0.28.1 passed a TestClient GET of /openapi.json with 200. The host Python environment passed python -m pip check. Choose and lock dependencies for clean project-local environments before implementation.

Docker, Podman, WSL, PostgreSQL and Redis executables were not detected. SQLAlchemy, Alembic, psycopg, the Redis Python client and a dedicated OpenAPI validator were absent. No Git remote is configured. No TCP listeners were found on the inspected development ports 3000, 5432, 6379, 8000 and 8081. Windows service enumeration was unavailable under the current permissions. Android SDK variables and adb/emulator were not detected.

Use pinned Compose services when a container runtime is available, or native PostgreSQL with an isolated test DSN and Redis via an available local runtime. Add a Linux CI lane for real services when a remote is configured. Android device smoke requires device tooling or an available Android device. Windows cannot host the iOS simulator.
