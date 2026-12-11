# Phase 1 physical-device acceptance

The recorded Android Chrome reception check on laptop revision `8850e2c`
verified that a synthetic appointment was Confirmed in QR review and
became Checked in only after the staff action. This is not native-app,
kiosk-camera or Start-to-serving evidence. The more recent cloud
Chromium/Expo runs use fixtures or disposable APIs and do not replace
those device checks.

## Prepare once, then run the checks together

1. Confirm the approved laptop checkout contains the candidate revision
   without overwriting local work. Record the exact SHA and build type.
   Use a disposable local stack with two synthetic businesses, one
   customer, and an authorized staff role. No real patient details,
   published site, subscriptions, external notifications, or production DB.
2. On the connected test phone, record Android/iOS version, browser or
   native app build, normal text, and one larger OS text setting. Keep
   camera permission under the tester's control. Prefer the already
   approved local USB connection for a native or secure-context test.
   Do not expose the test server publicly.
3. Record outcome and exact visible behavior below. Use a synthetic
   screenshot only when it contains no live QR, session, ID or contact
   details. Distinguish physical from fallback, emulation or skipped.

| Check | Pass conditions |
| --- | --- |
| Mobile native booking → My Token | An actual synthetic confirmed visit matches selected business, service and local time; one receipt and no extra booking on returning to the app. The booking and account controls remain reachable with enlarged text. Android and iOS each require their own evidence. |
| Native foreground/privacy | Open the synthetic check-in QR or private device sessions, background the app, and return. Private content does not return automatically; only an explicit authorized refresh can show it. Record any prompt, clipped control, or unexpected state. |
| Appointment QR → reception | Use the real phone camera; the customer presents a synthetic QR and staff scan it. Check that a wrong or expired QR does not change the appointment. At review, the API still reports Confirmed. Use **Check in only** in one case and **Start appointment** at an eligible time in a separate case; read the actual resulting state. A test that only sees Checked in does not establish that service started. |
| Kiosk/walk-in → ticket status | Use synthetic kiosk authorization, issue exactly one anonymous token with a deliberate action, and scan its status QR on the physical phone. Refresh observes the matching public token and no names or reservations. Revoking/expiring the viewer grant or token reference must not show a stale state after recheck. |
| Waiting room and narrow staff workspace | On actual phone width, navigation, Refresh, back/close and action buttons stay visible and separate. No sideways scroll or overlap at enlarged text, with the system gesture area and keyboard open where applicable. Waiting room only shows anonymous tokens and counters. |
| Native gallery/deferred delivery | Run the dedicated synthetic gallery checklist for each supported device only when its local test guard is available. For notifications distinguish UI representation from native receipt, tap routing and permission denial; skip if a verified test delivery path is unavailable. |

No permission or feature flag should be left enabled after the
rehearsal if it was only needed for testing. Preserve original
synthetic receipts for comparison within the test run; never attach
credentials, private logs or live tokens to the acceptance record.
