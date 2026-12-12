# Phase 1 physical-device acceptance

The recorded Android Chrome reception check on laptop revision `8850e2c`
verified that a synthetic appointment was Confirmed in QR review and
became Checked in only after the staff action. This is not native-app,
kiosk-camera or Start-to-serving evidence. The more recent cloud
Chromium/Expo runs use fixtures or disposable APIs and do not replace
those device checks.

## Native export preflight (not a device pass)

The 2026-12-11 cloud preflight used source
`f7090d882737ba7709f4c65c8fc717b40d037604`, Node 24.24.0, and the
already-installed Expo SDK 54.0.38. From `apps/mobile`, with its pinned
dependencies present:

```sh
EXPO_NO_TELEMETRY=1 EXPO_OFFLINE=1 CI=1 ./node_modules/.bin/expo export \
  --max-workers 2 --platform android --platform ios \
  --output-dir /tmp/winterfell-native-export
```

Metro completed both platform graphs. The export manifest referenced one
non-empty Hermes bytecode bundle per platform and 26 existing asset entries
per platform. These hashes identify the artifacts from that run; they are
evidence, not required hashes for future builds.

| Platform | Bundle bytes | SHA-256 |
| --- | ---: | --- |
| Android | 4,046,434 | `cd228fab9b46156d738b65a6c33dd37bd075c5b238b8aa8add48f27c3fc7e10b` |
| iOS | 4,036,622 | `23bbd7f2da5fbe260755427e651790c06005858c7429a05df2aad672c2c1aca1` |

No APK, IPA, native compilation/signing, install or launch was performed.
Device permissions, layouts, QR, secure storage, push delivery, and all
physical-device checks below remain unverified by this export.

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
| Native foreground/privacy | Open the synthetic check-in QR or private device sessions, background the app, and return. Private content does not return automatically; only an explicit authorized refresh can show it. On Android, repeat with the notification shade while the app stays active; a displayed or pending QR must clear, and dismissing the shade must not automatically issue or restore it. Record any prompt, clipped control, or unexpected state. |
| Appointment QR → reception | Use the authorized Reception screen on the physical phone and record the two arrival and service outcomes separately as described below. |
| Kiosk/walk-in → ticket status | Use the physical phone camera and signed-out mobile browser. Run the paired kiosk and phone checks below before recording `kiosk-status-qr`. |
| Waiting room and narrow staff workspace | On actual phone width, navigation, Refresh, back/close and action buttons stay visible and separate. No sideways scroll or overlap at enlarged text, with the system gesture area and keyboard open where applicable. Waiting room only shows anonymous tokens and counters. |
| Native gallery/deferred delivery | Run the dedicated synthetic gallery checklist for each supported device only when its local test guard is available. For notifications distinguish UI representation from native receipt, tap routing and permission denial; skip if a verified test delivery path is unavailable. |

### Reception camera: verify arrival separately from service start

Use two different synthetic confirmed appointments and the authorized
staff browser on the physical phone. Choose one appointment due for
service, with its professional ready. Display each customer QR on a
separate test screen so the staff phone scans it with its actual camera.

1. If the browser prompts, deny access once to confirm Reception stays
   usable and **Scan or paste the appointment code** is visible. Record
   denial or inability to exercise it separately. Restore permission
   only on the disposable origin and use **Open camera** to scan.
   Neither pasting a code nor a simulated stream is a camera pass.
2. For each appointment, read the review and verify that Reservations
   still shows the exact matching visit as **Confirmed** before any
   staff action. After the review opens, verify the camera stops and
   both actions fit with enlarged text. An expired synthetic code must
   not change a booking. Record any camera, focus or layout failure.
3. On the first visit select **Check in only**. Reopen the matching
   booking in Reservations and confirm **Checked in**, not **Serving**.
   This is `reception-qr-check-in`.
4. On the second, due visit select **Start appointment**. Reopen the
   matching booking in Reservations and confirm **Serving**, not just
   the announcement or a **Checked in** badge. This is
   `reception-qr-start-serving`. Record it separately; an arrival-only
   result cannot count for it. After scanning the next visit, a reused
   synthetic code must be unavailable and leave the first result unchanged.

Keep only the redacted outcome (device, browser, permission behavior,
before/after booking state and controls). Do not retain or paste camera
frames or QR credentials into the evidence note.

### Kiosk QR handoff: kiosk and phone are separate surfaces

1. In a disposable lane for the current business date, issue a ticket
   once. Confirm exactly one new anonymous token in the staff lane.
   Scan the kiosk's **status QR** using the physical phone camera; do
   not use the kiosk's open-link button as camera evidence. Open the
   result in a signed-out mobile browser. Verify the expected local
   site and Ticket status screen, with the same token number and
   business date as the kiosk. It should show **Waiting**, with no
   sign-in prompt, customer name or appointment details.
2. Choose **Done** on the kiosk; confirm it clears the receipt and QR
   for the next visitor. Leave the phone tab visible. Cancel the
   synthetic ticket at reception while the lane remains open. On the
   next successful status recheck, the same token and date show
   **Cancelled** without rescanning or reissuing. Record what happened
   and approximately how long the change took; the five-second polling
   delay is not a guaranteed delivery time.
3. Close the disposable lane once it has no outstanding tickets, then
   recheck on the same phone.
   Expect **This ticket link is unavailable** and no stale token
   number, date or status. A kiosk issuance grant or waiting-room
   display grant is separate from this attendee reference; revoking
   one of those grants does not prove this ticket became unavailable.

Record browser, phone/OS, text setting, whether the actual camera
opened the expected screen, status before/after cancellation, and
whether details cleared after lane closure. If the camera or local
site cannot be reached, record **skipped** or **fail** as applicable,
not a pass based on copying the link or using desktop automation. This
is physical-browser evidence only, not an installed native app test.

No permission or feature flag should be left enabled after the
rehearsal if it was only needed for testing. Preserve original
synthetic receipts for comparison within the test run; never attach
credentials, private logs or live tokens to the acceptance record.

## Record coverage, not a release decision

After the checks, keep a local JSON file with the exact source revision
and only synthetic observations. Start with an empty list, not assumed
passes. To see what's still missing, run from the candidate checkout:

```sh
python scripts/check-physical-acceptance.py /path/to/physical-evidence.json --revision "$(git rev-parse HEAD)"
```

The record is `{"version": 1, "revision": "<full Git SHA>", "observations": []}`.
Add one object per observed result with `case`, `mode`, and `outcome`
(`pass`, `fail`, or `skipped`). Use these case and mode names:

| Cases | Mode capable of covering the case |
| --- | --- |
| `android:booking`, `android:foreground-privacy`, `android:notification-delivery` | `android-installed-build` |
| `ios:booking`, `ios:foreground-privacy`, `ios:notification-delivery` | `ios-installed-build` |
| `reception-qr-check-in`, `reception-qr-start-serving`, `kiosk-status-qr`, `waiting-room-narrow-layout` | `android-physical-browser` or `ios-physical-browser` |

An installed-build pass or fail requires `artifact_sha256`, calculated
from the candidate APK/IPA or release-test artifact actually installed,
not a JS bundle. If the check did not run, record `skipped`; omit the hash
when there was no candidate artifact. Any hash supplied for a skipped
case still has to match the candidate for that platform. Collect all
native results for each platform from the same build. A notification
pass includes real synthetic delivery, tap
routing and permission denial; a reception start pass requires the
resulting serving state, not just check-in. Use `expo-go`, `expo-export`,
`emulator` or `desktop-browser` for fallback evidence; those results
cannot cover any physical case.

The command reports pending, fallback-skipped, fallback-only, skipped,
recorded-fail or recorded-pass for each case. Fallback-skipped means no
fallback ran; fallback-only means a fallback ran but cannot cover the
physical case. Exit codes: 0 = all required observations
recorded as passes, 1 = incomplete coverage, 2 = invalid or mismatched
record. It does not verify artifacts, observation truth, signing, or
release readiness. Retain a separate redacted test note with device/OS,
build type and observed behavior for review.
