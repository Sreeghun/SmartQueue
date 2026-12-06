# Local development services

Run from the repository root with Docker and the Compose plugin. Set
`SMARTQUEUE_LOCAL_DB_PASSWORD` in your shell, or use `--env-file` with a local
file based on [.env.example](.env.example). Keep generated credentials out of Git.

```sh
docker compose -f infrastructure/compose.yaml config --quiet
docker compose -f infrastructure/compose.yaml up -d --wait
docker compose -f infrastructure/compose.yaml ps
```

Set `DATABASE_URL` to
`postgresql+psycopg://smartqueue:<url-encoded-local-password>@127.0.0.1:5432/smartqueue`
and `TEST_DATABASE_URL` to the same URL ending in `/smartqueue_test`. Update the
DSN port if you set `SMARTQUEUE_POSTGRES_PORT`. Compose creates the two databases
on first startup of a new PostgreSQL volume. Keep tests pointed at a disposable
test database. Redis listens at `redis://127.0.0.1:6379/0` by default and keeps no
durable data. Stop services with `docker compose -f infrastructure/compose.yaml stop`.

The Compose setup pins PostgreSQL 17 and Redis 7.4. A disposable native PostgreSQL 18.6 instance also passed the M1 backend checks on Windows. Without Compose, use an isolated local PostgreSQL instance and create `smartqueue` and
`smartqueue_test` owned by a development-only login. Set the two DSNs for that
installation. Use a loopback Redis instance from a supported Linux or WSL
environment when available. M1 authentication and migrations can run with
PostgreSQL alone.

The CI workflow uses a disposable database for the migration up, down, and up cycle and runs the backend tests with an explicit test DSN and `SMARTQUEUE_ENV=test`. CI credentials and mock OTP values are scoped to each runner. The Compose file passed CLI configuration validation. Container startup, Redis runtime, and hosted CI runs remain unverified. Hosting, monitoring, backups and deployment are separate milestones.
