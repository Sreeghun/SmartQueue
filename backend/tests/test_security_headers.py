from app.security import response_security_headers


def test_private_api_responses_are_not_cached_and_cannot_be_framed() -> None:
    for path in ("/api/v1/auth/verify-otp", "/api/v1/tenants", "/api/v1/schedule/queue"):
        headers = response_security_headers(path, "production")
        assert headers["Cache-Control"] == "no-store"
        assert headers["X-Content-Type-Options"] == "nosniff"
        assert headers["X-Frame-Options"] == "DENY"
        assert "frame-ancestors 'none'" in headers["Content-Security-Policy"]
        assert headers["Strict-Transport-Security"] == "max-age=31536000"


def test_loopback_development_does_not_enable_hsts() -> None:
    assert "Strict-Transport-Security" not in response_security_headers("/api/v1/services", "development")
    assert "Content-Security-Policy" not in response_security_headers("/docs", "development")
