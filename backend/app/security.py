"""Baseline response hardening; TLS termination and rate limits remain deployment gates."""

def response_security_headers(path: str, environment: str) -> dict[str, str]:
    headers = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    }
    if path.startswith("/api/"):
        private_admin_read = path in {
            "/api/v1/platform/admin/overview", "/api/v1/platform/admin/businesses",
            "/api/v1/platform/admin/subscription-status",
        }
        headers["Cache-Control"] = "private, no-store" if private_admin_read else "no-store"
        headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    if environment == "production":
        headers["Strict-Transport-Security"] = "max-age=31536000"
    return headers
