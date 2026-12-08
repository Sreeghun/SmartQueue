# Phase 1 group and multi-service booking: integration contract

This describes proposed implementation and release tests, not shipped behavior.
Private single-dependent booking stays supported without changing the existing API.

## One booking request, one transaction

- A signed-in customer submits a bounded set of appointment items for one business.
  Each item identifies a published slot and either the customer or an active dependent
  profile owned by that customer. Never accept a name, service duration, branch,
  resource, tenant, finish time, or availability verdict as authoritative client input.
- Model a booking group as an account-owned envelope of individual reservations, not
  a new capacity counter. Each reservation still occupies its real professional,
  branch and resource slot and keeps an individual operational token/status.
- Reuse the customer-wide advisory lock and tenant scheduling lock, in the same
  order as single booking. Validate the entire set and count its members toward the
  existing account limit before committing. Take the locks once and allocate all
  required capacity and tokens in the same transaction; do not call the existing
  single-booking HTTP endpoint in a loop.
- Reject overlap for the same attendee, including overlap with their existing active
  appointments. Distinct attendees may be scheduled at the same time only where
  every slot's professional, branch and resource capacity permits it. Any change to
  single-booking overlap rules must be applied consistently so either endpoint can
  enforce the same invariant. Existing slot buffers and other reservations still count.
- Multiple services for the same attendee need a chronological, feasible itinerary.
  Present the resulting finish estimate, branch changes where supported, and any
  finish-by risk before confirmation; recheck these server-side at confirmation.
- Scope idempotency to the account and operation, include the whole request in its
  fingerprint, replay the same receipt, and reject a changed selection with the
  same key. No partial success and no token consumption if the transaction fails.
- Staff and public queue views must not gain private dependent names. Present the
  existing booking details to authorized staff; the customer's group receipt remains
  private. Until multi-item rescheduling is implemented, describe individual moves
  honestly and do not imply that moving one item moves the entire itinerary.

## Release checks

1. Customer books two attendees in parallel at distinct eligible slots, then opens
   the group from web and mobile. Each actual reservation has the correct attendee.
2. One attendee books two services in chronological order; selecting an overlap or
   unworkable itinerary cannot commit either item.
3. A charged resource conflict, closure, unavailable slot, foreign-tenant slot,
   archived/foreign dependent, or account limit failure leaves no booking or token
   allocation for any item. Verify against PostgreSQL, not just the UI.
4. Two concurrent requests compete for the last eligible slot: at most one group
   commits, the loser receives an actionable conflict, and no partial group remains.
5. A same-key retry returns the original group and tokens even if availability has
   since changed. A different request with that key is rejected.
6. Confirm staff can check in each eligible appointment independently; unrelated
   staff cannot access the group, and the public display never shows names.
7. Regression: unauthenticated booking restrictions, one-person booking, dependent
   archive, single booking changes, waitlist offers, and reserved walk-ins still work.
