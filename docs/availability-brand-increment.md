# Availability and animated brand increment (review)

Baseline: scheduling-source ZIP plus the frontend build-fix patch that passed on Windows. This is a development increment, not the completed premium product. Keep internal folder, DB, environment, API and package identifiers unchanged. WINTERFELL branding is provisional.

## Implemented changes

- Customer web/mobile discovery groups real available intervals by tenant; a business detail sheet filters service, professional (or any), local date and concrete available interval. Professional/service IDs now accompany slot responses. Up to 100 intervals are loaded per request, including a tenant-specific refresh every 15 seconds. No fabricated availability. This is not yet an unlimited calendar or directory of businesses without upcoming slots.
- Users explicitly choose an available time; booking retains the existing atomic booking and idempotency protections. An invalid finish-by deadline blocks confirmation; quick choices and flexible deadline are available. On mobile custom deadline still accepts ISO input with timezone offset.
- New owner/manager-only `POST /api/v1/schedule/slots/generate` materializes a bounded set of intervals for one service/professional in the tenant timezone from date range (31 days maximum), working weekdays, local opening/closing times, optional one break, buffer and every-Nth walk-in reserve. Generates a maximum of 500 intervals, skips past intervals, rejects overlaps atomically and recognizes exact existing intervals. No existing slot is edited or deleted. This is batch generation, not persistent recurring rules, holiday exception management, or a resource optimizer. Overnight hours and ambiguous DST boundaries are rejected. Reserve frequency is a provisional configurable choice, not a fixed business policy.
- Public catalog supports tenant_id, from_time, until_time (aware timestamps, end exclusive), and limit (max 100), retaining authorization/public visibility behavior. Existing database schema unchanged; no new migration.
- Provisional animated brand intro on web (once per browser tab session, up to ~1.75 seconds, dismissed on pointer/keyboard interaction), and mobile React Native root (about 1.45 seconds with reduced-motion support). Underlying app loads independently; no fake loading progress. Existing staff queue preview remains at `/`; actual customer page `/book`, operations `/operations`. Native OS launch screen and actual shared-element transition into navigation are future work. No final logo or trademark decision.
- Operations studio adds a real batch schedule form and loaded-view metrics. Existing forms and workflows retained.

## Verification and limits

Local container: 23 selected Python tests passed; 3 PostgreSQL integration tests skipped. Full pytest collection blocked by absent `httpx2`. 11 Node tests passed with local design-tokens package linked from source; shared client strict TypeScript passed; modified TSX parser syntax checks passed. Local Node 22 differs from locked Node 24. Next/Expo dependencies and installed framework guides are unavailable here; no full build, ESLint/Ruff/Mypy, PostgreSQL integration, rendering or device test claimed. Do not use the new feature in production without verifying the locked environment. No paid providers added.

## Windows acceptance

1. Keep the existing development branch and untracked files. Stop only running application terminals (Ctrl+C); leave Docker services running. Run `git apply --check` then apply the increment patch if check succeeds. No ZIP overwrite or `git add .`.
2. Run `scripts/verify-scheduling.ps1 -RunClientBuilds` against existing isolated test database. This also exercises the new PostgreSQL batch generation test (including cross-tenant protection, replay, reserved walk-ins and transactional rollback).
3. If checks pass, restart via existing `scripts/start-dev.ps1`. No schema change is required. Open `/operations`, choose demo business, select an existing service/professional and generate future dates with no conflicting demo intervals. Repeat identical generation and verify created=0, then choose different overlapping hours and verify rejection without partial writes. Open `/book` and mobile preview, check distinct business cards, service/professional/date/time selection, booking visibility and invalid deadline prevention. For brand intro, open a new browser tab/session; verify reduced motion and that interactive input skips it. Mobile native startup still requires device test.
4. Check existing booking lifecycle (start action requires booked start reached) and save an explicit Git checkpoint after acceptance.

## Remaining scope

Real queue engine, persistent recurring availability templates/holiday and closure rules, full directory/pagination and search, visual identity/approved photography and profile images, responsive premium dashboard/calendar drag-drop, gesture/haptics, native splash, push/WebSocket/Redis updates, recovery recommendations, family bookings, waitlists, multilingual support, AI/WhatsApp/voice, analytics, production security and deployment are not finished. Do not present them as implemented.
