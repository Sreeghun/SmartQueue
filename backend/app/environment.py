import os
from typing import Literal, cast

RuntimeEnvironment = Literal["development", "test", "production"]


def runtime_environment() -> RuntimeEnvironment:
    environment = os.environ.get("SMARTQUEUE_ENV", "production")
    if environment not in {"development", "test", "production"}:
        raise RuntimeError("SMARTQUEUE_ENV must be development, test, or production.")
    return cast(RuntimeEnvironment, environment)
