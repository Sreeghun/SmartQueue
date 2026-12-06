# Foundation task board

| ID | Owner | Status | Scope and acceptance |
|---|---|---|---|
| F1 | Integration | in progress | Completed spec/host inspection, branch setup, parallel requirements review, OpenAPI proposal and ownership plan. M1 contract baseline approved. Integration and verification underway. |
| W1 | Web | in progress | Shared design tokens and accessible responsive web shell with reviewed synthetic fixtures. Build and accessibility checks. |
| B1 | Backend | in progress | Auth and tenant API, PostgreSQL migration and tenant isolation tests. Local database prerequisite unresolved. |
| M1 | Mobile | in progress | Expo navigation and reviewed synthetic fixtures. Typecheck, export/build and device smoke. Android tooling missing. |
| A1 | AI | in progress | Deterministic fake communication adapters and failure tests. |
| T1 | QA | in progress | Requirements reviewed and draft contract checks started. Add fixture, role and integration coverage during M1. |
| I1 | Infrastructure | in progress | Local PostgreSQL/Redis, reproducible dependency setup and CI. Host runtime and Git remote unresolved. |

The integration owner controls contracts, root configuration and merges. Backend owns generated OpenAPI during M1. QA coordinates shared fixtures. See docs/foundation.md for branch ownership, verification plan and host inspection. Done requires evidence.
