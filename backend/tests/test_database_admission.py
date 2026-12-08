import asyncio

from app.database_admission import DatabaseAdmission


def test_admission_bounds_queue_and_accepts_after_release() -> None:
    async def run() -> None:
        gate = DatabaseAdmission(active=1, waiting=1, timeout=0.05)
        assert await gate.acquire()
        waiting = asyncio.create_task(gate.acquire())
        await asyncio.sleep(0)
        assert gate.admitted == 2
        assert not await gate.acquire()
        gate.release()
        assert await waiting
        gate.release()
        assert gate.admitted == 0

    asyncio.run(run())


def test_admission_timeout_and_cancellation_do_not_leak_capacity() -> None:
    async def run() -> None:
        gate = DatabaseAdmission(active=1, waiting=2, timeout=0.01)
        assert await gate.acquire()
        assert not await gate.acquire()
        pending = asyncio.create_task(gate.acquire())
        await asyncio.sleep(0)
        pending.cancel()
        try:
            await pending
        except asyncio.CancelledError:
            pass
        assert gate.admitted == 1
        gate.release()
        assert await gate.acquire()
        gate.release()
        assert gate.admitted == 0

    asyncio.run(run())
