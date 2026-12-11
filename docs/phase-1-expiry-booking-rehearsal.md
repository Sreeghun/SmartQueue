# Subscription cutoff and existing appointments

This is a local Phase 1 acceptance rehearsal. It does **not** turn on
workspace enforcement, take a payment, or change any live booking.

Run `pytest -q tests/test_subscription_booking_continuity.py` from
`backend` with a migrated disposable loopback PostgreSQL
`TEST_DATABASE_URL` (`smartqueue_test`) and a separate fresh loopback
`TEST_PLATFORM_LEDGER_URL` (`winterfell_platform_ledger_test`). Application
migrations apply only to the former. The test settlement fixture creates
its own disposable ledger tables. Do not provide staging or production
credentials.

The test creates two isolated tenants using the ordinary booking API.
A's confirmed appointment starts 15 minutes before the cutoff and
ends 15 minutes after it. The separate verified test ledger drives the
staff policy inputs. An active business with only an issued unpaid invoice
gets no grace. A is in grace at +71:59:59 and denied by the policy at
+72:00:00; the customer role cannot acquire staff access. B remains
entitled and an independent synthetic booking succeeds. The original
customer-visible booking snapshots are identical before and after A's
renewal; the settlement receipt is replayed without a second capture or
audit event. B's paid-through and booking are unchanged.

The policy clock is supplied explicitly; the booking API calls use the
normal test runtime. This demonstrates isolated records and the policy
decision, not route-level denial at cutoff. The two tenants in this test
share a disposable scheduling database; it is not an infrastructure
isolation, eviction, or failure-recovery test. The test does not prove
that an expired business can admit an existing patient or perform
check-in. Before enforcement is enabled, define which restricted
reception/support actions can honor existing appointments without
reopening the paid workspace and what happens to new booking requests
after cutoff. Test those routes and the customer-facing result once
that policy has been agreed.

The candidate also evaluates one exact persisted appointment against the
current tenant, membership, booking state and separately verified billing
term. In the synthetic run the same business's authorized owner becomes
eligible for that single confirmed appointment only when the full
workspace enters the locked state. A foreign owner and unrelated booking
ID are denied; renewal means the exception no longer applies. This is an
unwired decision function, not a booking read endpoint, check-in action,
staff grant, or proof of production continuity.

A separate TestClient-only HTTP app now rehearses the exact read with an
authenticated principal, ordinary reception permission, explicit tenant
and appointment, injected test clock and settlement facts from the
isolated ledger. The only successful result is a confirmed status with
private/no-store cache control. It denies other bookings or staff,
unpaid and renewed terms, and pre-cutoff requests. It does not mount on
the runtime app or accept a caller-supplied clock. No staff grant, list,
check-in or other operational access is exercised or enabled.
