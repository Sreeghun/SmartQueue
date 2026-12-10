"""Baseline response hardening; TLS termination and rate limits remain deployment gates."""

def response_security_headers(path: str, environment: str) -> dict[str, str]:
    headers = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    }
    if path.startswith("/api/"):
        headers["Cache-Control"] = "private, no-store" if path == "/api/v1/platform/admin/overview" else "no-store"
        headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    if environment == "production":
        headers["Strict-Transport-Security"] = "max-age=31536000"
    return headers
