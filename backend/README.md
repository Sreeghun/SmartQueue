# Backend foundation

Use Python 3.13 and install dependencies in a project-local virtual environment from `requirements.lock`.
Set `DATABASE_URL` to a `postgresql+psycopg://` DSN supplied by your development environment,
and set `SMARTQUEUE_SECRET` to a unique, randomly generated value of at least 32 characters.
Store these values outside version control. Rotating the secret invalidates existing session tokens
and changes the mock identity digests, so use a stable secret for an isolated local database.

```console
python -m pip install -r requirements.lock
python -m alembic upgrade head
python -m uvicorn app.main:app
```

The M1 registration and login routes support **mock OTP** for isolated local development. Set
`SMARTQUEUE_ENV=development` (or `test` for a test environment), `SMARTQUEUE_ENABLE_MOCK_OTP=true`,
and `SMARTQUEUE_MOCK_OTP_CODE` to a synthetic six-digit value. Use a local database with synthetic
users because the mock code grants access to any identity on that database.

`SMARTQUEUE_ENV` defaults to `production`. Startup fails if the value is unrecognized or if mock OTP
is enabled in production. With mock OTP disabled, OTP endpoints respond with 503 until an approved
delivery adapter is implemented.

`GET /healthz` checks the running process and `GET /readyz` queries the migrated user table.
`GET /openapi.json` shows the API routes implemented here. The shared M1 review contract also
covers later routes tracked on the task board. User contacts, session tokens and requester
addresses are stored only as scoped keyed digests.

To run integration tests, set `TEST_DATABASE_URL` to a dedicated disposable PostgreSQL database
with the same migration applied. These tests create synthetic rows.

```console
python -m pytest
python -m ruff check .
python -m mypy app
```
