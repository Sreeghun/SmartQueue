# Directed branch travel policy (storage foundation)

Existing checkout remains unchanged: cross-branch appointments cannot be booked for the same attendee.
Migration 0037 adds an empty, opt-in table. It does not modify existing branches, appointments,
or groups, and no travel time is inferred. A recorded zero is explicit. Policy is directional;
saving A to B never enables B to A.

For the next API slice, only owners and managers may edit routes for their selected active business.
Use the existing tenant lock and actor role checks; resolve both active branches within that tenant
before changing the row. Reuse the composite tenant/branch constraints, audit the before/after
policy without customer data, and use version 0 only for initial creation. Editing or disabling
requires the exact current route version, and re-confirming a route requires the staff form to submit the versions of both branches it displayed.
Compare both versions under the tenant lock before recording the confirmations; stale staff forms must refresh. Time must be an integer from 0 to 1440 minutes. Missing, disabled, archived, or stale
routes are not usable. A branch change, including archive/reactivation, invalidates earlier policy
until a staff member re-confirms it; moving or editing a policy never changes existing appointments.

For the next scheduling slice, derive branch IDs from tenant-scoped slots, never client-supplied
policy or travel minutes. Batch-read only relevant routes while holding the established tenant lock.
Use the same policy for group checkout preview/commit, individual changes to a group, and whole-group
reschedule preview/commit. A known route requires the earlier appointment's upper finish plus travel
time by the next estimated start. Fail closed on missing travel and reject too-tight transitions.
An earlier preview is not a reservation: final commit must read current policy again.
