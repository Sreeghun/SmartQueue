# Appointment no-show grace policy

Owners and managers can read or update the current tenant's policy at
GET or PUT /api/v1/schedule/appointment-queue-policy with the existing tenant selector and staff session.
GET returns arrival_grace_minutes, business_recovery_grace_minutes, and version.
PUT sends those two grace values and expected_version. A stale update returns 409 STALE_VERSION;
unchanged values with the current version do not write or create an audit entry. Successful changes
record an actor, tenant and old/new settings in the workspace audit.

New and unconfigured tenants use 10 minutes after the scheduled start and 10 minutes after the latest
actual finish of earlier work for the same professional, exactly as before. Arrival can be set to 5–120
minutes; business recovery stays at least 10 minutes and can be raised to 120. Unresolved earlier work
always blocks no-show, regardless of either value. The endpoint changes configuration only: it does
not retroactively modify appointments or automatically mark, cancel or reschedule anything.
Non-appointment queue workflows keep their existing behavior. The Settings UI and broader wait/skip/
queue priority policy are separate work.
