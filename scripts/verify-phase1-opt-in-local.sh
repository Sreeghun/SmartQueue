#!/usr/bin/env bash
# Run the local, synthetic checks that intentionally skip in the default suite.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
python_bin=${WINTERFELL_BACKEND_PYTHON:-python}
export TEST_DATABASE_URL MFA_TEST_DATABASE_URL
"$python_bin" - <<'PY'
import os

from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

contracts = {
    "TEST_DATABASE_URL": ("smartqueue_test", None),
    "MFA_TEST_DATABASE_URL": ("winterfell_privileged_mfa_test", 55463),
}
for name, (database, port) in contracts.items():
    raw = os.environ.get(name)
    if not raw:
        raise SystemExit(f"{name} must point to an already migrated disposable local PostgreSQL database.")
    try:
        url = make_url(raw)
    except (ArgumentError, ValueError):
        raise SystemExit(f"Invalid PostgreSQL URL in {name}. Check its format.") from None
    if (url.drivername != "postgresql+psycopg" or url.host != "127.0.0.1"
            or url.database != database or url.query or not 1 <= (url.port or 0) <= 65535
            or (port is not None and url.port != port)):
        raise SystemExit(f"Refusing to run against the database configured in {name}.")
    if name == "TEST_DATABASE_URL" and url.port == 55463:
        raise SystemExit("Use a separate local PostgreSQL instance for waitlist acceptance.")
PY
cd "$root/backend"
"$python_bin" -m pytest -q tests/test_business_verification.py tests/test_privileged_mfa_postgres.py \
  tests/test_privileged_mfa_enrollment.py tests/test_privileged_mfa_backup_store.py
SMARTQUEUE_TEST_WAITLIST_LIFESPAN=1 "$python_bin" -m pytest -q tests/test_waitlist_reoffer_lifespan.py
