# WINTERFELL Business subscription and onboarding

## Owner-approved direction

- Add a public **Business** entry to explain the service and start owner onboarding. An ordinary customer can see the offer but must not gain access to any business workspace or API by visiting the page. Existing authenticated business roles remain scoped to their own business. Only a verified owner should manage billing or payment details.
- Price: **₹999 each month (INR 99,900 minor units)**. A verified monthly renewal extends the paid-through instant. An existing business stays eligible for three days (72 hours) after its verified paid period ends, then normal staff access is locked. Missing/unverified payment does not confer an initial grace period. Customer access is independent of subscription.
- Notify the owner before expiry. Recommended defaults: 7, 3 and 1 day before the verified paid-through instant, with a renewal link and the exact access cutoff. Use durable delivery, retries, unique keys for business/period/milestone, recheck renewal before sending, and suppress old reminders rather than replaying a backlog.
- Onboarding sequence: basic business details → branch/address and hours → services and prices → staff and capacity → business payment setup → review and verification. Use validated, resumable drafts when persistence ships. A draft isn't public; publishing requires explicit owner action and applicable verification.

## Two distinct payment flows

1. **Business pays WINTERFELL** for the monthly workspace subscription. The server owns price, currency, entitlement and paid-through time. Use an approved provider in test mode first; activation/renewal requires verified events reconciled to the exact invoice and tenant, with replay protection, audit, and a stable retry path. Do not trust redirect success, a screenshot, account-details edits or customer self-reporting.
2. **A customer pays a business** for the business's service. The business may configure its receiving QR, UPI ID and bank details. Keep bank data private by default, masked after save, tenant-scoped, audited and encrypted at rest; avoid retaining full details if a provider token suffices. Any customer-visible payment method needs explicit owner approval, verification and limited projection; never advertise a bank account or raw credentials in public listings. Changes require sensitive-action authorization and a clear review. Never ask for PINs, OTPs, card security codes or internet-banking passwords. Image-based QR intake follows the existing safe media review path. A QR display or claimed transfer cannot itself confirm a payment.

## Rollout gates

- Current cloud slice is a public preview and policy foundation. It does not take payment, store or publish payment details, persist onboarding drafts, send reminders, or change the existing business access rules.
- Implement authoritative billing records in the platform store, not the per-business booking database. Wire the paid entitlement as an additional server-side check on business routes/worker paths without relaxing membership, roles, tenant isolation, MFA or business verification. Keep an authenticated owner-only renewal pathway open after lock.
- Preserve existing bookings, receipts and records across suspension or renewal. Before enabling suspension, decide how already-confirmed visits are fulfilled with restricted access and whether to stop accepting new public bookings while suspended. Do not silently cancel appointments or delete business data.
- No production activation, change to existing business access, purchase, transfer or notifications until their relevant integrations and tests are ready. Confirm checkout tax presentation with the selected provider before showing a live total.

### Test-only reconciliation foundation

The server-side policy for the fixed ₹999 plan now checks a captured,
provider-authenticated settlement against the intended tenant, invoice, order,
merchant account, currency and exact integer-minor-unit amount. The exact same
recorded capture is not eligible for an additional paid period; a different
capture after recording is flagged for review. This function is not a webhook,
does not call a provider, and does not count revenue or unlock business access.
The future ledger must enforce provider-event and capture uniqueness, lock the
invoice and atomically record reconciliation, audit and entitlement extension.
Provider authentication and tax handling remain separate rollout gates.

### Reminder deduplication and last-moment recheck

The local planning rules key a notice by business, verified paid-through
instant and milestone. Only the latest applicable milestone is eligible.
An existing queued or retryable notice is processed through its original key,
not re-enqueued. Rechecking against the current verified subscription suppresses
a notice if the business renewed, the period ended, the business became
ineligible, or the reminder was superseded. The reminder includes the exact
72-hour grace cutoff. This is not yet a persistent outbox or provider delivery:
database uniqueness and claiming, provider idempotency, opt-in routing and
operational acceptance remain open. No messages were sent.

### Guided preparation and separate settlement rehearsal

The six public preview steps each explain what an owner should prepare.
The final step links to the existing Account application, accurately
distinguishing application submission from workspace access, verification
and publication. No checkout or financial-data entry was enabled.

The opt-in settlement repository rehearses one already verified capture
per invoice on a separate loopback-only PostgreSQL test database. It holds
invoice and entitlement locks, records a unique capture, applies only the
invoice's expected and next paid-through terms, and saves the audit entry
in the same transaction. Duplicate and concurrent deliveries cannot
extend the term twice. When audit recording fails, capture and entitlement
changes roll back. Tests use synthetic values and a separate test schema;
the application does not initialize it. Provider authentication/checkout,
invoice issuance and billing-calendar policy, refunds, production grants,
revenue reporting and notification delivery remain unconnected.

### Invoice issuance and application recovery

The disposable platform ledger can now prepare an immutable ₹999 INR
invoice from authorized server terms. No client supplies amount or
currency. A same-invoice retry returns the existing record; a different
invoice cannot reuse the provider order or issue a second invoice for
the same expected paid-through term. Issuing the invoice grants no
entitlement. Only the separately verified settlement can update it.
Billing-calendar rules, provider verification, taxes and production
activation are not part of this test repository.

Account validates that a submitted application receipt matches the draft
and is pending. An unreadable or missing receipt leaves the original
draft in review, not available for blind resubmission. A deliberate
same-session read can find the matching application; an incomplete
page or mismatched identifier does not resolve it. Recovery sends no
additional application. A disposable browser/API/PostgreSQL test lost
the original response after the committed insert and verified one pending
application with neither workspace nor queue access.

Platform Admin subscription totals now read the disposable ledger
through a separate billing visibility grant. They classify one
paid-through snapshot; they do not join the booking database, enforce
staff entitlement, notify anyone, or represent revenue. Provider
verification, live grants or suspension, and billing operations are still open.

### Owner-only renewal access policy

The server-side policy now distinguishes booking-workspace access from
managing the subscription. A verified owner with a current billing-specific
step-up and active membership for the exact business can qualify for billing
even before a first payment or after the 72-hour grace period. This does not
grant access to the workspace. It also does not override an administrative
business suspension. Customer, manager, unrelated owner, and platform-admin
roles cannot use a different business's owner membership. The policy isn't
wired into any live route and never records or confirms a payment.

### Reminder queue and upcoming renewals rehearsal

The opt-in disposable ledger persists reminder jobs with one record per
tenant, paid-through instant and milestone. A claim must match the current
audited settlement. Concurrency tests permit one insert and one lease at a
time. A renewed, expired or superseded job cannot be claimed; a lease does
not last into the next milestone's eligibility window. There is no sender,
delivery acknowledgment, recipient routing, retention job or production
configuration.

The separately authorized Subscription status panel counts how many active
terms end in the next seven elapsed days. This is a subset of active, not
another subscription status, a predicted payment, or a revenue metric.
The database uses one snapshot for all counts, with an inclusive upper
cutoff. It exposes no business identity or recipient details.

### Existing-application handoff and private billing rehearsals

The public setup guide now points to the application section of Account
from Business details and Review. A signed-out visitor lands on contextual
sign-in; a signed-in owner sees existing pending applications and can
refresh. A different business explicitly opens a new form. This does not
persist the public setup steps, publish a business, or unlock staff access.

The separate test ledger can return a minimal receipt to a same-business
owner with verified billing-purpose authentication facts. An issued
invoice is not proof of payment. A settled receipt requires its matching
capture and audit term, exposes no provider references, and preserves the
original paid-through after subsequent renewal. Missing and out-of-scope
invoices are indistinguishable. The reader runs a read-only transaction
and is not published as an endpoint.

A reminder worker can finish a rehearsal only with the exact live lease
and still-eligible audited period. Completion prevents re-claim and retry
completion. This does not represent notification delivery; sender,
recipient selection, and provider receipt integration remain open.

### Durable checklist rehearsal

A separate local PostgreSQL database can resume a preparation checklist
for one pre-bound account and application. It stores only the completion
flags for business basics, hours, services, and staff setup plus a
revision. Simultaneous saves from the same revision cannot overwrite each
other. Revoking the binding blocks further reads and writes. In an explicitly
opted-in test build, Account can view and save an existing draft. It
does not expose a production checklist, collect business or payment
details, or submit or approve an application.


### Expiry and existing appointments: release gate

The ₹999 subscription is for the business workspace, not the customer's
appointment or payment to that business. The proposed launch policy below
is not enabled. Leave enforcement off until the full boundary scenario
and the customer/staff experience have been reviewed.

- Before the exact UTC grace cutoff, an otherwise authorized staff session
  retains its normal scope. At the cutoff, fail closed on full workspace
  operations; distinguish billing lock, platform suspension and billing
  data unavailability. Do not cancel, reassign, or delete bookings to
  implement a lock. Verification alone is not proof of payment.
- Recommendation for review: stop taking new bookings for a locked
  business and show a clear unavailable state rather than offering slots
  that cannot be served. Keep existing customer receipts, changes the
  customer is already allowed to make (for example, cancellation), and a
  fallback contact path available. Define what happens to incoming
  requests racing the cutoff before enabling new-booking enforcement.
- Evaluate narrowly scoped reception continuity or a staffed support
  handoff for already confirmed appointments. Only permit explicitly
  eligible actions against a confirmed booking created before the
  cutoff, read from that same business's database. Never use an
  unrestricted reservation list, broad staff entitlement, or a public
  QR as proof of staff authorization. Keep normal identity, permissions,
  tenant binding, duplicate/replay protections and per-action audit.
  A platform suspension does not activate this exception. Customer
  lookup and limited actions must not expose unrelated customer details.
- Renewal may restore full workspace only after the same business,
  amount, currency, order and verified settled term reconcile under
  the existing idempotency rules. Never create a replacement business,
  reset reservations, or treat customer receipts as subscription payments.
- Release evidence must include an already-confirmed A appointment across
  the boundary; independent B continuity; unchanged receipt and history;
  verified renewal and same-event retry; permission failures for unrelated
  businesses and staff; and an end-to-end test of the chosen continuity
  path. A policy or ledger test by itself does not prove reception can
  operate during a lock.

The opt-in private checklist now offers Continue checklist after the
owner's saved state is verified. It moves focus to the next incomplete
saved preparation step without selecting or submitting it. A completed
checklist is preparation only; verification, subscription, workspace
activation and customer payment details are separate.
