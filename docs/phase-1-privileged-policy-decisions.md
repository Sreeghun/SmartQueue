# WINTERFELL privileged access: staging decisions

This is a decision checklist, not an enabled policy. The current
synthetic enrollment, step-up and recovery routes do not establish
production identity or authorization. Do not enable them with real
accounts or expose them to the public.

| Decision | Suggested starting boundary for approval | Evidence required in approved staging |
| --- | --- | --- |
| Business and professional verification | Designate a separate verified reviewer group with evidence scope, explicit approve/reject authority, re-review expiry and an appeal owner. Keep business owners outside reviewer permissions for their own submission. | Verify a real authorized reviewer can decide only the intended current evidence; submissions stay private and pending until a decision; scope changes revoke access. |
| Enrollment and recent identity | Use identity already verified on the account, with a fresh challenge from an agreed production service. Keep factor setup material out of storage, logs and URLs except the encrypted server record. Decide how accounts without an approved factor safely enroll. | Exercise real delivery, first setup, pending/expired verification, sign-out, already-enrolled behavior and a restricted recovery route without enabling a development fallback. |
| Staff enforcement | Approve a role-by-action list rather than requiring the same step-up for every click. Start with high-impact writes such as staff removal and granting counter access; define privileged login and any later changes separately. Keep ordinary scheduling and customer booking independent. | For each approved action, a valid current owner approval permits exactly its intended change. Ordinary views continue to work; absent, no-longer-valid or inapplicable approvals leave state unchanged. Record policy for unenrolled staff before enforcing it. |
| Authenticator recovery | Name recovery owners and a procedure for an unavailable first factor. Require fresh verified identity and independent recovery evidence before replacement. Keep the old factor and active sessions unchanged until replacement succeeds. | Check incomplete, expired, rejected and successful recovery. On success confirm prior sessions and grants are invalidated and the new factor is the only active one. |
| Operations | Assign responsibility for managed encryption and grant keys, audit access and retention, expired state cleanup, alerts, incident recovery and rollback. Agree on a staging owner and release authorization. | Verify redacted audit and monitoring, limited credentials, rollback drill and that credential material is not written to application logs or exported as evidence. |

See [synthetic enrollment](privileged-mfa-enrollment.md),
[transactional persistence](privileged-mfa-postgres.md) and
[backup codes and replacement](privileged-mfa-backup-codes.md).

## Local rehearsal on December 12

At `3b709a7` two freshly migrated disposable PostgreSQL
profiles passed 37 tests around synthetic business review, factor
enrollment and replacement, admin read scope and action-specific
staff approvals. An additional 35 offline key, configuration and
backup-code tests passed.

- Ordinary sign-out ended the initiating owner's pending approval
  to remove a staff member. Another already signed-in owner session
  could not finish the old review. A fresh approval removed only
  the intended member and the unrelated business stayed unchanged.
- Revoking a staff member made their pending counter-assignment
  approval unusable. A fresh owner approval assigned an active
  replacement once, without changing the unrelated business.
- Two Chromium fixture tests used the existing narrow Staff access UI
  at 320px/200% and 390px/175%. The default build showed no test
  authenticator controls, sent no test MFA requests, and kept
  ordinary staff invitations accessible. This is a local browser
  fixture, not a check of a deployed site.

No production settings, routes, or policies changed. Enforced staff
MFA sign-in, real identity verification, deployment and supported-device
checks remain separate.
