# Foundation task board

| ID | Owner | Status | Scope and acceptance |
|---|---|---|---|
| F1 | Integration | review | Completed spec/host inspection, branch setup, parallel requirements review, OpenAPI proposal and ownership plan. Shared contract agreement pending. |
| W1 | Web | pending | Shared design tokens and accessible responsive web shell with reviewed synthetic fixtures. Build and accessibility checks. |
| B1 | Backend | pending | Auth and tenant API, PostgreSQL migration and tenant isolation tests. Local database prerequisite unresolved. |
| M1 | Mobile | pending | Expo navigation and reviewed synthetic fixtures. Typecheck, export/build and device smoke. Android tooling missing. |
| A1 | AI | pending | Deterministic fake communication adapters and failure tests. |
| T1 | QA | in progress | Requirements reviewed and draft contract checks started. Add fixture, role and integration coverage after agreement. |
| I1 | Infrastructure | pending | Local PostgreSQL/Redis, reproducible dependency setup and CI. Host runtime and Git remote unresolved. |

The integration owner controls contracts, root configuration and merges. Backend owns generated OpenAPI after agreement. QA coordinates shared fixtures. See docs/foundation.md for branch ownership, verification plan and host inspection. Done requires evidence.
