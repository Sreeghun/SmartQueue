# WINTERFELL Platform Admin dashboard

The Platform Admin dashboard belongs to the platform operator, not to an ordinary customer, business owner or receptionist. Existing business/professional reviewer and rating-moderation workspaces are local test tools. Keep them scoped and separate until real platform identity and permissions are implemented.

| Dashboard area | Owner requirement and recommended control |
| --- | --- |
| Overview | Real counts for registered, pending, verified, active paid, in grace and suspended businesses. Return an as-of timestamp, distinguish zero from unavailable, expose no customer-level data, and compute each figure from its authoritative source. Billing categories and verification categories are separate and may overlap. |
| Businesses | Search by business name or ID, view branch and onboarding status, and show who owns the business. Disclosure is permission-based; do not show customer bookings, sensitive evidence or full payment details in lists. |
| Verification | Review submitted evidence in a private viewer, request changes, approve or reject with a reason, enforce independent review, and record the decision and timestamp. No self-approval. Expiring preview, read-only by default, safe scan and storage requirements still apply. |
| Access | Approve a verified business for onboarding, invite authorized business users, suspend or restore platform eligibility, and show why a business is blocked. Normal workspace access also requires an active tenant, appropriate membership and paid/grace entitlement. Approval alone must not pretend a business has paid. Keep the owner renewal path open. Access changes require a recent MFA step-up, explicit confirmation, reason, version check and immutable audit event. |
| Billing and owner notices | View plan, verified invoice status, renewal and grace deadlines, and planned/sent/failed reminders. QR, UPI and bank details supplied by a business for customer payments are not subscription proof. Do not expose full bank details or let an operator mark a charge paid manually. |
| Audit and roles | Track who did what to which business, when, why and whether it succeeded. Capabilities for overview, review, access management, billing lookup and audit are distinct and narrowly granted. Platform review and business staff roles never confer platform admin privileges by themselves. |
| Support and operations | Track review follow-up, business provisioning, notification failure and incidents; start with read-only status and audited actions. No customer impersonation or unrestricted data access as a convenience feature. |

## Order of implementation and verification

1. Server-owned platform roles and capabilities, restricted grants, strong authentication and recent MFA on mutations. Keep app roles, reviewer scopes, platform capabilities, and billing entitlement separate. Use synthetic users and businesses until production deployment is explicitly authorized.
2. Read-only platform overview and paginated business list. Test exact counts, empty and outage behavior, mixed statuses, no unauthorized access, and mobile/desktop readability. No fixture counts in a real staff view.
3. Integrate the existing review flow with real private evidence policy, audited access lifecycle, and verified subscription data. Protect existing bookings; lock neither renewal nor previously confirmed customer receipts. Decide how already-confirmed visits are serviced when a business is suspended before rollout.
4. Add billing/notification monitoring and operational support. Test replay, simultaneous decisions, failure at provider boundaries, permissions, and all narrow-width action controls before enabling any production actions.

## Premium dashboard appearance

Use a midnight-violet background, ivory type and restrained gold highlights; use stable, uncluttered cards and direct labels. Lead with business registration, verification and access KPIs, then three charts: registrations by week (line or area), paid/grace/expired split (donut with counts and percentages), and verification state (horizontal bars). Keep chart periods and denominators clear. Every chart needs an accessible numerical equivalent and must remain readable without color or hover. Distinguish data not available from a real zero; do not invent counts. Keep essential verification and access tasks separate from decorative effects, and preserve responsive sizing and reduced motion.

### Analysis, not decoration

- **Registrations:** distinct businesses whose first registration occurred within the selected range. Use business reporting timezone and show the selected range and as-of timestamp.
- **Conversion funnel:** registered → submitted verification → approved → first verified paid activation. Use the same registration cohort and deduplicate by business at every stage. Label recent cohorts as incomplete where later events may still arrive; do not mix historical totals and period counts.
- **Verification turnaround:** median elapsed time from submitted to decided for completed reviews in the period. Show the sample size; pending reviews are a separate backlog and should show aging, not appear as zero-duration decisions.
- **Renewals:** upcoming renewals and grace cutoff from verified paid-through records. Distinguish businesses due, successfully renewed, and expired using explicit denominators. Keep renewal monitoring separate from payment collection.
- **Revenue:** display verified collected amounts and refunds separately from estimated monthly recurring plan value. Never use plan price times all registrations as actual revenue.
- **Drill-down:** use a clear date range control and explicit links from KPI/legend items into authorized filtered business or verification lists. All views reuse the same metric definitions. Tables provide the same numerical information as visual charts, including exact values and empty/unavailable distinctions. Do not load details into the overview just to support drill-down.

## Cloud verification checkpoint

The presentational chart module accepts supplied overview data and shows KPIs, a registration trend with keyboard-accessible daily values, and separate verification and subscription breakdowns. Missing subscription data is unavailable, not zero. Three production-build Chromium fixtures passed at 320/390 px with larger text and at desktop width. Fixture data and the temporary page were not committed. The platform policy and same-cohort funnel calculation are tested separately. No protected overview route, platform grants, analytics reporting database or actual payment/subscription reporting is enabled.

### Verification workload calculation

The pure workload metric counts decisions by their completion instant in a
half-open UTC window. A pending attempt is one submitted before the report end
without a decision before that end. It reports the pending count and age of the
oldest pending attempt separately from the sample size and median time to
decision. Exact duplicate attempt records count once; conflicting records are
rejected. A measured zero-second decision is not treated as unavailable.
Ten focused tests passed for the pure reference calculation. The SQL and
dashboard integration below now supplies the same measures for local test data.

### Read-only, database-backed local overview

`/platform-admin` now loads the actual aggregate read at
`GET /api/v1/platform/admin/overview` through the authenticated same-origin
transport. It has no public navigation link or mutation controls. The API requires
both explicit opt-in and an exact configured account UUID on loopback PostgreSQL
named `smartqueue_test` in test/development; it is disabled in production.
The configured account is separate from business membership and reviewer rights.
A single database snapshot supplies the all-time registered count, mutually
exclusive verification buckets and a 90-day UTC registration trend. No
business identifiers or customer records are included. Verification decisions
are test-only, and subscriptions explicitly remain unavailable.

Thirty focused backend checks passed against local PostgreSQL; six Chromium
checks passed after the optimized build, including one that relayed to a fresh
disposable API and PostgreSQL and verified that two registered businesses yielded
one pending and one not submitted. It also verified that a signed-in business
owner received no figures. The first end-to-end run reused a browser sign-in
context that revoked the old test session when signing in a second account.
Separate sign-in contexts corrected the fixture; no session or policy changes
were needed. The other five Chromium scenarios cover 320/390 at enlarged text
and desktop, anonymous/expired identity, denied/unsupported/malformed states,
verified zero and session replacement. No migrations or real grants occurred.

The end-to-end test is opt-in (`SMARTQUEUE_ACTUAL_PLATFORM_ADMIN=1`) and must
run against a fresh, isolated PostgreSQL database. The harness seeds a synthetic
`platform-overview-qa@example.com` account using the local server's identity
digest and configures that UUID as the only grant; the test creates its two
synthetic tenant fixtures via the ordinary authenticated API. Production
provider billing, provisioning actual admin grants, privileged access actions,
real review evidence, and live verification-workload reporting are still open.

### Protected verification directory

The dashboard offers a separately-authorized, read-only directory. A status
filter loads a page of names, categories, UTC registration times and local
test review states. The aggregate permission does not authorize the list and
the list permission does not authorize the charts. No phone numbers, emails,
evidence, payment data or IDs are projected. Both routes still default to
disabled and are blocked in production. No review, access or billing writes
are exposed in this directory.

The list uses a bounded page with deterministic newest-first ordering. Its
encrypted cursor is bound to the requesting account and selected status and
expires after 15 minutes. The UI handles stale/expired pages with a first-page
recovery, checks open results when returning to the foreground, clears names
while hidden or changing sessions, and fetches nothing until a filter opens
the directory. Verified in disposable PostgreSQL and the Chromium matrix at
320/390 px with enlarged text and at desktop width. No live businesses
or customer records were used.

Final integration: 32 targeted PostgreSQL/policy/metrics checks and 12
production-build Chromium checks passed. The local API relay confirmed that a
configured admin can filter a pending registration and advance across a real
server-generated cursor for 21 not-submitted registrations without exposing
other statuses. A signed-in tenant owner was denied both chart and directory
data. The cursor regression covers a padded token and first-page recovery
after expiry; no authorization bypass or real record was used.

### Database-backed verification workload

The protected local overview now includes review throughput and median
time-to-decision for the trailing 90 days, plus pending volume and oldest
pending age at the report cutoff. PostgreSQL calculates these using the same
read snapshot as the registration counts. Durations are whole seconds,
an absent sample is not zero, and impossible chronology suppresses the
workload rather than inventing figures. The UI labels the exact UTC period
and explains the pending-versus-completed difference. This has the same
local-only authorization as the overview and does not grant any actions.

Verification: 33 disposable PostgreSQL/policy/metrics tests, 9 isolated
production Chromium fixtures, and 5 integrated Chromium cases including the
real isolated API/PG relay. The real test displays one pending request and
no median because there are no completed reviews yet. The fixtures cover
measured zero, the 320/390 enlarged layout and unavailable data.

### Registration trend periods

The protected registration chart offers 7, 30, and 90 UTC calendar days,
ending on the latest reported date. Only the trend, its subtotal, and its
daily table are filtered; verification and subscription summaries remain
independent. Buttons make no additional API calls and retain the chosen
period during an explicit overview refresh in the same session. The
reported-day label does not imply a missing date had zero registrations.

Verified with production Chromium fixtures at 320/390 px with 150% text
and at 1280 px, including keyboard focus and narrow touch targets. The
disposable PostgreSQL/browser relay also displayed the seven-day filter
from an authorized database result and denied the tenant owner.

The verification directory row can be expanded by keyboard or pointer.
Collapsed rows show name and status; details show only the category and
UTC registration date already present in the authorized result. Opening
or closing a row makes no additional request. Session/visibility recovery
still clears the rows. No contact details, verification evidence, IDs, or
actions were added. Verified at 320/390 px with 150% text and at 1280 px.

### Subscription status from a separate test ledger

An explicitly authorized local session can use Show subscription status
to load active, in-grace, expired and no-paid-period counts as of a UTC
instant. This does not grant or change workspace access. The endpoint
has its own test account allowlist; verification overview or directory
access does not imply billing access. The aggregate contains no tenant
IDs, amounts, invoice details or customer information. The read-only
connection uses the separate loopback platform ledger, not the tenant
database. Counts are unavailable on connection failure, not zero.
Exact paid-through and 72-hour grace cutoff tests use elapsed instants
even when the database's timezone observes daylight saving.

The opt-in browser journey activates only on a disposable test setup:
`SMARTQUEUE_ACTUAL_PLATFORM_SUBSCRIPTION_STATUS=1`, with
`SMARTQUEUE_ENABLE_PLATFORM_SUBSCRIPTION_STATUS_TEST=true`, a configured
billing-only account and `SMARTQUEUE_PLATFORM_SUBSCRIPTION_STATUS_TEST_LEDGER_URL`
pointing at the separately seeded platform ledger. Use a fresh database
per real browser spec when both specs use the fixed overview actor;
running both logins in one database previously triggered the expected
OTP throttle. Limits were not changed. The integrated test served the
real API/PG through a test browser relay and used a separate read-only
ledger role. No production reverse proxy, customer data, charges or
revenue calculation were involved.

### Page-local verification directory find

The directory can narrow its currently authorized, loaded page by business
name or category. The status filter and pagination still run on the
server. Find terms stay in the browser and do not broaden access. The
summary states its page scope, including when no row matches on that page.
