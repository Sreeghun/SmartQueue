"""Bearer-only account sessions use existing revocation and tenant-independent identity."""
from uuid import uuid4

from fastapi.testclient import TestClient

from test_schedule_api import login, schedule_client as booking_fixture

schedule_client = booking_fixture
PATH = "/api/v1/auth/sessions"


def test_native_sessions_are_private_and_cross_channel_revocable(schedule_client: TestClient) -> None:
    c = schedule_client
    identity = f"sessions-{uuid4()}@example.com"

    def issue(path: str, *, browser: bool = False) -> dict:
        challenge = c.post(f"/api/v1/auth/{path}", json={"channel": "email", "identifier": identity})
        assert challenge.status_code == 202, challenge.text
        headers = {"Origin": "https://winterfell.test", "X-Winterfell-Web": "1"} if browser else {}
        endpoint = "/api/v1/auth/web/verify-otp" if browser else "/api/v1/auth/verify-otp"
        response = c.post(endpoint, headers=headers, json={"challenge_id": challenge.json()["challenge_id"], "code": "640625"})
        assert response.status_code == 200, response.text
        if browser:
            return {**headers, "Cookie": response.headers["set-cookie"].split(";", 1)[0],
                    "X-Winterfell-Session": response.json()["session_id"]}
        return {"Authorization": "Bearer " + response.json()["access_token"]}

    first = issue("register")
    # The OTP cooldown applies to the identity, not the client. Age only this
    # consumed fixture challenge; do not weaken the application's rate limits.
    from datetime import UTC, datetime, timedelta
    from sqlalchemy import update
    from app.main import app
    from app.models import OtpChallenge
    from app.models import User
    from app.main import access_session
    from sqlalchemy.orm import Session

    def age_challenges() -> None:
        with Session(app.state.engine) as db:
            active = access_session(db, app.state.secret, first["Authorization"].split(" ", 1)[1])
            assert active is not None
            user = db.get(User, active.user_id)
            assert user is not None
            db.execute(update(OtpChallenge).where(OtpChallenge.identity_digest == user.identity_digest).values(
                created_at=datetime.now(UTC) - timedelta(minutes=2),
            ))
            db.commit()

    age_challenges()
    second = issue("login")
    age_challenges()
    browser = issue("login", browser=True)
    stranger = login(c)
    assert c.get(PATH, headers=browser).status_code == 401
    assert c.get(PATH, headers={"Authorization": "Bearer invalid"}).status_code == 401
    result = c.get(PATH, headers=first | {"X-Tenant-ID": str(uuid4())})
    assert result.status_code == 200 and "no-store" in result.headers["Cache-Control"]
    rows = result.json()
    assert len(rows) == 3 and rows[0]["current"] is True
    assert all(set(row) == {"session_id", "created_at", "expires_at", "current"} for row in rows)
    current = rows[0]["session_id"]
    stranger_id = c.get(PATH, headers=stranger).json()[0]["session_id"]
    second_id = c.get(PATH, headers=second).json()[0]["session_id"]
    browser_id = browser["X-Winterfell-Session"]
    assert c.post(f"{PATH}/{current}/revoke", headers=first).status_code == 409
    for target in (stranger_id, str(uuid4()), second_id, second_id, browser_id):
        assert c.post(f"{PATH}/{target}/revoke", headers=first).json() == {"status": "revoked"}
    assert c.get(PATH, headers=second).status_code == 401
    assert c.get("/api/v1/auth/web/session", headers=browser).status_code == 401
    assert c.get(PATH, headers=stranger).status_code == 200
    assert [row["session_id"] for row in c.get(PATH, headers=first).json()] == [current]
