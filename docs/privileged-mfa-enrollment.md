# Privileged MFA enrollment (opt-in test/development)

The enrollment routes exercise an owner's synthetic authenticator setup
without a real identity-delivery provider. They do not enforce MFA at login
or constitute production identity proof. The repository separately has
[opt-in test recovery and factor replacement](privileged-mfa-backup-codes.md)
and scoped test step-up, which do not activate production MFA.

## Route contract

The three enrollment routes below use POST, the existing bearer or origin-checked session cookie, and the X-Tenant-ID header. Only an active owner of an active tenant is accepted; the selected tenant cannot confer permissions. Production and non-opted-in environments receive 404 for valid requests. The routes are omitted from the public schema.

| Route under /api/v1/privileged-mfa | Body | Result |
| --- | --- | --- |
| /challenges | purpose = enroll or reverify | 202 with challenge_id and expires_at |
| /identity | challenge_id and code | One-time success. Enrollment returns setup_key, algorithm, digits, period, verified_until. Standalone re-verification returns verified_until only. |
| /confirm | challenge_id and authenticator code | 200 enrolled if the setup secret produced the valid TOTP. Does not replace any existing factor. |

Challenge and proof are tied to the authoritative account identity digest plus user, live session and tenant. A claim about an identity or the timestamp of prior login cannot pass the proof. Challenge validity is at most five minutes or the remaining session duration, whichever is shorter. Starts are serialized and limited per account across tenants and sessions; code attempts are bounded. The raw setup key is returned once, with Cache-Control: no-store, private. If its response is lost, it is not retrievable; a new enrollment may be started after cooldown. Never put this response in URLs, logs, crash reporting, third-party QR services or durable device storage.

On confirmation the encrypted envelope transfers to the permanent factor row, pending ciphertext is cleared, and the confirmation counter is already consumed for replay protection. The isolated challenge table also holds short-lived standalone proof state. That state is not automatically consulted by other routes and is not a recovery credential. Account-wide factor creation and audit events are committed atomically.

## Running locally

The application bootstrap already mounts these guarded routes. Use only a fresh, migrated disposable database. The synthetic routes are available only on literal loopback PostgreSQL using the psycopg driver, no URL query options, and a database named `smartqueue_test` or `winterfell_privileged_mfa_test`; other storage configurations receive 404. Use test or development, set SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST=true, provide a separate six-digit SMARTQUEUE_MFA_TEST_IDENTITY_CODE and a random 32-byte SMARTQUEUE_MFA_TEST_KEY encoded as 64 hex digits. This synthetic code stands in for a delivered challenge **only** in a disposable, trusted environment. It is never a production authentication provider. Do not expose such a server to other users or the public internet.

Before production: build real recent identity delivery that is tied to the stored verified account (never trust a request-supplied recipient), provision separate managed keys, implement approval/recovery and revocation policy, schedule secure cleanup of dormant challenge rows, verify proof consumption at each specific protected action, and build/test the user interface. No production delivery fallback or factor-gate activation is included.

## What the local cases do and do not establish

| Decision | Local, opt-in scope | Decision still needed for release |
| --- | --- | --- |
| Business verification | A separate test platform-reviewer grant authorizes review decisions; owner enrollment is not such a grant. | Assign accountable production reviewers and approve evidence, expiry/reverification and escalation rules. |
| Staff actions | Staff removal and a new counter assignment have separate opt-in action-specific test step-up. This is not coverage of staff login, all roster changes, or all roles. | Approve a role-by-action policy, rollout for enrolled and unenrolled staff, and the expected fail-closed behavior per action. |
| Factor replacement | The owner-only recovery path uses separate test-only prerequisites and does not prove real identity or grant a session. | Approve real identity delivery and recovery authority, and verify re-enrollment and session revocation with the deployed policy. |

Record the exact exercised decision and test environment rather than
using a local MFA pass as proof of production verification or approval.

See the [privileged access staging decisions](phase-1-privileged-policy-decisions.md)
for an explicit proposed role/action and recovery sign-off checklist
and local evidence on sign-out, staff roster changes and the default
disabled web presentation.
