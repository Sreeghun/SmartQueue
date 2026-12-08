# Privileged MFA adapter

Status: internal adapter verified with synthetic factors; not enabled. No production keys, factor enrollment, persistent factors/grants, endpoint, gate, or recovery policy is introduced by this adapter.

## Verified behavior

- Six ASCII digits and 30-second TOTP time steps, accepting the current step and no more than one preceding step. No future step is accepted. The service must persist the highest accepted counter across all sessions, not just within one challenge.
- The seed is a 20-byte random value. It is sealed with AES-256-GCM, a random 12-byte nonce, and authenticated data consisting of the envelope header (format and key ID), account UUID and factor-version UUID. Moving a sealed seed between account or factor IDs is rejected. The adapter tests only the compatible HMAC-SHA1 six-digit profile; it does not claim to support alternate authenticator profiles.
- The active key seals new payloads, while configured old keys are read-only for rotation. A rewrap authenticates the original payload and emits a fresh envelope under the active key. Unknown IDs, malformed envelopes and authentication failures are denied.
- Synthetic tests check the six-digit suffixes of all six published [RFC 6238 Appendix B](https://www.rfc-editor.org/rfc/rfc6238.html#appendix-B) HMAC-SHA1 vectors, the time window, ciphertext tampering, cross-account/factor substitution and key rotation.

## Runtime dependencies

Pins verified using Windows x64 CPython 3.13 and public PyPI wheels in an ignored, separate test directory:

    pyotp==2.12.4
    cryptography==51.0.1
    cffi==2.1.1; platform_python_implementation != "PyPy"
    pycparser==3.12; implementation_name != "PyPy"

Verify compatible wheels and run dependency policy for all deployed runtimes before release. Upstream documentation: [PyOTP](https://pyauth.github.io/pyotp/) and [cryptography AEAD](https://cryptography.io/en/stable/hazmat/primitives/aead/).

## Production wiring required before activation

1. Provision a dedicated random 32-byte encryption key in the credential store and a separately generated key for grant HMAC. Never put either in source control, logs, request traces, default settings or shared test fixtures. Load only the required active/rotation keys under least privilege.
2. Enroll pending factors using a random 20-byte seed, a unique factor version and the authenticated account UUID. Display the seed or authenticator URI only during the authorized, short-lived setup flow with no caching, telemetry, request-body capture or third-party QR service. Confirm possession before enabling the factor; persist only the envelope and metadata. Do not activate a gate without approved recovery, revocation and enrollment policies.
3. Instantiate the policy with SealedSeeds and TotpVerifier behind a real PostgreSQL transactional store. Lock the active factor per user across sessions, check the live session and action-specific authorization on both issue and consume, and persist replay state, attempts and grant consumption. Run the precise protected mutation on the same DB transaction. Never log OTPs, QR URIs, raw grant tokens, or decrypted seeds.
4. Integrate enrollment and privilege enforcement deliberately. Require CSRF defenses for cookie-authenticated writes, request-rate limiting in addition to account verification limits, and audit metadata without credentials. Verify re-enrollment, recovery, transaction rollback, multi-worker races, and role/session revocation against a disposable database and real routes first.
5. Rotate by distributing the new key to verifiers first, setting it active, and rewrapping rows under their account/factor lock without changing factor versions or replay state. Verify that no required rows/backups still depend on the prior key before retirement. Use a new factor version for actual replacement or revocation, not for key rewrap.
