"""Browser-only session transport. Native clients retain existing bearer auth."""
import os
import re
from urllib.parse import urlsplit

from .environment import runtime_environment

WEB_HEADER = "X-Winterfell-Web"
SESSION_HEADER = "X-Winterfell-Session"
DEV_ORIGINS = frozenset({"http://127.0.0.1:3000", "http://localhost:3000"})


def web_origins() -> frozenset[str]:
    environment = runtime_environment()
    if environment == "development":
        return DEV_ORIGINS
    if environment == "test":
        return frozenset({"https://winterfell.test"})
    # Production is explicitly configured; no Host-header or proxy-header trust.
    value = os.environ.get("SMARTQUEUE_WEB_ORIGIN", "")
    try:
        parts = urlsplit(value)
        if (parts.scheme == "https" and parts.hostname and not parts.username
                and not parts.password and not parts.path and not parts.query and not parts.fragment
                and value == f"https://{parts.netloc}"):
            return frozenset({value})
    except ValueError:
        pass
    return frozenset()


def web_cookie_name() -> str:
    return "wf_dev_session" if runtime_environment() == "development" else "__Host-wf_session"


def web_cookie_secure() -> bool:
    return runtime_environment() != "development"


def browser_request_allowed(method: str, marker: str | None, origin: str | None) -> bool:
    if marker != "1" or not web_origins():
        return False
    if origin is not None:
        return origin in web_origins()
    return method in {"GET", "HEAD"}


def valid_session_token(token: str) -> bool:
    return bool(re.fullmatch(r"[A-Za-z0-9_-]{43}", token))
