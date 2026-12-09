# SmartQueue AI

SmartQueue AI is a multi-tenant queue and appointment platform. The M1 foundation combines a PostgreSQL-backed tenant API, mock OTP authentication, web and Expo shells with synthetic fixtures, deterministic communication mocks, and local development infrastructure.

## Local development

Use Python 3.13 and Node.js 24. On PowerShell, use `npm.cmd` if script execution is restricted.

1. Start PostgreSQL and Redis using the [local services guide](infrastructure/README.md). It includes the database-only option for M1.
2. Run migrations and start FastAPI using the [backend guide](backend/README.md). Set `SMARTQUEUE_ENV=development` before explicitly enabling mock OTP against an isolated development database with synthetic identities. The default runtime is production and rejects mocks.
3. In [apps/web](apps/web), run `npm ci` and `npm run dev` to open the staff shell.
4. In [apps/mobile](apps/mobile), run `npm ci` and `npm run start` to start Expo.

The two app shells use labeled synthetic fixtures. The backend implements the M1 auth and tenant subset of the [approved API baseline](docs/openapi.draft.json). Queue booking and provider delivery are tracked in later milestones.

## Verification

On the existing Winterfell Windows setup, use `.\scripts\verify-scheduling.ps1 -RunClientBuilds -RunBrowser` from the project root. The script migrates only the configured `smartqueue_test` database. Set `SMARTQUEUE_BROWSER_CHANNEL=chrome` in the PowerShell session to use installed Chrome, or use the project's installed Playwright browser.

Use `.\scripts\start-dev.ps1 -Mode Start`, `-Mode Stop`, `-Mode Restart` or `-Mode Status` for managed applications. Add `-Service Backend`, `Web` or `Mobile` to narrow an action. State and logs are in `.m1-local\launcher`. The launcher stops only its own identity-verified application jobs. Close unmanaged foreground listeners in their original consoles if their ports are needed. Backend startup checks the development database revision; apply migrations separately only after test verification, backup and authorization. Docker services and volumes are preserved.

Browser access to the staff reservation WebSocket requires exact origins in the backend's comma-separated `SMARTQUEUE_WEB_ORIGINS` setting. For local development, set it to `http://127.0.0.1:3000` if using that origin. Use a trusted HTTPS origin in deployed environments. The authenticated HTTP event feed works without WebSocket configuration.

- Run `python -m pip install -r qa/requirements.lock`, `python docs/check_contract.py`, and `python -m unittest discover -s qa -v` from the repository root.
- Run `npm ci`, `npm run check`, and `npm run typecheck` from `packages/shared-types`. Regenerate with `npm run generate` after a reviewed API update.
- Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` from each app directory after its lockfile install.
- Run the [web browser checks](qa/browser/README.md) against the production web build.
- Use a disposable test database for migration and backend tests. See the [backend guide](backend/README.md) for the test database environment variable and commands.

Use `D:\SmartQueue-AI` on `master` for the primary integration checkpoint. See [TASKS.md](TASKS.md) for current work, [DECISIONS.md](DECISIONS.md) for approved choices and open items, [AUDIT_LOG.md](AUDIT_LOG.md) for executed checks, and [ROADMAP.md](ROADMAP.md) for release gates.

## Expanded scheduling development checkpoint

Review [expanded scope and verification](docs/expanded-product-scope.md). New customer view `/book`, scheduling operations `/operations`, original `/` still mock queue. Apply code only to a review branch/checkout; run test-only verification before development DB migration or restarting. Native API base must be configured; web local API is loopback in development.

### Rolling availability (review)

After local isolated verification and an explicit backed-up development migration, owners/managers can save one recurring rule per professional in `/operations` under Rolling schedule. The running backend checks due rules each minute; individual rules replenish at six-hour intervals. Existing intervals are preserved. Customers can select a business-local date on web/mobile; unavailable days show no times. No recurring rules are automatically created for existing demo data. See `docs/rolling-availability-increment.md` before use.

## Browser login and account access (Phase 01 candidate)

Use the same loopback host consistently. `/account` manages active sessions and pending business applications; a customer-only account cannot open the staff workspace. The browser uses an HttpOnly cookie while mobile retains bearer authentication. Production requires HTTPS and `SMARTQUEUE_WEB_ORIGIN` set to the canonical HTTPS origin, an approved same-origin proxy and real OTP delivery. See [Phase 01 report](docs/phase-01-authentication.md).

## Core platform candidate

See `docs/core-platform-candidate.md` for implemented workflows, verification and remaining release gates. The separately packaged guarded updater checks the exact baseline, copies only changed source files, runs the existing test workflow, and optionally backs up/migrates the local development DB and starts the services. Do not overwrite the live checkout wholesale.


## Local automatic waitlist replacement (candidate)

After acceptance on the disposable test database, explicitly set `SMARTQUEUE_ENABLE_WAITLIST_REOFFER=true` in the local backend process environment to enable the worker. It is disabled by default and always disabled in test and production. Staff owners/managers must preview eligibility and explicitly opt in on an individual offer. Remove the environment flag and restart only the managed backend to disable the worker. No provider is needed. See `docs/phase-1-waitlist-reoffer-runner.md` for limits and verification.
