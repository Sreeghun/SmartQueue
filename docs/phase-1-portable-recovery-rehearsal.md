# Phase 1: disposable portable recovery evidence

This is the operator checklist and local synthetic rehearsal receipt. See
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

### Trusted local client toolchain

For this synthetic rehearsal, use the official PGDG Debian 13 amd64
`postgresql-client-17` package, not unverified executables or substitutes.
The 17.12-1.pgdg13+1 artifact used in this run was obtained from the
[PostgreSQL Debian repository](https://www.postgresql.org/download/linux/debian/).
The repository signature was checked against the published fingerprint
`B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8`. The signed package index
matched SHA-256
`8454e2eb1f365718db49b7fc936fca56c97d97f148d3c1dea4426eab877ef876`;
the extracted client package matched
`4a8a530be4a549753bd82bec2a5032e91233c6a60ebeb1ca5311717866de4059`.
All three clients and their loaded libpq reported 17.12. The package
was extracted to temporary storage, not installed globally. The
rehearsal used the existing local PostgreSQL 17.12 test server binaries.

To repeat this receipt's exact client toolchain, run the offline preflight
against the independently verified binaries:

```sh
python scripts/check-logical-recovery-tools.py \
  --pg-bin /path/to/verified/postgresql/bin \
  --expected-major 17 --expected-version 17.12
```

The exact-version check rejects a different minor release in any of the
three clients. It checks version output only; verify package provenance
and the loaded library separately. A different supported 17.x client
set can be assessed with the same-major preflight, but label that an
updated rehearsal rather than an exact repeat of this receipt.

### Dec 12 local result: passed at `0aeb9529`

Native PostgreSQL 17.12 created a custom archive of one synthetic
operational database, then restored it transactionally into a freshly
initialized, separately authenticated cluster. The original cluster
was stopped before the restored application and neighbor were verified.
Three independent loopback clusters used private data directories and
the driver verified their PostgreSQL identities before access.

- The restored Alembic head was `0070_public_branch_address` and the
  complete public schema matched a fresh database loaded independently
  from the source's schema-only archive. Both were compared after
  PostgreSQL normalized definitions that can deparse differently after
  replay. This does not claim original SQL text equality.
- The restored application reproduced the exact synthetic booking,
  queue, waiting ticket and scoped catalog responses. Its non-owner
  runtime role was granted only the local database and application
  privileges tested; it did not inherit source roles or ACLs.
- The neighbor still held its exact prior booking and waiting queue and
  accepted a separate new booking while the original cluster was down.
  The restored database and archive did not contain the neighbor or
  platform billing markers; synthetic booking read scopes stayed separate.
- The final archive measured **196,764 bytes**, SHA-256
  `64db27785b3631c02b9e4efc225a73b5b1fe44cb87cd0ec15815e83688133237`.
  The independently rerun worker rehearsal also passed with a fresh
  synthetic archive. Generated archives, temporary credentials and
  clusters were removed. Fourteen offline guard/preflight tests passed.
- Local loopback only. No live customer data, deployment, encrypted
  off-host backup, remote retention, production failover or recovery
  time commitment was tested.

The reusable runner is `scripts/rehearse-portable-tenant-recovery.sh`.
Start with `--preflight-only`. The separate optional server directory
is useful when the trusted clients and PostgreSQL server are from
different distributions. The runner refuses externally supplied database
targets, provisions and cleans up its own temporary clusters, and emits
only a sanitized local receipt.
