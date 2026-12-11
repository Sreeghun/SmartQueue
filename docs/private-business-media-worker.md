# Private local media worker

Intake is separate and remains opt-in. This bounded foreground job has no route
or background scheduler. It can only be invoked against a loopback disposable
smartqueue_test database, with explicit test settings and an explicit tenant ID:

    SMARTQUEUE_ENV=test
    SMARTQUEUE_ENABLE_PRIVATE_MEDIA_WORKER=true
    TEST_DATABASE_URL=<loopback smartqueue_test PostgreSQL DSN>
    SMARTQUEUE_MEDIA_QUARANTINE_DIR=<existing private input directory>
    SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR=<existing separate private output directory>
    SMARTQUEUE_MEDIA_CLAMD_PORT=<trusted isolated loopback clamd port>

Run python -m app.media_worker --tenant-id TENANT_UUID --max-jobs 1 from backend.
At most five jobs per invocation. Before connecting to the database, the CLI
requires a clean response to a fixed harmless control scan. A startup outage or
inconclusive response leaves jobs queued, with no processing reservation or
derivative. Restart explicitly after fixing the scanner. This probe does not
certify signatures or replace either real job scan; scanner failure after a
claim records a terminal failure for that claim only and stops the batch. A
healthy explicit restart can process unclaimed uploads; it does not retry the
failed claim or publish anything.

The scanner must run in its own restricted
local service with current signatures; never expose its port outside loopback.
Use the isolated image decoder worker setup and limits in
private-media-worker-adapters.md. No application credential other than the
constrained test database connection belongs in the worker process.

The worker atomically claims one previously unclaimed quarantined object inside
the selected active tenant, reserving up to 4 MiB of derivative space before any
read. All workers share a 256 MiB derivative budget through PostgreSQL. The
source is read as a bounded anchored snapshot and its SHA-256 must match the
intake receipt before any scanning or decoding. Both the original bytes and the
fresh PNG must pass the local scanner. The source remains unchanged. A derivative
goes into its separate private directory only after both verdicts and a second
lock-protected state and digest check. No original filename, payload, scanner
signature, stored digest or private file path appears in operator CLI summaries.

Processing receipts are tenant-bound and terminal states are ready, rejected
(malware), and failed (scanner unavailable, source integrity, image rejection,
or uncertain storage). Ready means a privately staged, scanned derivative; it
does not mean approved or public. Claimed or uncertain writes retain the full
reservation indefinitely pending an authorized reconciliation workflow. Do
not auto-retry or delete an uncertain job. Explicit moderation, authorized
private review/preview, deletion, retention and public derivative integration
are not implemented by this increment. No route serves any artifact.

Test using the disposable isolated DB. The real-scanner regression is opt-in via
SMARTQUEUE_TEST_REAL_MEDIA_SCANNER_PORT and an audited existing Pillow build.
An ordinary run with scanner or decoder absent does not imply malware detection
or image decoder acceptance.
