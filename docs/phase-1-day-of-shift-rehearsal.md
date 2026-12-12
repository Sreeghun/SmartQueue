# Phase 1: walk a synthetic shift across customer and staff views

Use the disposable stack and device setup in the
[physical-device checklist](phase-1-physical-device-checklist.md).
This is a cross-route exercise, not a new camera procedure or an
installed-app acceptance test. Do not use a public server or real
customer details.

## Appointment handoff

Prepare an available same-business-day slot and two separate signed-in
synthetic customer sessions, A and B. Staff use an authorized staff
session. Keep each session distinct (separate paired devices or browser
profiles), and do not reuse a staff session on the public surface.

| Step | Observe before continuing |
| --- | --- |
| A books for a test dependent; B joins the waitlist for the same service and local date. | A sees one **Confirmed** receipt for the dependent and chosen time. B sees waitlist membership but no confirmed booking for that visit. |
| A explicitly confirms cancellation. Staff select the released slot in Waitlist and create one temporary offer. | A's matching history entry is **Cancelled**. B can review the correct business/service/date and slot, but review alone has not booked it. |
| B selects **Confirm and book**. | B has exactly one new **Confirmed** receipt for the released slot. Reopen B's history and A's history: B still has one receipt and A's original is still cancelled. |
| B presents the test QR. Reception reviews it, then chooses **Check in only**. | Review does not change the receipt. After the action the exact visit is **Checked in**, not **Serving**. If a code is pasted rather than physically scanned, label that step fallback and do not count camera acceptance. Use the separate reception checklist for camera evidence. |
| Once the visit is due and the professional is ready, staff choose **Call & start** and then **Complete** for that visit in the queue. | Verify **Serving** before completing; then refresh the customer history and confirm the same visit is **Completed**. A must still show the original as **Cancelled**. |

If an offer expires, a receipt is ambiguous, or an expected state
differs, stop that scenario and record the exact checkpoint. Do not
make an extra booking to manufacture a successful final state.

## Walk-in order handoff

In a separate disposable lane with configured staff capacity, record
two anonymous tickets. Call the first ticket, mark it missed, and
confirm its original number in staff missed-call history. While the
ticket is still eligible, explicitly rejoin it. Verify the first
ticket retains its number, both tickets are waiting, and the previously
waiting second ticket stays ahead. A second issuance, new number or
lost history fails the check. Use the separate kiosk/QR checklist if a
physical camera result is needed.

## Keep the evidence scoped

Record revision, business-local date, browser or installed build,
device/OS, text setting, and per-step state and counts. For the phone
view, record any covered action, clipped label, or sideways scroll at
the enlarged text setting. Record pass, fail, skipped, or fallback
per checkpoint; do not include QR values, private tokens or logs with
test identities. Keep only redacted notes.

The ordinary route checks in
[`actual-phase-one-journey.spec.js`](../qa/browser/tests/actual-phase-one-journey.spec.js)
and [`actual-shift.spec.js`](../qa/browser/tests/actual-shift.spec.js)
provide disposable Chromium/API/PostgreSQL evidence for parts of these
journeys. They do not substitute for running this shift on the target
devices or establish native, production, or whole-Phase-1 acceptance.
