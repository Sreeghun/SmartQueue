# Appointment disruption recovery suggestions

Staff can request alternatives for the original booking through
`GET /api/v1/schedule/reception-bookings/{booking_id}/recovery-options?cause=staff_absence`
once the recovery route installer is mounted. Requests require an authenticated
owner, manager, or receptionist in the selected business (`X-Tenant-ID`).
Supported causes: `delay`, `staff_absence`, `equipment_failure`, `closure`, and `branch_closure`. A business-wide closure skips the original business-local date. An individual branch closure requires a branch on the original booking and only suggests explicitly assigned, active alternative branches in the same business. An alternate branch can have a same-day opening.
The bounded response contains a booking version and up to ten slot/estimate
options, not customer names, contact data, or equipment details.

The selector checks real published appointment capacity for the same tenant and
service over the next 14 days. It omits occupied and held slots, closed days,
inactive professionals/assignments, and bookings which would overlap another
active reservation for the same account. Staff absence excludes the original
professional. Equipment failure requires other active equipment of the original
kind; other causes also preserve required equipment kind. The business is never
switched implicitly. A bounded horizon and candidate cap mean an empty list is not
proof that no alternative exists. Estimates are projections, not guarantees.
The selector does not truncate active workload: if more than 500 relevant active
reservations would feed the estimates, it returns a recoverable 503 and asks
staff to retry later or use manual scheduling.

Ranking prioritizes the original deadline risk, then the conservative finish
estimate; schedule distance and original branch/professional provide deterministic
tie-breaking. Each result is advisory. It does not hold capacity or create a
proposal. A staff member must use the existing proposal action and the customer
must separately accept it before any booking is changed. The proposal rechecks assignment and availability before sending; acceptance checks fresh availability and policy again. Staff and customer see the original and replacement branches before confirming their respective actions.

Scope still open: durable incident reporting, delay
trigger/notification, automatic waitlist handoff, cross-business suggestions,
and handling appointments already past their original start. No hardware,
third-party providers, or production changes are needed for this selector.
