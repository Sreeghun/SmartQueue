"""Test that required private media file protection fails closed on every platform."""
from types import SimpleNamespace

import pytest

from app import media_purge_api
from app.media_quarantine import QuarantineError


@pytest.mark.parametrize("missing", ["O_NOFOLLOW", "O_NONBLOCK"])
def test_purge_requires_both_secure_open_flags(missing: str, monkeypatch: pytest.MonkeyPatch) -> None:
    flags = {"O_NOFOLLOW": 1, "O_NONBLOCK": 2}
    del flags[missing]
    # No file APIs exist on this stub: an attempted stat or open fails the test.
    monkeypatch.setattr(media_purge_api, "os", SimpleNamespace(**flags))
    target = media_purge_api.Target("a" * 48, 1, "b" * 64, 1)
    with pytest.raises(QuarantineError, match="Safe private file open is unavailable"):
        media_purge_api._snapshot(-1, target, retry=False)
