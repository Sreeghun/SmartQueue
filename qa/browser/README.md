# Web browser smoke tests

Build the web app with `npm ci` and `npm run build` in `apps/web`. Then run
`npm ci` and `npm test` in `qa/browser`. The suite starts the production build
on `127.0.0.1:3198` and shuts down its test server when it finishes.

CI runs `npm run install:chromium` in the browser package to install Playwright
Chromium and the Linux runner dependencies. For an existing Chrome or Edge
installation, set `SMARTQUEUE_BROWSER_CHANNEL` to `chrome` or `msedge` before
running the tests. Set `SMARTQUEUE_WEB_DIRECTORY` to an absolute path if the
production web build is in a separate worktree.

The suite exercises the synthetic queue shell, including keyboard focus,
search, unauthorized mock feedback, reduced motion and theme switching on a
narrow viewport.

## Group booking

The web mock scenario runs with the regular browser suite, or with
`npm test -- group-booking.spec.js --workers=1` from `qa/browser`.
For the mobile layout, first export Expo web from `apps/mobile` with
`npx expo export --platform web --output-dir ../../.m1-local/phase1-group-mobile-export`.
Then run `npm test -- --config=playwright.mobile.config.js --workers=1` from
`qa/browser`. These scenarios label synthetic API responses as mocks.

The real HTTP scenarios require an isolated loopback PostgreSQL database named
`smartqueue_test` with `python -m alembic upgrade head` applied from `backend`.
Run the test API in `SMARTQUEUE_ENV=test` with a temporary test-only signing
secret, `SMARTQUEUE_ENABLE_MOCK_OTP=true`, and
`SMARTQUEUE_MOCK_OTP_CODE=640625`. The web run uses API port `8198` and
web test origin `https://winterfell.test`. Set `SMARTQUEUE_GROUP_API_PORT` for
a different web test API port. The Expo web run uses API port
`8199`. Set `SMARTQUEUE_ACTUAL_GROUP_BOOKING=1`, then select
`actual-group-booking.spec.js` with the corresponding Playwright config.
Use fresh fixture databases or run the clients in sequence. The browser harness
forwards the test requests to that API and seeds synthetic accounts and slots.

Run the owner-only synthetic gallery fixture checks using the local development frontend (port 3198):
`SMARTQUEUE_TEST_GALLERY_UI=1 npx playwright test test-gallery-publication.spec.js`.
The separate PostgreSQL gallery suite checks the real authorization, approval and byte-serving behavior.

The customer gallery is opt-in on the loopback development frontend. Run its
Chromium fixture checks with `SMARTQUEUE_TEST_GALLERY_UI=1 npx playwright test public-test-gallery.spec.js`.
For a real local stack, start the existing disposable FastAPI test server with
`SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY=true` and serve the web app in development
with `NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY=true`,
`NEXT_PUBLIC_SMARTQUEUE_API_URL=` (empty to use same-origin), and
`SMARTQUEUE_TEST_GALLERY_API_ORIGIN=http://127.0.0.1:8188` (match the API's loopback
port). The opt-in development proxy forwards only public profile, catalog and gallery
routes; it is not a production or owner-management proxy.

Owner test purge UI fixtures: `SMARTQUEUE_TEST_PURGE_UI=1 npx playwright test test-media-purge.spec.js`.
The UI requires an explicit development opt-in, a loopback site and API, and
a successful owner-only status request from the POSIX disposable backend.

## Narrow staff ticket review against the test API

With the loopback test API on port 8188 and the disposable fixture database,
run `SMARTQUEUE_ACTUAL_SHIFT=1 SMARTQUEUE_CANCEL_WAITING=1 SMARTQUEUE_QUEUE_REVIEW_LAYOUT=1 npx playwright test actual-shift.spec.js`.
The extra flag runs the existing waiting-ticket cancellation at 320 CSS px and
150% root text size. It checks distinct, hit-testable Keep and Cancel actions,
Escape and focus restoration, then explicitly cancels the synthetic ticket.
