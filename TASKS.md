# Foundation task board

| ID | Owner | Status | Implementation and acceptance |
|---|---|---|---|
| F1 | Integration | review | Approved OpenAPI baseline, generated TypeScript types, project setup and six integrated workstreams. M1 release checks remain open below. |
| W1 | Web | done | Next.js staff shell and shared design tokens. Synthetic queue with filtering, wait ranges, mock feedback and theming. Lint, typecheck, four unit tests, production build and three Chrome smoke tests passed. |
| B1 | Backend | review | PostgreSQL users, tenants, memberships, mock OTP and sessions. Upgrade/downgrade/re-upgrade, Alembic model drift check and 11 integrated tests passed. Full tenant-selected role checks and live OTP delivery remain future work. Runtime OpenAPI regression in progress. |
| M1 | Mobile | in progress | Expo customer navigation and synthetic token view. Lint, typecheck and two unit tests passed. Android, iOS and web exports passed before dependency hardening. The first decoder override exposed a Metro file-path compatibility failure. Corrected lockfile and export rerun pending. Device smoke requires device tooling. |
| A1 | AI | done | Deterministic fake WhatsApp and voice adapters with typed transport and failure injection. Five adapter tests passed in the backend suite. |
| T1 | QA | review | Contract checks cover 22 operations and five fixture and security-declaration tests. Three production browser checks passed locally. Hosted CI execution is pending. |
| I1 | Infrastructure | review | Pinned PostgreSQL and Redis Compose services plus CI jobs. Compose config validated. Native loopback PostgreSQL 18.6 verified migrations and backend tests. Compose service startup, Redis runtime and hosted CI remain unverified. |

The integration owner controls shared contracts, root configuration and merges. QA coordinates fixtures. See docs/foundation.md for branch ownership and AUDIT_LOG.md for verification evidence. Queue ordering and appointment capacity still require policy review before M2 queue allocation. No live or paid providers have been enabled.
