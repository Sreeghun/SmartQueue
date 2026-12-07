# Winterfell premium interface increment — review candidate

Baseline: uploaded git archive `4f73d21f18f83d91942279e69ba1956f4a0d7dd6`. Changes are frontend-only. No backend, schema, credentials, third-party media requests, dependency changes, payment processing or paid service provisioning.

## Implemented

- Customer `/` and `/book`: editorial hero, floating UI, benefit strip, responsive discovery cards, five original category illustrations (care, salon, spa, diagnostics, general), business-cover booking dialog, civil month calendar with independent month browsing, date jump, professional initials, two-column selection/review, compact narrow-screen review link, ticket styling, and both themes. The existing date-scoped API, server-issued booking token, finish-by acceptance, idempotency and cancellation paths remain in use. Month cells are selectable dates, not an assertion of availability. No hidden date or time substitution.
- `/operations`: wide workspace, collapsible desktop sidebar, horizontally scrollable section navigation on smaller screens, calendar/reception/reservations prioritized ahead of configuration, compact native disclosures for manual service/professional/interval creation. Existing forms, tenant selection, recurring controls, authorization and calendar callbacks preserved. Sidebar links only target implemented sections and the existing queue page.
- Expo: shared original image assets, accessible horizontal discovery carousel with actual catalog data, selected business search on navigation, professional initials, clearer token labels, styled bottom tabs, and wide web-preview width bounds. Existing appointment state, API behavior, theme and reduced-motion intro retained.
- Media: original abstract interior illustrations, not photographs or depictions of actual providers. Fixed local asset map; never derive a URL/path from tenant text. No customer or staff personal images. No new upload endpoint.

## Evidence from archive workspace

Node 22.16.0 (not the pinned Windows Node 24 environment); temporary local symlink to existing design-token package for web tests. `node --experimental-strip-types --test` in web: 15 passed, mobile: 2 passed. `tsc --strict --noEmit --target ES2022 packages/premium-ui/index.ts` passed. TypeScript transpileModule syntax checks for six changed TS/TSX sources passed; PostCSS parse passed; `node --check qa/browser/tests/web-smoke.spec.js` passed. These do not replace project lint, framework type checks, actual build or browser testing. Installed pinned Next/Expo dependencies and the Next package documentation were not available; only existing framework APIs were used. No Next/Expo upgrade. New browser test is an intercepted synthetic fixture; not executed in this workspace. Prior backend tests and build evidence is historical, not rerun here.

## Local acceptance

1. Verify archive baseline, working tree, and `git apply --check` before applying. Review exact changed files and staged content; no database migration.
2. In `qa/browser`, use the existing installed Chrome: `$env:SMARTQUEUE_BROWSER_CHANNEL = "chrome"` before invoking project verification. Run `scripts/verify-scheduling.ps1 -RunClientBuilds -RunBrowser`. All original test gates remain. Expected web count 15, mobile 2, browser 7 (subject to actual runner results). Backend 54 historical; rerun through existing test DB only. Keep production deployment blocked if a gate fails.
3. Restart managed app via `scripts/start-dev.ps1 -Mode Restart` only after checks. Verify homepage, customer dialog, narrow and wide layouts, light mode, keyboard/date navigation, staff sidebar and reception booking, mobile preview. Do not reset DB or recreate existing rules.

## Remaining requirements

Commercial UI acceptance and native runtime remain open. Real business/professional photography, secure media quarantine/scanning/storage, dedicated shareable business detail routes, advanced gestures and full animations, full calendar range pagination and staff resource columns, rule replacement/editing, payment integrity, AI/WhatsApp/voice, broader queue/walk-in handling, Redis failure and event recovery, and comprehensive security/penetration testing are still pending. No invented pricing, reviews, ratings, professional credentials, locations or analytics. Existing security policies are mandatory for subsequent increments.
