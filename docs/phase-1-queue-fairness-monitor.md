# Staff queue wait monitor

The **Queue wait monitor** is a manual, read-only view on Queue command. Owners, managers and receptionists can select a queue for today's business-local date. Counter-only staff and unrelated tenants cannot use it.

The displayed count is limited to waiting tickets in the selected session. **Oldest ticket issued** refers to the original issuance, not continuous waiting. **Next ticket has waited** uses issuance only for a first-entry ticket. There is no post-rejoin waiting timestamp on the ticket: if the head rejoined, the monitor leaves the elapsed time unknown instead of substituting the original issue time.

Each snapshot includes the queue state and the server observation time. The panel hides readings after one minute until manual refresh, immediately on a failed refresh, and on staff scope changes. There is no added polling. The read uses a single bounded FIFO-ordered PostgreSQL snapshot and returns no ticket identifiers or credentials.

This is visibility only. No priority changes, new capacity allocations, appointment or token mutations, dispatch changes, or schema change are included. It does not implement starvation prevention.

Verification: PostgreSQL queue aging and existing live-queue suite (3 passing), no Alembic drift, Ruff, mypy, strict Next lint and build, and 2 Chrome tests (monitor and counter retry). The final dropdown label revision passed an additional monitor check. Browser fixtures use synthetic responses; PostgreSQL uses real disposable local storage.
