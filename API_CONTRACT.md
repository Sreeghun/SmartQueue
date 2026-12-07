# API contract

The [approved OpenAPI baseline](docs/openapi.draft.json) defines the shared schemas used by the generated TypeScript client types. FastAPI exposes the currently implemented subset at `/openapi.json`.

## Implemented M1 routes

| Method and path | Behavior |
|---|---|
| `POST /api/v1/auth/register` and `POST /api/v1/auth/login` | Return an OTP challenge with expiry and resend timestamps. Development and test can use an explicitly enabled deterministic mock. Production startup rejects mock OTP, and OTP operations return `503` when delivery is disabled. |
| `POST /api/v1/auth/verify-otp` | Consumes a valid challenge once and returns a short-lived bearer session. `token_type` is required and equals `Bearer`. |
| `GET /api/v1/tenants` | Requires a bearer session and returns only active memberships for that principal. Pagination uses a signed, principal-bound cursor ordered by tenant UUID. |
| `POST /api/v1/tenants` | Requires a bearer session and creates the tenant and owner membership in one transaction. Omitted `timezone` defaults to `Asia/Kolkata`. Explicit IANA zones are validated, and `timezone` is required in tenant responses. |
| `GET /healthz` and `GET /readyz` | Check process liveness and migrated PostgreSQL readiness, respectively. |

Errors carry `code`, `message`, and `request_id`. The API also returns the request ID in `X-Request-ID`. OTP throttling returns `429` with `Retry-After`. The remaining API surface below is specified for later milestones.

## Approved API surface
Prefix /api/v1. JSON, UTC ISO timestamps, UUID IDs, pagination, consistent errors {code,message,request_id}. Auth context determines tenant; never trust supplied tenant alone. 401 unauthenticated, 403 forbidden, 404 inaccessible resource, 409 conflict, 422 invalid, 429 rate limit. Idempotency-Key on booking and retryable mutations. Version on state changes. OpenAPI is authoritative after review.
POST /auth/register, /auth/login, /auth/verify-otp; GET/POST /tenants; GET/POST /services; GET /queues/{id}; POST /tokens (service_id, customer_id or verified self, source, optional appointment_id); GET /tokens/{id}; PATCH /tokens/{id}/status (action, expected_version, counter_id, reason); POST /queues/{id}/call-next; GET/POST /appointments; PATCH /appointments/{id}; GET /customers; GET /analytics/overview; POST /ai/tools/book-token, /check-queue, /cancel-token; POST /webhooks/whatsapp, /webhooks/voice. Define authorization and response schemas for each before coding. Token response includes id, display_number, status, position, estimated_wait_min/max nullable, version. WebSocket authenticated tenant/customer-scoped subscriptions: queue.token_created, queue.token_called, queue.token_completed, queue.token_skipped, queue.position_updated, queue.paused, notification.delivery_updated; envelope event_id, type, aggregate_id, version, occurred_at, payload. No PII on public display events. Mock fixtures must conform to reviewed schemas.

## Expanded scheduling development checkpoint

New scheduling paths are isolated in [scheduling OpenAPI draft](docs/schedule.openapi.draft.json); existing contract remains unchanged pending consumer review. Idempotent replay returns current representation of the same booking. Customer self-booking and staff-only reception routes have distinct auth checks.

### Availability increment (review)

See `docs/availability-brand-increment.md` and `docs/schedule.openapi.draft.json` for the batch generation endpoint, additive slot IDs and catalog filters. Existing booking route remains the authority for reservation and conflict validation.


## Reservation queue and security increment (review)

Review draft reservation queue and logout endpoints: `docs/queue-security-increment.md` and `docs/schedule.openapi.draft.json`.

The reservation queue board returns today's reservations and overdue active reservations, up to 100 rows. Call-and-start requires an expected booking ID and version and rejects a stale command. The general queue contract still requires idempotent call-next replay and event recovery.
