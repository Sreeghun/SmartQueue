# Atomic appointment group rescheduling

Read the private receipt at GET /api/v1/schedule/booking-groups/{id}, then POST the proposed replacements to /api/v1/schedule/booking-groups/{id}/reschedule/preview
without an idempotency key. The quote contains GroupBookingPreview fields plus an ordered
members array (booking_id, slot_id, deadline, risk) and a requires_risk_acceptance boolean.
Preview never reserves capacity or allocates tokens, and does not reject otherwise valid
choices merely because they are risky. Ask the customer to review the estimated times and
explicitly accept any deadline risk. Then POST to /api/v1/schedule/booking-groups/{id}/reschedule
with a fresh Idempotency-Key and accept_risk only when the customer gave consent:

    {
      "items": [
        {"booking_id": "<current booking UUID>", "expected_version": 1, "slot_id": "<replacement slot UUID>"},
        {"booking_id": "<current booking UUID>", "expected_version": 1, "slot_id": "<replacement slot UUID>"}
      ],
      "accept_risk": false
    }

The group owner must submit every current member exactly once. Each service, attendee,
and existing finish-by deadline stays unchanged. All appointments must be confirmed and
upcoming. Replacements are checked against the ordinary group checkout capacity, closure,
resource, assignment, and itinerary rules. Any failure rolls back the complete transaction.
Acceptance of deadline risk does not bypass time, conflict, or availability checks.

Success returns a private 201 receipt with the same group ID and new appointment IDs.
Original appointments remain in history as cancelled and old check-in codes are invalidated.
Repeat the same request with the same key to recover an ambiguous response; a different
request with the same key in the same business conflicts. Read current state with GET because
idempotent retries return the original operation result, not later updates. The original
checkout receipt remains unchanged. Commit revalidates all estimates and availability; a quote
is neither a hold nor a commitment.
