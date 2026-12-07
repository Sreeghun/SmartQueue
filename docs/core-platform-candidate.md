# WINTERFELL — Integrated Core Platform Candidate

**Base:** 2c4c1a7cee214189f5ca3eb6ba608309da9cc1eb. This is a substantive but incomplete increment within the agreed three-delivery roadmap, not a completed Phase 1.

## Implemented in source

| Area | Functionality |
|---|---|
| Staff access | Owner creates a seven-day invitation for a verified email or phone identity; invitee signs in and accepts in Account. Existing roles are checked on every protected API. Owner can revoke access and pending invitations. No raw identifiers or digests returned. |
| Auditing | Tenant-scoped records for invitations, acceptance, revocation, recurring rule changes and business profile edits; owner-only retrieval. |
| Scheduling | Explicit revision and resumption of saved recurring policies. Existing published slots and reservations remain intact; no implicit closure cancellation. |
| Calendar | Business-local selected-day server query, 100-record pages, maximum offset 5,000, separate loaded/unavailable state, stale response guard, indexed date retrieval. Existing reception booking flow uses selected-page slots. |
| Discovery | Business-provided description and locality, private saved businesses and one numeric rating per completed self-booking. No fabricated or anonymous rating. |
| Query efficiency | Batch slot metadata, taken-slot lookup and provider forecast inputs for bounded list pages. No new load-capacity guarantee. |
| Delivery | Consolidated source tree plus manifest-bound PowerShell installer. No dependency upgrades, paid providers, Git pushes or destructive data resets. |

## Verify and activate locally

The package's `Install-Winterfell-Core.ps1` checks the original HEAD and changed-file manifest before writing. It will refuse unexpected edits or new-file collisions. `-Activate` explicitly allows local development migration after the existing full verification script succeeds and a timestamped `pg_dump` archive is copied and inspected. Application services are stopped using the existing managed launcher before updating. Test DB is separate. The updater does not commit or push. If any gate fails, it stops and leaves changes for review; re-running with the same base and unchanged candidate files can resume verification. Backups are outside the repository. This script has not been executed on Windows in the authoring environment.

## Test evidence

- Selected Python tests: 32 passed, 15 skipped (no PostgreSQL server/driver available). This includes one new pure input validation test; new DB scenarios were written, not executed.
- Web unit tests: 19 passed with available Node 22.16 and the existing checked-in design-token package linked. Mobile unit tests: 2 passed. The repository requires Node 24; full framework dependencies are unavailable here.
- Python compile and Alembic offline SQL generation passed. TypeScript syntax parsing is not a full type check. Full PostgreSQL migration/drift, pinned lint/types/build, browser suite, native runtime, concurrency/load and visual acceptance remain local gates.

## Still required before Phase 1 is complete

Platform business/credential verification and approval; privileged MFA/account recovery; native secure sessions; complete staff/counter roles; safe retirement of previously published capacity with consent and audit; multiple services per professional, family/group bookings, equipment and branches; automatic waitlist offers, recovery and fairness; complete walk-in/counter/kiosk/QR/printed/TV workflows; secure upload quarantine and malware scanning with real photography; dedicated business profiles, mapping/location/routing, pricing/filtering and moderation; remaining premium UI and gestures; scalability/load and security validation. These are not waived. See the master registry. No external providers are activated. Real OTP delivery is not configured; production remains unavailable with development mocks.
