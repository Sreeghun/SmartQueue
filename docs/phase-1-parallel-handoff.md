# WINTERFELL Phase 1: independent implementation handoff

Start at the exact SHA in SOURCE-GIT-STATUS.txt. Submit one patch per numbered module, with exact files, dependency notes, tests run and known gaps. Work independently in a separate checkout; do not amend the baseline. Only the listed paths are writable for each assignment. Shared contracts, migrations, security controls, dependencies and deploy configuration remain with ZUKO. If an assignment needs wider scope, return the smallest proposed contract change for review instead of editing outside ownership. Use synthetic data. Do not use payment, map, messaging or paid providers. Do not rerun the rejected metadata performance candidate.

## 1. Waitlist: next eligible applicant and expired offer follow-up (backend + web)

- Owner: ChatGPT. Writable: `backend/app/appointment_offers.py`, new `backend/app/appointment_offer_preview.py`, new `backend/tests/test_appointment_offer_preview.py`, `apps/web/app/operations/appointment-offers-staff.tsx`, new `qa/browser/tests/staff-offer-preview.spec.js`.
- Depends on current waitlist, offers, slot admission and authorization. Keep existing tests and all mutation contracts intact. Add a bounded staff-only read projection via the existing offers installer; do not alter main.py, shared models, or migrations. Document the exact additive route and response with the patch.
- Finish: for one selected open slot, show whether the established allocator can find a next eligible applicant and whether earlier offers are expired or otherwise unusable. Return counts/status only, not customer identifiers, names, contacts or rank lists. Use the existing eligibility predicate and tie-break order; do not reimplement a divergent algorithm. Staff still explicitly issue the existing offer and the recipient still explicitly accepts. No scheduler, notification, auto-book or silent hold.
- Accept: PostgreSQL tests cover allowed/denied roles, cross-tenant slot isolation, live versus expired offers, FIFO eligibility/ties and concurrent stale selections. The preview is read-only; existing issuance revalidates and never books or displaces reservations. Browser fixture shows unavailable/stale/empty and explicit issuance. Keep existing offer, FIFO and offer-booking regressions green.

## 2. Staff recovery for delays, closures and outages (backend + web)

- Owner: ChatGPT. Writable: `backend/app/appointment_recovery.py`, `backend/tests/test_appointment_recovery.py`, `apps/web/app/operations/recovery-options.tsx`, `qa/browser/tests/staff-recovery-options.spec.js`.
- Depends on the existing read-only recovery route, closure/calendar availability, professional/equipment assignment, and the existing customer-consented staff proposal route. No changes to slot writes, reservation contracts or shared forecast/models. Do not touch calendar or proposal module files.
- Finish: surface defensible reason-specific alternatives with deadline risk and explicit no-action states for delay, closure, absence and equipment failure. Improve factual explanations and deterministic ordering where gaps remain. If linking an option into the staff proposal flow requires a caller contract change, submit an adapter/interface proposal; do not call the write route from this component or claim a move.
- Accept: synthetic tests prove same-tenant/same-service, active staff/branch/equipment, no offer hold or overlapping active booking, original booking unchanged, no inappropriate failed-resource reuse, and distinct permission/no-result/stale states. No automatic transitions, private customer detail, clinical triage, or mutation from this patch.

## 3. Business Workspace calendar grid (web)

- Owner: ChatGPT. Writable: `apps/web/app/operations/calendar.tsx`, `apps/web/app/operations/calendar.module.css`, new `apps/web/app/operations/calendar-grid-model.ts`, new `apps/web/app/operations/calendar-grid-model.test.mjs`, `qa/browser/tests/operations-calendar.spec.js`.
- Depends on existing day pagination, business timezone and appointment/walk-in slot projection. The staff proposal selector is already integrated separately; do not change `calendar-selection*`, `reschedule-proposal.tsx`, `operations/page.tsx`, or write routes.
- Finish: useful week/day views with a compact time grid and accessible narrow-screen list. Distinguish appointment, reserve, open and unavailable states without inferring full-week availability from one fetched day. Preserve date filters, pagination, and walk-in handoff.
- Accept: DST/business-day boundaries and month rollover, keyboard access, stable focus and stale/loading/empty state, 320px through desktop, both themes and reduced motion, no client authority or booking mutation. A grid-to-proposal connection requiring the parent belongs in a separate contract proposal, not this patch.

## 4. Native customer appointment experience (mobile)

- Owner: ChatGPT. Writable: `apps/mobile/App.tsx`, `apps/mobile/BrandIntro.tsx`, new `apps/mobile/AppointmentHistory.tsx`, new `apps/mobile/lib/appointment-history.ts`, new `apps/mobile/test/appointment-history.test.mjs`.
- Depends on restored native session, existing server booking history, date/risk formatting and existing actions for proposals, QR and group bookings. Do not change SecureStore/origin validation, authentication, shared client/API, Android/iOS config or install packages.
- Finish: make upcoming/past appointments and their next valid actions easy to find, with honest status/estimates, clear loading/retry/empty and auth-reset handling, accessible refresh, and reduced-motion-safe intro/interaction improvements. Reuse existing components and do not persist appointment details offline.
- Accept: unit tests for appointment grouping and status/deadline display; app lint/types, Android/iOS and web Expo exports with installed dependencies, and a synthetic Expo-web flow. Preserve group/individual, dependent, cancellation, proposal and QR behavior. Physical Android/iOS acceptance stays open unless actually run.

## 5. Business/branch public profile discovery (web)

- Owner: ChatGPT. Writable: `apps/web/app/business/**` and `qa/browser/tests/public-business-profile.spec.js`, `qa/browser/tests/profile-fallback.spec.js`. Do not modify global navigation/CSS or booking pages.
- Depends on existing public business/branch/professional projections and authorized booking deep links. A verified badge, address/route, hours, credential, price or media item may only be shown when supported by an authoritative existing field; do not add invented fallback values or collect geolocation.
- Finish: clearer branch/professional comparison, consistent timezone and available dates, existing honest ratings/fallback, and reliable booking links preserving available supported context. Make unsupported fields explicitly unavailable or omit them. Flag contract gaps rather than adding calls or placeholders posing as real data.
- Accept: tenant and professional scope preserved, real published availability only, useful empty/network-expiry and keyboard states, no private data or extra tracking, generated deep links verified in fixture Chrome on desktop and narrow viewport.

## Retained by ZUKO

Privileged MFA/recovery and identity/business verification; secure-media production boundary; deterministic queue/counter state and policy; shared schemas, migrations and API integration; timezone correctness outside the assigned files; device and consolidated acceptance. Do not edit the five ownership scopes while they are active; review and cherry-pick returned patches independently. Defer speculative optimization and keep measured targets and physical-device acceptance open. The earlier profile, waiting-room and safe proposal work is existing baseline, not work to recreate.
