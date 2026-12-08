# Whole-group appointment cancellation

The authenticated owner can call `POST /api/v1/schedule/booking-groups/{group_id}/cancel`
from a current group review. Submit `{"members":[{"booking_id":"<uuid>","expected_version":1}, ...]}`
with every current member exactly once. Clients should show explicit confirmation and retain the
exact submitted member IDs and versions for ambiguous retries; no additional idempotency key is needed.

Success returns only `{"id":"<group-uuid>","items":[{"id":"<booking-uuid>","version":2,"status":"cancelled"}, ...]}`
in group position order. Refresh group and appointment lists after success. There is no automatic
notification or payment action. Individual cancellation and rescheduling are unchanged.

Under the existing customer advisory lock followed by the active tenant row lock, the server verifies
current membership and versions, and only cancels if every appointment is confirmed, unstarted,
and scheduled strictly in the future. If a member was moved, refresh the group; if any appointment
is already due, checked in, serving, completed, or individually cancelled, no booking is changed.
The response is private, and non-owners receive the same not-found result as unknown IDs.

All members have their appointment QR invalidated and receive one group-specific cancellation
event in the same transaction. A replay of the original member versions returns the same minimal
receipt only if these events prove the original group cancellation was applied. Individually cancelled
appointments never qualify. No database migration or schema change is needed.
