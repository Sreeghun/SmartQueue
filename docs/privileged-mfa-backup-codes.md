# Staff MFA backup codes: internal foundation

This increment adds the internal generator and digest function only. Existing sign-in, enrollment and authorization are unchanged. It adds no API or database tables and does not issue any codes to users.

Each batch contains eight 128-bit random codes. Only the one-time display layer may receive plaintext; subsequent integration must store only keyed digests. Each digest is bound to the account and factor version, using a dedicated managed key distinct from other authentication keys. The internal model omits both code and digest from its representation.

Next integration: require recent identity proof plus the current factor before generating codes; write only digests and invalidate the previous batch in one transaction. Recovery must require independent recent identity proof and a matching unused code, with per-account limits and a generic denial. Consume once atomically, issue only a restricted replacement authorization, and on successful re-enrollment revoke old factors, backup codes, sessions and outstanding grants. No ordinary session or privileged action can be granted by a backup code alone. Keep enrollment and recovery responses out of caches, telemetry and logs. Test concurrent use, rollback, account isolation, key rotation, recovery and staff access before enabling any gate.
