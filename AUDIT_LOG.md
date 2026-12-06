# SmartQueue AI audit log

Record significant project commands, dependency installations, decisions and verification outcomes. Keep secrets, sensitive data and raw authentication output out of this file.

## 2026-12-06 — Foundation and operating controls

| Area | Work and commands | Outcome |
|---|---|---|
| Git and contract | Committed the existing specs, created seven isolated worktrees with git worktree add, and recorded approval of the OpenAPI baseline at 836e7a0. Integrated reviewed track commits using git cherry-pick. | Local integration branch codex/smartqueue-integration. Original spec commit 4074e97 remains in history. |
| Rules and decisions | Updated AGENTS.md, DECISIONS.md and TASKS.md to record autonomous engineering, security boundaries, and contract review. | Paid provisioning, external publication and production deployment require explicit approval. |
| Contract and generated types | Ran python -B docs/check_contract.py and python -B -m unittest discover -s qa -v. Installed pinned npm packages, then ran npm run generate, npm run check and npm run typecheck in packages/shared-types. | 22 operations checked, five contract tests passed, and generated types match the baseline. Both clients use the generated Token type for fixtures. |
| Backend and adapters | Installed pinned backend/requirements.lock in an isolated Python environment using python -m pip install -r backend/requirements.lock. Ran python -m pip check, python -m ruff check ., python -m mypy app, then python -m alembic upgrade head, python -m alembic downgrade base, python -m alembic upgrade head and python -m alembic check in backend. Ran python -W error -m pytest -q against the disposable PostgreSQL database. | Live PostgreSQL 18.6 migration cycle passed, no schema drift, 11 tests passed. The database was stopped. OTP and communications use explicitly labeled mocks. |
| Dependency advisories | Ran pip-audit --no-deps --disable-pip -r requirements.lock from backend. Replaced affected Starlette and pytest pins and updated the test client. Ran npm audit --audit-level=high in apps/web and packages/shared-types. | Backend re-audit reported no known vulnerabilities. npm reported zero vulnerabilities for web and shared types. Mobile lockfile review continued separately. |
| Staff web | Ran npm ci, npm run lint, npm run typecheck, npm test and npm run build in apps/web. Ran npm ci and npm test in qa/browser with a temporary browser test profile. | Four unit tests, production build and three Chromium smoke tests passed. A stale local design-token install initially failed to resolve named exports. Reinstalling after the export fix resolved it. |
| Infrastructure | Validated infrastructure/compose.yaml with the checksum-verified standalone Compose CLI using docker-compose.exe -f infrastructure/compose.yaml config --quiet. Added GitHub Actions workflow for contract, migrations and client tests. | Compose configuration passed. Native PostgreSQL testing used a checksum-verified PyPI binary distribution in project scratch space. Compose containers, Redis runtime and hosted CI remain unverified. |

No paid or live integrations were activated. All test data was synthetic.
