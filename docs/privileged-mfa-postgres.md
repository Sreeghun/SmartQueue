# Privileged MFA PostgreSQL persistence

**Status:** inactive database foundation. Migration 0032 follows 0031. It creates no factor or grant rows, exposes no endpoints, and does not change login or lock out existing users.

- **Factors** are account-wide, not tenant-specific. The same OTP cannot be used in two tenants or sessions. The only stored credential is the authenticated encrypted envelope; no seed or OTP is written. The database rejects raw 20-byte seeds and checks envelope size and format marker. Full authenticated validation occurs in the verifier.
- **Grants** store only the opaque grant HMAC digest, binding, factor version, expiry and usage flag. Lookups and updates include authenticated user, live session, tenant, action and exact mutation digest. Session deletion removes associated grants. Membership deletion removes grants for that member and tenant. Issuing a new grant prunes that account's expired grants; scheduled expiry cleanup for inactive accounts is still needed before rollout.
- **Authorization:** only active owners of active businesses can enter the current internal action list. The session must exist, belong to the account, and remain unexpired. This is an intentionally narrow internal policy, not authorization for every owner action and not a public entitlement.
- **Transaction:** lock order is tenant SHARE → membership SHARE → access session SHARE → account factor UPDATE. An active role, tenant and session are checked and protected against concurrent revocation. The account factor lock serializes attempt and OTP updates across sessions and businesses. Consume the grant, write the tenant audit event, and run the protected mutation on the same transaction. The audit stores the privileged action, tenant and actor, not OTPs, raw grants or seeds. Any callback failure must propagate and rolls back all three.
- **Consumer constraints:** build the binding from proven authenticated session state and a canonical server-side representation of the intended action; the consumer must use the returned binding to scope SQL mutations. Callback code is trusted backend code, must not commit or call external services, and must not touch another tenant. Review lock order with each protected action before connecting it; if an action changes authorization rows or takes earlier locks, explicitly design and test that ordering first. Use a PostgreSQL engine with hidden SQL parameters and no SQL parameter logging.
- **Activation blockers:** fresh authorized enrollment, real OTP proof, recent re-verification, revocation/recovery/re-enrollment, gate mapping, callback integration, cross-worker HTTP flow tests, operational key provisioning/recovery, and expiry cleanup. Never retrofit a mandatory gate onto unenrolled users.

The PostgreSQL tests are opt-in through MFA_TEST_DATABASE_URL and reject any destination except the dedicated loopback cluster on port 55463 named winterfell_privileged_mfa_test. Apply migrations to the freshly initialized disposable cluster before running those tests. Do not use development or production data.

### Offline key-readiness check

`app.privileged_mfa_preflight.validate_mfa_key_material` can check a
proposed keyset in a separate offline rehearsal. It validates the active
seed key selection and rejects missing, incorrectly sized or reused
32-byte material across seed/rotation, grant and recovery purposes.
Rehearse with synthetic values; never print or commit actual keys. This
does not read configuration automatically, prove secure provisioning or
activate any MFA route. The synthetic enrollment path remains disabled in
production.
