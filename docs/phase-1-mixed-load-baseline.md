# Phase 1 mixed-load baseline

Synthetic data on a dedicated loopback test API at port 8190 and the disposable
PostgreSQL database `smartqueue_test`. Run the isolated API launcher with
`SMARTQUEUE_ENV=test`, its own synthetic OTP and secret, and that exact database.
Never run against a development, shared, or production API. Run
`scripts/measure-local-phase1.mjs` using Node 24 with
`WINTERFELL_BENCH_DISPOSABLE_TEST=yes` and the launcher’s synthetic OTP in
`SMARTQUEUE_MOCK_OTP_CODE`. Fixture preparation is excluded from timing.

One measurement makes 100 simultaneous HTTP requests across two synthetic
businesses: 60 catalog reads, 20 staff queue reads, 20 distinct appointment
writes across eight customer accounts. Status or transport errors outside
expectations count as errors. Latencies are end-to-end client elapsed time,
including queuing and serialization. Booking tokens are checked per business. Receipts also require a valid
booking identifier, which may not repeat across any of the measured
writes. A duplicate identifier or duplicate per-business token fails the
run even if the HTTP statuses and reported slots match.
The catalog warm-up response is checked separately: the catalog
must return a fixture slot for each of the two newly seeded businesses
and no other rows. A failed warm-up ends the script before the timed
workload rather than reporting it as a valid mixed-load result.
During measurement, a successful read must contain a list of slots or
queued bookings scoped to the requested synthetic business. The catalog
must not duplicate slots or include slots outside the seeded fixture.
Serial catalog reads run before booking attempts and must include all
published fixtures. During a burst, slots targeted by a parallel booking
may disappear; slots untouched by the workload must remain visible.
An empty staff queue remains valid. A malformed or mismatched list counts
as an unexpected result and stays in the attempted-request percentiles.

Diagnostic client phases separately report time to response headers and
time from headers through receiving and decoding the JSON body. Sample
counts are reported per phase: a transport failure has neither
observation and a body failure may still have header timing. These
percentiles must not be subtracted from each other or treated as pure
server, admission, database, network, or JSON parse duration. The main
end-to-end percentiles still cover every attempt.

| Local run | Unexpected errors | Read p95 | Booking p95 | Confirmed / duplicate tokens |
|---|---:|---:|---:|---:|
| `e2f8cdc` reference API | 99/100; all 99 hit the 15 s client timeout | timeout-capped | timeout-capped | 0 / no successful writes to assess |
| Same reference API with bounded database admission | 0/100 | 657.2 ms | 1,130.7 ms | 20 / 0 |
| Integrated local checkpoint `8a46565` | 0/100 | 691.2 ms | 1,075.6 ms | 20 / 0 |

The experiment preserved the default database pool and bounded admitted API
requests to eight per process, with at most 128 waiting and a bounded wait.
This leaves capacity for short ready checks and background workers and avoids
saturating the synchronous worker pool with database checkout waits. Overload
receives a retryable 503 rather than an unbounded queue. The first run counted
HTTP responses, not proof that none of the timed-out writes ever committed.

Both latency targets (500 ms reads, 1 s bookings) remained unmet in the fixed
local run. One synthetic run is not production throughput, a percentile
guarantee, or proof of meeting the long-run error-rate target. Repeat on the
final integrated revision and measure 500+ users, realistic traffic,
outage/reconnect, and contention separately as specified in the registry.

The integrated run used the same synthetic request mix and an isolated database
migrated through 0036, with no schema drift. The application was verified ready
at `/readyz` before the measured run. The read target still misses by 191.2 ms
and the booking target by 75.6 ms; do not treat this as a production sign-off.
The full backend suite at earlier integrated checkpoint `38cb4d5` passed 205
tests, skipped 20 optional environment-dependent cases, and had no failures.
The cover-publication migration and focused tests were checked separately at
`8b29651`.


### Route breakdown at `f5b0ef8`

Same local workload, fresh isolated database, no change to admission or
security settings. Each completed run confirmed 20 unique bookings with zero
unexpected responses. The benchmark now separates the two read routes.

| Run | Catalog p95 | Staff queue p95 | All reads p95 | Booking p95 |
|---|---:|---:|---:|---:|
| 1 | 696.0 ms | 757.2 ms | 752.5 ms | 1090.3 ms |
| 2 | 552.7 ms | 635.7 ms | 624.7 ms | 938.0 ms |

A third replay on the same API did not reach the timed workload: the normal
registration limiter returned 429 during fixture setup. Use a fresh isolated
test instance for further repetitions; do not relax the limiter. Both read
routes missed the target in both runs. The staff queue had higher p95 in each
run; the combined test measures end-to-end latency and does not yet isolate
handler cost from time spent waiting in the shared request queue.


### Batched reservation board at `f23a73a`

A PostgreSQL acceptance test verifies an eight-booking staff page uses no more
than 13 SELECT statements and keeps ordering and private-field redaction.
All 16 focused PostgreSQL tests passed, as did Ruff and mypy.

| Run | Catalog p95 | Staff queue p95 | All reads p95 | Booking p95 |
|---|---:|---:|---:|---:|
| 1 | 743.5 ms | 802.4 ms | 795.1 ms | 1140.2 ms |
| 2 | 546.4 ms | 599.6 ms | 585.2 ms | 872.9 ms |

Each run had zero unexpected responses and 20 unique bookings. End-to-end
latency varied in both directions compared with the previous runs; a speedup
or target acceptance is not established. The database-query test uses a
populated board; the mixed benchmark starts without checked-in appointments.
Separate request admission wait from handler time and include populated
boards when measuring the next increment.


### Admission wait investigation

At `c2668c2` (same app code as `f23a73a`), temporary loopback-only
instrumentation timed the existing admission semaphore without changing its
behavior. One 100-request run succeeded with 20 unique bookings and no errors.

| Route | Requests | Admission wait p50 | Admission wait p95 | End-to-end p95 |
|---|---:|---:|---:|---:|
| Catalog | 60 | 345.8 ms | 511.0 ms | 723.8 ms |
| Staff board | 20 | 415.0 ms | 594.8 ms | 783.5 ms |
| Booking | 20 | 701.9 ms | 867.5 ms | 1122.0 ms |

Both read routes exceeded the target before handler execution at p95. These
are separate percentiles, so their difference is not a handler-time percentile.
A fresh isolated experiment admitting 12 instead of 8 measured combined read
p95 of 842.4 / 650.4 ms and booking p95 of 1175.7 / 974.1 ms in two
100-request trials (zero errors and 20 unique bookings per run). It did not
beat the earlier comparable eight-admission runs and was not adopted.


A second experiment kept eight active admissions and the same 15-connection
maximum, holding eight rather than five connections in the pool. Read p95
was 736.4 / 607.9 ms and booking p95 was 1028.9 / 912.6 ms; zero errors
and 20 unique bookings each. The results were mixed against the comparable
baseline, so the connection settings also remain unchanged.

### Integrated checkpoint `f7090d8`: acceptance rerun

The unchanged 100-request harness ran once with Node 24.24.0 against a fresh
loopback test API and disposable PostgreSQL migrated through
`0070_public_branch_address`. Readiness passed, and Alembic found no schema
drift. The run produced zero unexpected responses and 20 confirmed bookings
with zero duplicate tokens. No admission, pool, rate-limit or security setting
was changed.

| Elapsed | Catalog p95 | Staff queue p95 | All reads p95 | Booking p95 |
|---:|---:|---:|---:|---:|
| 1771 ms | 1127.4 ms | 1232.6 ms | 1198.6 ms | 1721.1 ms |

This cloud development machine was also used by independent test workers during
the batch. Both latency acceptance targets remain unmet (500 ms reads and
1000 ms bookings). This single synthetic run does not establish a regression,
production throughput, or a long-run error guarantee; repeat on an otherwise
idle, representative host before interpreting changes across revisions.

### Integrated checkpoint `aa4d71e`: isolated repeatability rerun

The same unchanged 100-request script ran twice against freshly initialized
loopback API processes and separate disposable PostgreSQL 17.12 data
directories (Node 24.24.0, the same ports reused after shutdown). Each
instance passed `/readyz`; both Alembic schema-drift checks passed after
migration. No admission, pool, rate-limit, locking or security settings changed.

| Run | Elapsed | Catalog p95 | Staff queue p95 | All reads p95 | Booking p95 | Unexpected / confirmed / duplicate tokens |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 1,623 ms | 1,018.1 ms | 1,128.4 ms | 1,097.6 ms | 1,545.6 ms | 0 / 20 / 0 |
| 2 | 1,747 ms | 1,122.7 ms | 1,221.6 ms | 1,196.7 ms | 1,661.8 ms | 0 / 20 / 0 |

The project's other builds and test jobs had finished before measurement.
The local host exposed nine CPUs; its one-minute load average just before
the runs was 1.62 and 1.50, respectively. Load average is not CPU
utilization or evidence of a dedicated host. Both repeats exceeded the
500 ms read and 1,000 ms booking targets. These are bounded synthetic cloud
measurements, not a controlled across-revision comparison, production
capacity, or performance acceptance.

### Mixed-load receipt accounting

The harness now counts a booking as confirmed only when a successful
response contains a confirmed receipt with the requested tenant and slot
and a positive safe-integer token. An invalid receipt counts as an
unexpected result, not proof that no write committed, and its attempt
still contributes to latency statistics. Offline fixtures verify this
accounting. No load was generated, and the request mix and latency
targets are unchanged.

### Integrated checkpoint `523232c`: receipt-validated reruns

Two runs used separately created, migrated disposable PostgreSQL 17.12
clusters, fresh localhost APIs, and Node 24.24.0. Both API readiness and
schema-drift checks passed. The request mix, normal admission policy and
latency targets were unchanged. Other batch builds and checks finished
before measurement. The one-minute load averages at API readiness
were 2.40 and 1.94, not evidence of a dedicated host.

| Run | All reads p95 | Booking p95 | Unexpected / confirmed / invalid receipts / duplicate tokens |
|---|---:|---:|---:|
| 1 | 1,457.3 ms | 2,189.6 ms | 0 / 20 / 0 / 0 |
| 2 | 1,284.2 ms | 1,844.2 ms | 0 / 20 / 0 / 0 |

Both runs exceeded the 500 ms read and 1,000 ms booking targets. Neither
a speedup nor a controlled across-revision regression is established
by these local observations. Both disposable processes and databases
were stopped after use; no production traffic was sent.

### Diagnostic comparison protocol (planned, not measured)

Use the same isolated 100-request synthetic profile for baseline and candidate
runs. Correlate client and server durations using an opaque, run-local attempt
index, not timestamps from different clocks. Keep only that index, route class
(catalog, staff board, or booking), outcome class, numeric durations and SQL
counts in diagnostic evidence. Do not record request paths containing IDs,
payloads, response bodies, SQL text or parameters, credentials, or customer
details. Use monotonic clocks and include sample counts for each route, outcome
and phase.

| Phase | Boundary and interpretation |
|---|---|
| Admission wait | Server duration from starting the existing admission wait to permit acquisition, rejection or timeout. It excludes time before that marker (such as socket or proxy queues). Only label an ingress wait if paired ingress and admission-start markers actually observe it. |
| Admitted app to headers | From permit acquisition to the app's first response-start event. Includes work within this window such as dispatch, handler work, DB access and response preparation; it does not measure when headers reached the client. An admission rejection has no admitted-app duration. |
| DB acquisition | For each observed acquisition, time from requesting a connection until it is returned, or until the acquisition fails. Can include pool wait, connect/setup and pre-ping; do not label it pure pool wait. Record acquisition count as well as duration. |
| Cumulative SQL execution | Sum of observed driver-execution intervals for the request plus count, not per-request critical-path time. This does not isolate lock waits, and where operations overlap or pre-ping is observed by both probes these totals are not additive. |
| Client to headers / body | Client start to headers received, then headers received to body completion (including JSON decoding). These are client observations, not server phases. Missing headers/body, failed decoding and transport errors must remain distinct; do not fill absent durations with zero. |

Validate the diagnostic join before using it: numbers must be finite and
non-negative, there must be at most one client record and one server summary per
attempt index, and matched records must agree on route class. Keep unmatched
attempts in the end-to-end report and disclose phase coverage; do not turn a
missing observation into a fast sample. For any per-request residual, first
join the same attempt and subtract only verified, non-overlapping intervals
within the enclosing elapsed time, then summarize those residuals. A residual
without direct markers remains unattributed. Never subtract p95 values:
different requests can supply each phase's p95, even in the same run.

Before comparing, check readiness, schema and fixture warm-up on freshly
seeded disposable clusters. On the same otherwise idle host, repeat baseline
and candidate in alternating order with the same client/runtime, schema and
seed, warm-up, request mix and concurrency, admission, pool, rate limits and
instrumentation; change only the candidate factor. If measuring instrumentation
overhead, do that as a separate same-revision on/off comparison. Keep the
60/20/20 attempt counts and report unexpected outcomes, valid confirmed receipts
and duplicate checks alongside every run. A run with fixture failure or an
invalid join cannot support a phase comparison; neither successful-only latency
nor a faster run with failed bookings establishes a speedup.

This profile represents a bounded burst against two synthetic businesses, not
steady traffic or a populated staff board. Production-like connection paths,
larger mixed workloads, realistic occupancy and contention, and outage/reconnect
behavior require separate evidence. This protocol adds no measurements or
performance acceptance.

### December 12: first isolated stage breakdown at `7480ea23`

The same cloud computer ran instrumented → control → instrumented, one
fresh loopback PostgreSQL 17.12 database and one Uvicorn worker per run.
Every run passed API readiness, the migration/schema check, and fixture
warm-up. The profile remained 60 catalog reads, 20 staff queue reads
and 20 booking attempts started together; existing admission (8 live
permits), pool, timeout, and rate-limit settings were not changed. The
launcher stopped the local API and database before returning each
redacted summary. This is not a representative deployment or a
controlled comparison with a previous code revision.

| Run | Read p95 | Booking p95 | Matched bookings | Unexpected or duplicate results |
| --- | ---: | ---: | ---: | ---: |
| Instrumented 1 | 1,033.4 ms | 1,533.5 ms | 20/20 | 0 |
| Same-revision control (flags off) | 891.8 ms | 1,326.8 ms | 20/20 | 0 |
| Instrumented 2 | 900.5 ms | 1,342.9 ms | 20/20 | 0 |

| Route | Admission p95 | App to headers p95 | DB acquisition p95 | SQL execution p95 |
| --- | ---: | ---: | ---: | ---: |
| Catalog (60 attempts per run) | 697.6–801.6 ms | 143.4–158.3 ms | 19.7–39.2 ms | 73.5–74.9 ms |
| Staff queue (20) | 844.0–937.4 ms | 68.6–87.9 ms | 16.9–22.5 ms | 32.7–41.0 ms |
| Booking (20) | 1,159.1–1,334.8 ms | 315.9–354.9 ms | 8.1–10.0 ms | 275.4–331.5 ms |

There were no missing or invalid stage observations on any measured
route. Client response body and JSON p95 were 3.5–6.6 ms across combined
reads and 1.8–3.0 ms for bookings in the instrumented runs. Admission
waiting was the largest measured stage on all three routes; observed
database checkout (including connection and pre-ping work) was much
smaller. SQL occupied a material part of booking processing, but these
aggregates cannot identify a query, distinguish SQL execution from lock
waits or wire time, or explain all time before API admission. App and DB
figures overlap; the percentiles are not additive. One flags-off
comparison does not establish instrumentation overhead.

Both targets remain open. The next local diagnostic is to isolate the
routes under low concurrency before repeating the mixed burst, and
check which booking database operations hold an admission permit for
the longest time. Keep booking integrity and overload backpressure
unchanged. Do not infer that simply raising the permit count will
improve a populated or deployed workload.

#### Route-serial versus mixed checks

Keep the existing mixed burst as the acceptance profile. It builds jobs in
catalog → staff queue → booking order for each tenant, then starts them
without waiting between routes; this is not a synchronized start or a
guarantee of which request reaches admission first. The diagnostic alternative
runs the same 60/20/20 attempts one at a time, with a completion barrier
between route blocks and both read blocks before booking. Start each run
with fresh, equivalently seeded fixtures and the same warm-up. Compare, for
example, serial (catalog then queue) → mixed → mixed → serial (queue then
catalog), and reverse which mode starts on the next repeat. Keep booking
last in both serial variants. Do not reuse slots already consumed by a
prior run or silently shuffle the mixed launch order.

Serial reads cannot observe changes from measured booking writes. Mixed
reads may see different committed snapshots and response sizes as slots
are consumed or queue rows appear; connection/cache warming and overlapping
admission and writes also differ. Record route counts, redacted response
row-count summaries and receipt integrity by profile. Treat differences
as diagnostics of the two workload conditions, not causal estimates of code
speedup, admission cost or SQL cost. Continue to compare matched elapsed
intervals within an attempt, never differences of route or stage percentiles.

### December 12: route-serial versus mixed burst, `ce13e813`

Used the same cloud host, one loopback Uvicorn worker, instrumented
response timings, and equivalent fresh PostgreSQL 17.12 fixtures
and warm-up each time. Mode order was serial → burst → burst → serial.
Serial ran one request at a time in fixed catalog, staff queue, booking
order; each burst kept the existing mixed 100-request schedule. These
were diagnostic conditions, not a single-factor causal comparison
or representative release acceptance. No admission, pool, rate-limit
or correctness settings changed.

| Run order | Profile | Read p95 | Booking p95 | Matched bookings | Unexpected or duplicate results |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | Serial | 34.0 ms | 58.0 ms | 20/20 | 0 |
| 2 | Burst | 1,398.0 ms | 1,947.1 ms | 20/20 | 0 |
| 3 | Burst | 1,302.7 ms | 1,735.3 ms | 20/20 | 0 |
| 4 | Serial | 22.4 ms | 45.8 ms | 20/20 | 0 |

| Route | Serial admission / app p95 | Burst admission / app p95 |
| --- | ---: | ---: |
| Catalog | 0–0.1 / 19.8–28.4 ms | 1,024.2–1,134.7 / 179.5–200.7 ms |
| Staff queue | 0 / 10.2–21.1 ms | 1,174.7–1,302.7 / 90.7–123.7 ms |
| Booking | 0.1 / 42.3–52.3 ms | 1,520.7–1,694.9 / 272.3–350.0 ms |

Booking DB-acquisition p95 was 0.8–2.3 ms serial and 8.1–15.1 ms
burst. Booking cumulative driver SQL p95 was 17.5–25.3 ms serial and
250.7–318.8 ms burst. All 400 attempts had complete, valid stage
observations. Results passed readiness, migration drift, fixture
and receipt checks, and the runner stopped each disposable stack.

The mixed burst still misses both latency targets. API admission was
the largest observed wait in each burst, and booking work under the
permit, including SQL, also took longer in the burst condition.
Driver timing does not identify which query, lock, or CPU work is
responsible. Instrument tenant-row acquisition and the protected
transaction through commit next using the [booking latency map](phase-1-booking-latency-map.md).
Compare like-for-like burst candidates before making any change to
concurrency or claiming a speedup.

### December 12: tenant acquisition and protected booking work, `2ac27760`

Five fresh loopback PostgreSQL 17.12 trials used the same revision,
one Uvicorn worker and the existing 100-attempt, two-tenant synthetic
fixture. The uninstrumented burst was a same-revision sanity check,
not sufficient to quantify instrumentation overhead. Every trial
matched 20 unique confirmed bookings, with no unexpected results,
invalid receipts or duplicate tokens. Both new durations were valid
for all 80 measured new bookings and absent on read routes; ordinary
stage observations also had complete coverage on all instrumented routes.
One serial launch stopped before workload when a local port could not
be rebound; it was not counted. Rebinding with the existing teardown
socket option and separate free-port verification let the repeat finish.

| Run | Profile | Read p95 (ms) | Booking p95 (ms) | Booking admission p95 (ms) | Tenant acquisition p95 (ms) | Lock return through commit p95 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Serial | 20.8 | 47.4 | 0.0 | 2.6 | 34.2 |
| 2 | Burst | 1269.5 | 1771.2 | 1529.5 | 130.1 | 59.7 |
| 3 | Burst (timings off) | 1121.8 | 1598.8 | Not measured | Not measured | Not measured |
| 4 | Burst | 1179.4 | 1621.0 | 1404.3 | 121.0 | 46.7 |
| 5 | Serial | 31.0 | 80.6 | 0.0 | 5.0 | 51.2 |

Tenant acquisition includes the database round trip, not just lock
wait. Time after the lock includes locked validation, writes, receipt
construction and commit acknowledgment; it is not the exact database
lock-held duration. The timings are emitted only for committed new
bookings and never on exact replays or errors. They overlap the app/SQL
timings and are not additive. In both measured bursts, tenant acquisition
was substantially higher than in either serial run, while the
post-acquisition ranges overlapped. API admission remained the largest
observed delay and both burst targets still missed, including the
uninstrumented control. No behavior, tenant/account locking or pool and
admission settings were changed. This is not a speedup or a causal
allocation of the tail.

Next, hold the read mix, fixture size, booking count and unique actors
fixed and compare bursts with bookings spread across tenants versus
concentrated in one tenant. Reverse which tenant receives the
concentrated traffic on repeat, and keep exact receipts and no
duplicates as hard controls. This can test tenant concentration
without removing a lock or mixing in repeat-account contention.

### December 12 extra run: controlled tenant concentration, `6221cfaa`

Five instrumented 100-attempt bursts alternated spread between the two
single-tenant mirrors. Each run started with fresh equivalent two-tenant
fixtures, locked the same logical slot-time and actor ordinals, and sent
the same route order and counts: 60 catalog, 20 staff queue and 20 booking
requests. Both tenants published 20 identically spaced slots each. The
20 unique booking accounts include two synthetic owners at fixed ordinals,
also used on staff reads. Owner booking requests used the normal self
route without staff scope, and the signup limit was unchanged. The layout
mode is opt-in and does not replace the original acceptance fixture.

All five bursts matched 20 receipts each with zero invalid or duplicate
bookings and no unexpected errors. All timing series were complete.
Every catalog response returned 20 rows and queue responses returned
zero; the queue therefore was not a populated-board test. Matching
response counts do not establish identical contents or server work. Read
order on the wire, database scheduling, warmed pages, and growing provider
appointment state may still differ. No application limits changed.

| Run | Booking layout | Read p95 (ms) | Booking p95 (ms) | Tenant acquisition p50 / p95 (ms) | Lock return through commit p95 (ms) | Booking admission p95 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | spread | 1308.6 | 1829.7 | 79.1 / 284.2 | 49.5 | 1636.6 |
| 2 | concentrated-first | 1168.7 | 1772.2 | 173.6 / 211.5 | 42.9 | 1468.3 |
| 3 | spread | 1076.5 | 1542.7 | 66.8 / 263.6 | 46.5 | 1354.0 |
| 4 | concentrated-second | 1349.5 | 2124.0 | 140.5 / 497.6 | 72.5 | 1725.5 |
| 5 | spread | 973.5 | 1399.1 | 67.6 / 242.7 | 41.0 | 1217.7 |

Median tenant acquisition was 67–79 ms across spread and 141–174 ms
concentrated, but acquisition p95 was lower for one mirror and higher
for the other; there was no consistent tail improvement from changing
layout. Admission remained the largest measured delay in all runs.
The layout diagnostic still misses both end-to-end targets and does not
attribute the tail to a single lock. Next, evaluate whether reducing
redundant receipt projection work inside the protected booking
transaction improves the original workload without changing receipt
semantics, locking, or admission. Use matched baseline/candidate trials
and leave the candidate unmerged if the improvement is not repeatable.

On fresh PostgreSQL, three distinct customers racing for one published
slot also produced one confirmation, token and event. The winner's
exact retry returned the same receipt; neither rejection consumed a
token. This is separate from the workload's deliberately distinct slots.

### December 12 extra run: receipt projection candidate not merged

Baseline `a7892b8`, isolated candidate `a2b0c12b`. The candidate
reused the already tenant-scoped locked slot and did not query anew
whether its own just-flushed confirmed booking occupied it. The fresh
provider forecast, authoritative checks, receipt fields, existing
locks and commit order were unchanged. This removes two redundant
receipt-only queries by source inspection; it does not change the
original read path, schedule rules, or acceptance controls.

Nine PostgreSQL-backed checks passed on each version, including the
new fixed-clock overrun/deadline receipt regression and dependent
privacy against exact replay. Also checked one-winner slot contention,
stable replay/conflict, waitlist, closures and cross-tenant overlap.
Both versions used byte-identical test harness code, fresh disposable
PostgreSQL 17.12, one local API worker, and the original synthetic mix.
Run order was AB / BA / AB / BA, then a serial AB check. Each run matched
20 unique booking receipts with zero errors, duplicates or missing timing
samples. Differences between p95s here compare corresponding aggregates
between variants, not nested stages within one request.

| Run | Version | Profile | Read p95 (ms) | Booking p95 (ms) | Locked through commit p95 (ms) | Booking admission p95 (ms) |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 1 | baseline | Burst | 1064.5 | 1531.4 | 42.5 | 1339.9 |
| 2 | candidate | Burst | 1426.3 | 1905.3 | 62.9 | 1702.5 |
| 3 | candidate | Burst | 1142.5 | 1614.0 | 48.3 | 1373.0 |
| 4 | baseline | Burst | 1250.2 | 1727.8 | 58.0 | 1525.1 |
| 5 | baseline | Burst | 1034.2 | 1486.6 | 44.3 | 1287.3 |
| 6 | candidate | Burst | 1190.5 | 1749.9 | 61.0 | 1503.1 |
| 7 | candidate | Burst | 1068.0 | 1483.6 | 47.2 | 1274.9 |
| 8 | baseline | Burst | 1196.0 | 1847.1 | 78.9 | 1618.6 |
| 9 | baseline | Serial | 20.4 | 29.7 | 20.1 | 0.0 |
| 10 | candidate | Serial | 23.3 | 35.6 | 25.7 | 0.1 |

Before running, the incremental merge gate required the same direction
in at least three of four burst pairs and a median protected-phase p95
gain of at least 5 ms, 10 percent and the range across baseline repeats,
with no material end-to-end regression. The protected phase only
improved in two pairs, and the median paired gain was negative
(-3.5 ms; required gain in this set: 36.4 ms). End-to-end read and
booking p95 split two better and two worse; the one serial sanity pair
did not show improvement either. This is insufficient to establish
repeatable benefit or causally assign the regression.

Only the independent receipt regression tests and evidence were
retained. The performance candidate stayed isolated. Admission
remains the largest measured burst delay; the read/booking targets
remain open. Avoid changing admission or weakening booking safeguards
to force a pass.
