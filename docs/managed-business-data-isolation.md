# Managed business service: isolation and recovery gates

WINTERFELL runs and maintains branded booking sites and a staff workspace for subscribing businesses. Businesses control their own services, staff, availability, and appointments. The target uses one maintained application codebase. A separate operational database and scoped runtime credentials are assigned to each business. The current application still uses a tenant-scoped shared database; this document does not enable dedicated routing or authorize a migration.

## Data boundaries

| Store | Owns | Does not own |
| --- | --- | --- |
| Platform database | Business account, verified domain/site mapping, subscription entitlement, invoice/payment ledger, provisioning state and references to business database secrets | Appointment records, queues, patient or other customer details, or application database passwords |
| Business database | That business's service, resource, staff, appointment and queue records | Another business's records or the platform payment ledger |
| Public discovery projection | Explicitly published business facts and eligible public availability, with expiry and source scope | Private roster information, raw appointment rows, credentials or billing records |

Keep identity and membership scope explicit; deciding how central accounts map to business-local memberships is an integration gate. The server resolves both the business host or slug and the authenticated session to the same business before accessing private data. Cosmetic branding and client-provided identifiers never select database credentials. An unknown, disabled or mismatched business fails closed; it never falls back to a default business database. Keep current tenant checks as defense in depth after implementing routed databases.

## Provisioning and restores

1. Allocate a stable business identifier, dedicated database and narrowly privileged runtime role. Keep migration and restore privileges outside the application process. Do not create paid resources or accept real customer data as part of the demo.
2. Provision one business at a time with a safe retry identifier. Apply and verify the approved migrations, then publish its configured site mapping only after successful readiness checks. Keep platform billing out of the business restore workload.
3. Test using two clearly fictional businesses. Use a normal authorized booking flow in each, verify that each staff view shows only its own data, and verify that public links resolve to the correct business and local date without creating a booking.
4. Rehearse a native database backup and restore for business A as a new isolated recovery database. Verify restored schema/version, operational rows, permissions and representative appointment and queue flows before any routing change. Prove business B's appointments and ability to book remain unchanged. A row export/import exercise is useful evidence, but does not satisfy this backup gate.
5. Before a pilot, define retention and deletion policy, encryption, backup access controls, recovery objectives and monitoring. Document a per-business cutover and rollback with explicit authority, audit records and no interruption to unrelated businesses. Deployments, live backups and real tenant migration require separate approval.

## Acceptance still open

- Real site mapping to independent databases throughout API, background jobs, caches, media, audit and notifications; no connection or pool reuse across businesses.
- Runtime role permissions, migrations and drift verification across real application schemas and released versions.
- Native encrypted backups and usable restores, including audit evidence and an unrelated business remaining available.
- Subscription entitlement, billing reconciliation and failure handling in the platform database. No real payments or provider callbacks are part of this proof.

## First rehearsal evidence

- Applied current WINTERFELL Alembic head `0070_public_branch_address` to both fresh disposable PostgreSQL application databases and ran `alembic check` on each. Each contained only its assigned synthetic business fixture. This migration check did not run application traffic on dedicated databases.
- Production-build Chromium: 15 passed. A new two-business fixture opened each ordinary public booking path, selected the business-local calendar date automatically without selecting an appointment time, and observed no mutations. A real API/PostgreSQL regression on the current shared-database app preserved appointment consent. Neither verifies dedicated website routing.
- `python scripts/verify-demo-database-isolation.py --pg-bin <postgres-bin>`: on PostgreSQL 17.12, two demo business databases and a distinct platform database used separate roles. The business runtime roles could read and insert synthetic rows in their own database and were denied all seven tested out-of-scope connections. A fixture export from business A was replayed into a fresh recovery database. Original A and B retained exact rows, and B's existing connection remained usable across the rehearsal. This is not a native backup or a test of historic booking data.

## Fixed-instance API rehearsal

`python scripts/verify-demo-database-routing.py --pg-bin <postgres-bin>` creates a disposable PostgreSQL cluster and two independently migrated operational databases. It runs the existing backend in two loopback processes; each process gets only its own non-admin runtime connection. Each backend registers its own synthetic owner and customer through test OTP, publishes a slot, and confirms a booking. The fixtures reuse the same synthetic business slug and email values on purpose. Both the customer history and staff Reservations API then return exactly their local booking.

This proves manually configured per-business backend processes can persist real test bookings independently. It does not implement public domain routing, central account/entitlement routing, native backup and restore, or production deployment. The normal WINTERFELL application still uses its existing shared-database configuration.

The same rehearsal includes a fixed read-only demo site registry. With both slots simultaneously published, `coral-demo` and `marigold-demo` select only the preconfigured local catalog for that site. Disabled, absent and noncanonical keys have no destination. The registry is not wired into any web host, application request path, account subsystem or billing system. Two test bookings still complete through their distinct backends afterward.

The rehearsal also stops the one Coral demo API started by the script, without stopping PostgreSQL or the Marigold API. Coral reports unavailable instead of reading the other business's catalog. Marigold still returns its authenticated booking and a known unbooked public slot. After restart on the original address and database, Coral returns the exact confirmed booking and its own known slot again. This verifies local process isolation and recovery, not automatic failover, database outage recovery, or a backup restore.

The outage check now also confirms a **new** appointment for Marigold's spare slot while Coral is stopped. The ordinary Marigold customer and staff histories both show exactly its two bookings, and its newly booked slot is no longer offered publicly. When Coral restarts, it still has only its exact original booking and its own remaining public slot. This is disposable proof of independent API operations during one process outage, not a production availability commitment.

### Single-database connection outage

The fixed-instance rehearsal also blocks connections to the disposable Coral database and terminates only its existing database sessions. Both HTTP processes and the PostgreSQL cluster remain running. Coral stays live at `/healthz`, but its readiness reports `503 DATABASE_UNAVAILABLE` and its configured public catalog route reports unavailable without trying Marigold. Marigold keeps a pre-existing PostgreSQL connection, publishes its own spare slot to customers and confirms a new appointment during the outage. Restoring Coral connectivity brings back readiness, exact booking history and the still-unbooked spare slot without restarting its HTTP process.

For parallel local runs, set `--pg-port` to a free unprivileged loopback port; the script still initializes and owns a fresh cluster, never an existing database. This exercise is not a full cluster loss or native portable restore. The native restore gate remains open until compatible `pg_dump` and `pg_restore` tooling is available and a separate-cluster restore with scoped runtime roles, recovered schema and data, and an unaffected neighboring business is verified.

The same-cluster snapshot rehearsal verifies the source is actually idle, not
just that its HTTP process has stopped. With a separate Coral session still
connected, PostgreSQL refuses the copy and leaves no recovery database. Both
existing sessions and Marigold's confirmed bookings survive. After the Coral
session closes, the same copy succeeds and the usual recovery checks run.
This exercises PostgreSQL template-copy safety, not a native portable backup.

### Separate-cluster offline physical recovery

Run `python scripts/verify-demo-database-routing.py --pg-bin <postgres-bin> --pg-port <free-loopback-port> --offline-cluster-copy`
with the pinned backend dependencies. The script creates independent Coral
and Marigold clusters in private temporary storage, using the same installed
PostgreSQL binaries. It records a real synthetic booking in each, cleanly
stops Coral, copies its stopped data directory, and starts the copy at a
different loopback port with the original Coral process still stopped. The
copy contains only Coral's operational database, preserves its restricted
runtime role, and returns its original booking history and spare slot through
a fresh API. Marigold keeps its original PostgreSQL session and completes a
new booking during Coral's outage.

This is a same-version, offline physical copy of disposable local storage,
not an online or encrypted backup, WAL recovery, a portable logical restore,
or a production failover procedure. The rehearsal deletes its temporary data
at exit. The native portable backup gate still requires compatible
`pg_dump`/`pg_restore` and separately verified production controls.

### Portable recovery prerequisites

Before a separate logical recovery drill, run
`python scripts/check-logical-recovery-tools.py --expected-major 17 --pg-bin <trusted-client-directory>`.
This checks only the advertised versions of `pg_dump`, `pg_restore`, and
`psql`, without connecting to a database or forwarding connection settings.
Use a trusted client distribution; a version response does not prove binary
integrity. The local PostgreSQL 17.12 server package failed this check
because all three clients were missing. Passing the check elsewhere still
does not prove backup, restore, encryption, or tenant isolation.

### Verified separate-cluster logical recovery

On December 12, `scripts/rehearse-portable-tenant-recovery.sh` used
verified PostgreSQL 17.12 clients to restore one synthetic operational
database into a fresh independent loopback cluster. With the original
shut down, scoped booking, queue and catalog responses matched. The
neighbor kept its records and confirmed a new appointment. Schema replay
and restricted destination runtime checks passed. Temporary archives
and clusters were removed. See the
[local recovery receipt](phase-1-portable-recovery-rehearsal.md).
Production routing, encrypted off-host retention and real tenant
recovery remain open.
