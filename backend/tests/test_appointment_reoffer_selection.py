"""Exercise the actual advisory SELECT on synthetic rows, without a PostgreSQL server.

The separate PostgreSQL offer tests cover transactions, locks and actual issuance.
"""
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import create_engine, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from app.appointment_reoffer_worker import BATCH_SIZE, due_reoffers


def test_due_selection_scope_status_and_cursor() -> None:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    now = datetime(2030, 1, 1, 12, tzinfo=UTC)
    def uid(n: int) -> str:
        return UUID(int=n).hex

    with engine.begin() as db:
        for ddl in (
            "CREATE TABLE tenants (id TEXT PRIMARY KEY, status TEXT)",
            "CREATE TABLE tenant_memberships (tenant_id TEXT, user_id TEXT, status TEXT, role TEXT)",
            "CREATE TABLE schedule_slots (id TEXT, tenant_id TEXT, service_id TEXT, starts_at DATETIME, published BOOLEAN, allocation TEXT)",
            "CREATE TABLE appointment_offers (id TEXT, tenant_id TEXT, slot_id TEXT, service_id TEXT, created_by TEXT, auto_reoffer BOOLEAN, status TEXT, expires_at DATETIME, created_at DATETIME)",
        ):
            db.execute(text(ddl))
        db.execute(text("INSERT INTO tenants VALUES (:id, :status)"), [
            {"id": uid(100), "status": "active"}, {"id": uid(101), "status": "suspended"}])
        db.execute(text("INSERT INTO tenant_memberships VALUES (:t, :u, :status, :role)"), [
            {"t": uid(100), "u": uid(200), "status": "active", "role": "owner"},
            {"t": uid(100), "u": uid(201), "status": "inactive", "role": "manager"},
            {"t": uid(100), "u": uid(202), "status": "active", "role": "receptionist"},
            {"t": uid(101), "u": uid(200), "status": "active", "role": "owner"}])
        def add(n: int, *, tenant: int = 100, actor: int = 200, status: str = "declined",
                opt: bool = True, expired: bool = True, future: bool = True,
                published: bool = True, slot: int | None = None, later: bool = False,
                too_old: bool = False) -> None:
            sid = uid(1000 + (slot if slot is not None else n))
            def dt(value: datetime) -> str:
                return value.replace(tzinfo=None).isoformat(sep=" ", timespec="microseconds")
            if slot is None:
                db.execute(text("INSERT INTO schedule_slots VALUES (:s,:t,:service,:start,:published,'appointment')"),
                           {"s": sid, "t": uid(tenant), "service": uid(300),
                            "start": dt(now + timedelta(hours=1 if future else -1)), "published": published})
            db.execute(text("INSERT INTO appointment_offers VALUES (:id,:t,:s,:service,:actor,:opt,:status,:expiry,:created)"),
                       {"id": uid(n), "t": uid(tenant), "s": sid, "service": uid(300), "actor": uid(actor),
                        "opt": opt, "status": status, "expiry": dt(now + timedelta(minutes=-15 if too_old else -1 if expired else 1)),
                        "created": dt(now - timedelta(minutes=5 if later else 20))})
        for i in range(1, 7):
            add(i, status="offered" if i == 2 else "declined")
        add(7, opt=False)
        add(8, status="offered", expired=False)
        add(9, status="accepted")
        add(10, status="revoked")
        add(11, tenant=101)
        add(12, actor=201)
        add(13, actor=202)
        add(14, future=False)
        add(15, published=False)
        add(16)
        add(17, slot=16, opt=False, later=True, status="offered", expired=False)
        add(18, too_old=True)
    with Session(engine) as db:
        page = list(db.execute(due_reoffers(now)))
        assert [row[0].int for row in page] == list(range(1, BATCH_SIZE + 1))
        tail = list(db.execute(due_reoffers(now, page[-1][0])))
        assert [row[0].int for row in tail] == [5, 6]
        assert all(row[1:] == (UUID(int=100), UUID(int=200)) for row in page + tail)
        assert list(db.execute(due_reoffers(now, tail[-1][0]))) == []
    assert "NOT (EXISTS" in str(due_reoffers(now).compile(dialect=postgresql.dialect()))
    engine.dispose()
