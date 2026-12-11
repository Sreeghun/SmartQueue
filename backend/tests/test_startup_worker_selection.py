"""Exercise real app startup task selection without a database or provider."""
import asyncio
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi import FastAPI

from app import appointment_reoffer_worker, main, mobile_push_worker, recurring


@pytest.mark.parametrize(
    ("environment", "push_enabled", "has_push_credential", "expected"),
    [
        (None, False, True, {"rolling_worker"}),
        ("production", False, True, {"rolling_worker"}),
        ("production", True, False, {"rolling_worker"}),
        ("production", True, True, {"rolling_worker", "mobile_push_worker"}),
        ("test", True, True, set()),
        ("development", False, False, {"rolling_worker", "reoffer_worker"}),
    ],
    ids=[
        "default-production", "copied-credential", "missing-credential",
        "configured-push", "testing-no-background-writes", "local-reoffer-opt-in",
    ],
)
def test_startup_requires_the_correct_worker_environment(
    monkeypatch: pytest.MonkeyPatch,
    environment: str | None,
    push_enabled: bool,
    has_push_credential: bool,
    expected: set[str],
) -> None:
    if environment is None:
        monkeypatch.delenv("SMARTQUEUE_ENV", raising=False)
    else:
        monkeypatch.setenv("SMARTQUEUE_ENV", environment)
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://127.0.0.1:1/smartqueue_test")
    monkeypatch.setenv("SMARTQUEUE_SECRET", uuid4().hex)
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOCK_OTP", "false")
    # Check default and explicit production with a copied local opt-in.
    monkeypatch.setenv("SMARTQUEUE_ENABLE_WAITLIST_REOFFER", "true")
    monkeypatch.setenv("SMARTQUEUE_ENABLE_MOBILE_PUSH", "true" if push_enabled else "false")
    if has_push_credential:
        monkeypatch.setenv("SMARTQUEUE_EXPO_PUSH_ACCESS_TOKEN", "synthetic-no-network")
    else:
        monkeypatch.delenv("SMARTQUEUE_EXPO_PUSH_ACCESS_TOKEN", raising=False)

    engine = SimpleNamespace(dispose=Mock())
    monkeypatch.setattr(main, "create_engine", lambda *args, **kwargs: engine)
    # Use the real selectors, but never run an actual sweep or send a push.
    monkeypatch.setattr(recurring, "refresh_due", Mock())
    monkeypatch.setattr(appointment_reoffer_worker, "sweep_due_reoffers", Mock())
    monkeypatch.setattr(mobile_push_worker, "dispatch_push", Mock())

    async def verify() -> None:
        before = asyncio.all_tasks()
        async with main.lifespan(FastAPI()):
            # Inspect created tasks before yielding so thread arrival order does
            # not determine which workers this test observes.
            started = {
                task.get_coro().__qualname__.rsplit(".", 1)[-1]
                for task in asyncio.all_tasks() - before
            }
            assert started == expected

    asyncio.run(verify())
    engine.dispose.assert_called_once_with()
