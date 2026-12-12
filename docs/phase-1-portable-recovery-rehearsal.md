# Phase 1: disposable portable recovery evidence

This is an operator checklist, not a completed rehearsal. See
[managed-business-data-isolation.md](managed-business-data-isolation.md)
for the design, existing evidence and production gates.

1. Run the offline readiness check with a trusted PostgreSQL 17 client
   directory. Record the client versions and exact application revision.
   If any of `pg_dump`, `pg_restore` or `psql` is missing, mismatched or
   unverified, record **blocked before database access** and stop.
   Preserve any matching versions and noted probe failures from the
   same run. A partial result or timed-out probe is not readiness.
2. Prepare three disposable loopback clusters: the synthetic source
   business, the independent neighbor and a fresh restore destination.
   Verify the endpoints and private temporary directories before using
   them. Stop if any points at a shared, deployed or non-disposable
   database. Seed clearly fictional records with distinct known booking
   and queue outcomes and record the expected counts and identifiers.
3. Create a PostgreSQL logical archive of only the synthetic source
   database. Note the archive format, byte count and SHA-256, but do not
   include the archive in the acceptance record. Restore from that
   archive into the fresh destination, with the source stopped for at
   least the restored application checks. Configure destination runtime
   roles separately; do not carry over broad restore privileges. Keep
   both the source and neighbor outside the restore operation.
4. Compare the restored schema migration head, exact synthetic booking
   and queue outcomes, and scoped application's customer/staff views
   against the recorded expectations. Confirm the neighbor retained its
   existing records and completed a new synthetic booking while the source
   was unavailable. Inspect the archive inventory for expected objects;
   platform billing records and the neighbor's data must not be present.
5. Record per-step **pass**, **fail**, **blocked** or **not run**, with
   revision, tool versions, archive hash and relevant synthetic-only
   counts. A failed or incomplete restore is not readiness evidence.
   Remove the three disposable clusters and private archive after the
   result is captured. Do not put credentials, archive contents or real
   tenant details in the record.

The proof requires a logical archive restored into a different fresh
cluster, with the target readable independently of the source. A
same-cluster template copy, row replay, stopped data-directory copy or
successful version probe does not meet that requirement. A passing local
rehearsal still does not demonstrate production encryption, off-host
retention, audit controls or real tenant recovery.
