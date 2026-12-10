# Design system and screen blueprint

## Current M1 UI

The staff shell uses shared black and purple design tokens, light and dark themes, queue filtering, mock feedback states and wait ranges. The Expo shell provides Home, Explore, My Token, Notifications and Profile with synthetic fixtures. See [web setup](apps/web/README.md), [mobile setup](apps/mobile/README.md), and [verification status](TASKS.md).

## Design requirements
Dark-first, light and dark themes; modern glassmorphism + premium minimal UI + bento grid. Black/purple, balanced effects, intelligent/reliable feel. Dark: background #08080D, surface #12101C, deep #211832, primary #8B5CF6, lavender #A78BFA, soft #C4B5FD. Light: background #F7F6FB, surface #FFFFFF, primary #7042C5, text #171321, secondary #625D70. Status: waiting #8B5CF6, serving #3B82F6, completed #22C55E, skipped #F59E0B, cancelled #EF4444. Use labels/icons as well as color. Inter or Geist. Shared design tokens, consistent spacing, responsive layouts, keyboard navigation, focus states, contrast checks. Glass only for AI panels, floating notifications, modals and voice controls; solid tables. Subtle fade/lift/scale, row transitions, waveform and slide-in; reduced motion. No invented testimonials or copied proprietary templates. Use original icons/illustrations or licensed assets.
## Web screens
Auth: login/register/reset/OTP; onboarding wizard for business, services, hours, counters, staff. Dashboard: sidebar, topbar, theme switch, bento KPI cards (total/waiting/serving/completed/skipped, wait/service time, no-show), channel breakdown, peak hours, AI insights with data provenance. Live queue: searchable/filterable table with token, masked phone, customer, service, source, position, ETA range, counter, status; actions call next, serve, complete, skip, rejoin, cancel, walk-in. Confirm destructive actions and show conflict/retry states. Appointments: day/week/month calendar, create/reschedule/cancel/no-show. Customers: directory and history. Staff/counters: assignments and availability. AI Control Centre: WhatsApp inbox, call logs, configuration, knowledge base, tool permissions, handoff, analytics. Notifications: templates and delivery reports. Analytics: filters, trends, channel/service performance. Settings: profile, hours, queue policy, security. Billing: plan, usage, invoices. /platform-admin: tenant management, verification, subscriptions, platform analytics, audit and support.
## Mobile screens
Splash, welcome, phone login/OTP, profile; bottom tabs Home, Explore, My Token, Notifications, Profile. Home: active token and quick booking. Explore: search/filter businesses, business details, service selection. Booking: choose token or appointment, review, confirm. Token generated and live queue: A042 (example), serving A038, 4 ahead (illustrative), 15–25 min range, progress, counter, status, cancel/contact. Booking detail, reschedule, history, notifications, help, settings. Never show an exact guaranteed ETA. Handle offline, stale data, reconnect and permission denial.
## Receptionist/kiosk/display
Receptionist responsive workspace: walk-in registration, search, booking lookup, queue controls. Kiosk: service selection, minimal contact details, token confirmation, reset session. Public display: logo, current/next tokens, counters, announcements, paused state; no names or phone numbers. Large readable typography. All screens need loading, empty, error, unauthorized and success states. Visual references are conceptual, not supplied production assets.

## Expanded scheduling development checkpoint

New `/book`, `/operations` and native customer flows use responsive editorial design, category scroll, floating motion, a sliding booking sheet and API polling. Original category artwork is not business photography. Full interaction/visual acceptance and advanced approved effects remain open; see [scope](docs/expanded-product-scope.md).

### Winterfell working identity and availability journey (review)

The provisional animated brand intro must not block loading or reduced-motion users. Customer discovery groups by business, then service/professional/date/time; existing time choice is never silently substituted. The final brand, real imagery and full premium design system are still pending. See `docs/availability-brand-increment.md`.


## Reservation queue and security increment (review)

Review `/queue` command workspace and customer homepage; synthetic preview moved to `/preview`. Full premium imagery, calendar and gesture acceptance remain open.

## Premium editorial interface candidate

Customer discovery, booking month calendar and split review, operations sidebar/disclosure layout and mobile category art/token styling are in review. Original illustrations and initials are not real photography; all approved premium interaction and media requirements remain open until verified. See `docs/premium-interface-increment.md`.

## Phase 01 access screens

The new account and staff access gates use the existing dark design system, clear role-denied and retry states, labelled OTP fields, and countdowns. Complete onboarding, profile editing, privileged MFA and native authentication design remain open.

## Core candidate UI

Owner staff management and audit, identity-bound invitations in Account, recurring policy edit/resume, business-local paged calendar, owner profile editor, customer profile/favorite and verified rating controls are integrated into the existing design system. New browser rendering and full premium visual acceptance are still pending.

## Protected walk-in intake

Queue Command lets reception select a current-day walk-in reserve, confirm the action and view a server-issued token with its reserved time. It never presents normal appointment capacity in this control. General walk-in lanes, counters, kiosk, printing, QR and public displays remain open.

## Service counter management

Owners and managers can open Service counters in Operations, name a station, select its service, and assign or remove an existing active member. The screen distinguishes configuration from future live token routing.

## Service queue session controls

Queue Command exposes an expandable service-session panel. Managers and owners can open, pause, resume, and explicitly confirm closure. Receptionists can view active sessions. The panel distinguishes these controls from reservation check-in and does not imply live token routing.

## General walk-in waiting list

Reception can open a service's waiting list, issue an anonymous token and cancel a waiting token after confirmation. The screen identifies this as waiting only, separate from reserving a walk-in time. Counter call/start/serve and kiosk remain pending.
## Appointment location

Configuration and Rolling schedules let managers choose an active branch and an optional resource from that branch. Calendar and Reception show the assigned branch. Customer slot choices, booking details and appointment offers show the branch display name when one is assigned.

When the selected day has more than one location choice, the customer availability screen shows an accessible location selector. All locations is the default and unassigned times remain available. Changing the location clears the previously selected appointment rather than silently substituting another.

## Appointment QR check-in

My bookings offers a five-minute QR and selectable text code for the current business day. In Business Workspace → Reception, staff scan into the code field or paste the text and review the appointment reference, service and time. Start appointment begins service when the scheduling checks allow it; Check in only handles early arrivals or a busy professional. Reservations still offers manual check-in.

## Group appointments

Web booking and mobile Explore let a signed-in customer collect two to five appointments from one business and choose the attendee for each time. The review shows each service and location, estimated group finish with buffers, and any finish-by risk. Confirmation applies to the entire selection. Private receipts are available under My bookings on web and My Token on mobile. Existing appointment controls change one appointment at a time.

The Appointment Calendar shows eligible confirmed customer bookings on the loaded date. Staff can drag a booking onto a compatible time or select the booking and choose a replacement using buttons. The chooser persists across loaded dates for keyboard/touch use. The target opens a separate proposal review (no change or hold); only explicit customer acceptance can move the appointment.

## Advisory finish-by availability filter
Inside a business’s appointment picker, customers can filter the loaded visit date by a clock time in the business timezone. Match the later end of the estimate, not the best case. Keep the service, location and professional choices available; only filter the time choices. Clearly distinguish this filter from a booking deadline, and show a no-match state without changing availability or queue priority.


### Reception QR panel
Use an explicit Scan → Review → Confirm sequence. Staff can open a live, rear-facing camera when supported, or scan into the keyboard field and paste a code. Show the service, token and scheduled time before presenting Start appointment and Check in only with separate descriptions. On success, show the resulting state, Open Reservations and Scan next. Denied camera access leaves manual entry available.

### Business Workspace starting point
Overview presents daily reception tasks in plain language. Calendar, Reception, Reservations and authorized queue access remain directly available. Group the remaining tools separately on mobile without changing their destination URLs or role checks.

### Customer booking history

My bookings puts in-progress and overdue active appointments first, then upcoming visits in chronological order. Past visits are collapsed by default. A completed visit shows the recorded finish if available; a cancelled visit does not show an estimate. Unavailable data and an empty booking history are separate states. Existing reschedule, QR, cancellation, rating and group receipt controls retain their existing eligibility rules.

In Business Workspace → Reservations, look up an exact booking reference (such as WF-0001) or its numeric form. The selected business can find older records beyond the recent list; those records are read-only from the lookup. Distinguish a missing record from a temporary failure. Clear the lookup on a business change. No customer-name, contact-detail or cross-business lookup.

Customers can save or unsave an available business directly from its public profile while signed in. Account → Saved businesses links back to the public profile and leaves appointment selection separate. Signed-out profile visitors see only public details.

For a confirmed future visit, the customer can choose **Get QR for appointment day** in My bookings on web or My Token in the app. The QR explains when it starts working in the business timezone and that getting a replacement invalidates the earlier code. Same-day customers still see **Show check-in QR** for a five-minute code. The QR is not itself a check-in or start action.

An individual visit cancellation opens a review in its card with the service, reference, business-local start time, and attendee when applicable. Focus moves to Keep appointment. No write is sent until Confirm cancellation. An uncertain or stale result requires a fresh appointment snapshot before retry. Group appointments outside the selected card are unchanged.

### Customer discovery motion and visual hierarchy

Use the shared black/violet identity with restrained champagne details, editorial serif headings, and one obvious primary action. On booking web, the copy settles in once and the decorative appointment mark lifts once (550–720 ms). Mobile Home and Explore reveal the masthead with a 6 px rise (240 ms). No looping masthead motion or delayed controls. Respect reduced motion in both themes; touch and keyboard access must not depend on hover. This pass covers customer discovery, not all booking or staff screens.

### Product-wide editorial finish

- Customer site and app: editorial headings, ink-violet surfaces, restrained champagne accents, one primary action at a time. Use plain, task-oriented copy for appointments, updates and account access. Booking and QR steps should never wait on animation.
- Business tools and reviewer views: keep current workspace or decision prominent. Keep status labels, keyboard focus, safe confirmation and account/tenant boundaries intact; color is supplementary. No animation on changing counts or on review evidence.
- Service floor: a fixed high-contrast dark presentation supports kiosk, waiting-room display and walk-in ticket status. Use room-readable tabular numbers, prominent touch targets, existing translations and token-only public information. Kiosk/status panels receive a short entrance only; live queue changes do not restart decorative motion.
- Every feature's new screens and states should follow this direction; future Phase 2/3 routes, all device sizes, and a full visual/accessibility audit are not signed off by this pass.
