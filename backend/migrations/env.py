import os

from alembic import context
from sqlalchemy import create_engine, pool
from sqlalchemy.engine import make_url

from app import appointment_queue_policy  # noqa: F401  # Register isolated policy table.
from app import branch_travel_policy  # noqa: F401  # Register directed branch travel table.
from app import privileged_mfa_backup_store, privileged_mfa_challenges, privileged_mfa_store  # noqa: F401  # Register isolated MFA Core tables.
from app import privileged_mfa_recovery_proofs  # noqa: F401  # Register test recovery proof table.
from app import business_verification  # noqa: F401  # Register private verification intake.
from app import schedule_disruptions  # noqa: F401  # Register private disruption records.
from app import auto_walk_in  # noqa: F401  # Register automatic walk-in policies.
from app import rating_disputes  # noqa: F401  # Register test-only rating dispute records.
from app.models import Base

value = os.environ.get("DATABASE_URL", "")
if not value or make_url(value).drivername != "postgresql+psycopg":
    raise RuntimeError("DATABASE_URL must use postgresql+psycopg.")

if context.is_offline_mode():
    context.configure(url=value, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(value, poolclass=pool.NullPool, hide_parameters=True)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=Base.metadata)
        with context.begin_transaction():
            context.run_migrations()
