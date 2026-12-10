# WINTERFELL Platform Admin dashboard

The Platform Admin dashboard belongs to the platform operator, not to an ordinary customer, business owner or receptionist. Existing business/professional reviewer and rating-moderation workspaces are local test tools. Keep them scoped and separate until real platform identity and permissions are implemented.

| Dashboard area | Owner requirement and recommended control |
| --- | --- |
| Overview | Real counts for registered, pending, verified, active paid, in grace and suspended businesses. Return an as-of timestamp, distinguish zero from unavailable, expose no customer-level data, and compute each figure from its authoritative source. Billing categories and verification categories are separate and may overlap. |
| Businesses | Search by business name or ID, view branch and onboarding status, and show who owns the business. Disclosure is permission-based; do not show customer bookings, sensitive evidence or full payment details in lists. |
| Verification | Review submitted evidence in a private viewer, request changes, approve or reject with a reason, enforce independent review, and record the decision and timestamp. No self-approval. Expiring preview, read-only by default, safe scan and storage requirements still apply. |
| Access | Approve a verified business for onboarding, invite authorized business users, suspend or restore platform eligibility, and show why a business is blocked. Normal workspace access also requires an active tenant, appropriate membership and paid/grace entitlement. Approval alone must not pretend a business has paid. Keep the owner renewal path open. Access changes require a recent MFA step-up, explicit confirmation, reason, version check and immutable audit event. |
| Billing and owner notices | View plan, verified invoice status, renewal and grace deadlines, and planned/sent/failed reminders. QR, UPI and bank details supplied by a business for customer payments are not subscription proof. Do not expose full bank details or let an operator mark a charge paid manually. |
| Audit and roles | Track who did what to which business, when, why and whether it succeeded. Capabilities for overview, review, access management, billing lookup and audit are distinct and narrowly granted. Platform review and business staff roles never confer platform admin privileges by themselves. |
| Support and operations | Track review follow-up, business provisioning, notification failure and incidents; start with read-only status and audited actions. No customer impersonation or unrestricted data access as a convenience feature. |

## Order of implementation and verification

1. Server-owned platform roles and capabilities, restricted grants, strong authentication and recent MFA on mutations. Keep app roles, reviewer scopes, platform capabilities, and billing entitlement separate. Use synthetic users and businesses until production deployment is explicitly authorized.
2. Read-only platform overview and paginated business list. Test exact counts, empty and outage behavior, mixed statuses, no unauthorized access, and mobile/desktop readability. No fixture counts in a real staff view.
3. Integrate the existing review flow with real private evidence policy, audited access lifecycle, and verified subscription data. Protect existing bookings; lock neither renewal nor previously confirmed customer receipts. Decide how already-confirmed visits are serviced when a business is suspended before rollout.
4. Add billing/notification monitoring and operational support. Test replay, simultaneous decisions, failure at provider boundaries, permissions, and all narrow-width action controls before enabling any production actions.

## Premium dashboard appearance

Use a midnight-violet background, ivory type and restrained gold highlights; use stable, uncluttered cards and direct labels. Lead with business registration, verification and access KPIs, then three charts: registrations by week (line or area), paid/grace/expired split (donut with counts and percentages), and verification state (horizontal bars). Keep chart periods and denominators clear. Every chart needs an accessible numerical equivalent and must remain readable without color or hover. Distinguish data not available from a real zero; do not invent counts. Keep essential verification and access tasks separate from decorative effects, and preserve responsive sizing and reduced motion.
