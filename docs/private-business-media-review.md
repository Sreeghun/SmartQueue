# Private business photo review

Status: local development/test staff workflow only. Approval grants eligibility for a potential downstream publication workflow; it does not expose any photo. There is no public byte route, gallery, deletion, or automatic publisher.

## Setup

Apply migration `0033_media_review`. For a synthetic local review only, set `SMARTQUEUE_ENV` to `development` or `test`, explicitly set `SMARTQUEUE_ENABLE_PRIVATE_MEDIA_REVIEW=true`, and point `SMARTQUEUE_MEDIA_QUARANTINE_DIR` and `SMARTQUEUE_MEDIA_PRIVATE_OUTPUT_DIR` to separate absolute private filesystem locations. No original upload bytes are ever read by the review HTTP routes. Never expose either directory as static assets. Production/generic environments cannot enable these routes merely by toggling the feature flag.

Intake and out-of-band processing retain their independent flags. The worker is an explicit test-only operator command. See [private worker](private-business-media-worker.md).

## API

All routes require a current bearer/session and active owner or manager membership in the tenant selected with `X-Tenant-ID`.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/v1/business-media/{id}/review` | Processing state, review state, revision and review timestamp. No object key, path, digest, or scanner internals. |
| GET | `/api/v1/business-media/{id}/preview` | Only an exact worker-derived PNG with a ready receipt and matching SHA-256 and narrow PNG structure. No preview for a rejected/revoked review. Private/no-store, CSP sandbox, nosniff and same-origin resource policy. Returns `X-Media-Preview-Token` for the authenticated actor and exact reviewed bytes. |
| POST | `/api/v1/business-media/{id}/review` | `{"decision":"approve","expected_revision":0,"preview_token":"..."}` after preview; or `{"decision":"reject","expected_revision":0}`; or `{"decision":"revoke","expected_revision":1}` after approval. |

Fetch preview through the same-origin API proxy with auth and tenant headers. Use a temporary browser object URL for visible preview, and revoke it on close or context changes. Do not persist the preview bytes or token. The token binds the staff actor and exact receipt; receipt of bytes does not prove a person viewed the image. Approval re-reads and validates the bytes. Revocation intentionally succeeds even when the approved derivative is missing. First decision and subsequent revocation are append-only through this API and audited. Stale or invalid decisions return 409; no implicit reapproval or override follows rejection or revocation.

## Release gaps

Before public or production activation: wire an authenticated staff interface, require privileged step-up for actual publication, implement durable derivatives/operational lifecycle, signature monitoring and scanner isolation, independently test browser access/cache and downstream revocation, approve moderation/content policies, and verify production role/secret/edge limits and least-privilege filesystem/storage permissions. Neither upload nor staff approval publishes an asset. No production readiness is claimed.

Local test withdrawal is now available to the owner only, with explicit confirmation and separate test switches. Use `NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL=true` on the loopback development UI and `SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL=true` on the loopback test API. It blocks future previews and test covers, does not delete files, and remains disabled in production.
