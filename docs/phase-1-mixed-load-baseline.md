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
including queuing and serialization. Booking tokens are checked per business.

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
