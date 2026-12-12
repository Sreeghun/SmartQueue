# Private business media worker adapters

This increment adds private scanner and decoder adapters only. No request handling,
authorization, queue, approval, serving, or publishing path is enabled.

- ClamdScanner streams the exact input bytes using ClamAV's INSTREAM protocol
  to a fixed loopback address, with capped chunks, response size and a total deadline.
  Only the exact NUL-terminated clean response succeeds. Infection, unknown replies,
  configured limits, connection loss, and timeouts must not yield a preview.
- PillowRasterDecoder permits complete JPEG and static PNG only. It checks the
  dimensions and pixel budget before full loading, disallows truncated-image
  decoding, rejects animated or trailing-byte PNG and blocks compressed PNG
  metadata. The independently encoded output contains only raster pixels, not
  original metadata. Source and derivative must both pass scanning.
- The trusted caller must enforce job provenance and media ownership independently.
  It must only run the adapters under a dedicated restricted identity or container
  with hard CPU, wall-time, memory and filesystem limits, no application secrets,
  and no internet provisioning from the application. The scanner socket is not
  authenticated by ClamAV and must be isolated from untrusted same-host processes.
  Never expose the scanner directly to an application client or the LAN.
- Before enabling a worker, pin and audit the exact decoder build and scanner engine
  and maintain signature freshness. Configure clamd with AlertExceedsMax enabled
  and compatible stream/scanning limits of at least 4 MiB to cover derivatives.
  Check stale signatures, deliberate limit excess, local scanner outage and malformed
  images fail closed. Do not use a synthetic protocol peer as evidence of malware
  detection. Validate the real scanner with harmless standard detection fixtures
  inside the isolated worker; never upload them through a public endpoint.
- Upload, tenant ownership and quota accounting, private review, scoped approval
  or rejection, metadata-only audit, authorized deletion, and derivative-only
  publication are separate gates. A successful private preview is not authorization
  to serve the original or to publish.

## Local engine smoke: December 8, 2026

A temporary container from official ClamAV image digest
sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56
ran ClamAV 1.5.5 with signature set 28196 (November 29, 2026). It accepted
connections only through localhost and mounted no project directories. The
adapter recognized the standard harmless antivirus test pattern and returned
CLEAN for a synthetic clean control. A generated PNG then passed source scan,
actual Pillow decoding, metadata-free PNG re-encoding and the separate output
scan. Only synthetic bytes were streamed to the local container. It was
stopped after the run.

This proves local engine interoperability, not current-signature coverage or
a production worker deployment. Updating definitions, worker isolation,
authorized intake, moderation and publication remain separate gates. Do not
expose the unauthenticated ClamAV listener publicly.

## Repeatable local engine and worker rehearsal: December 12, 2026

At `2725ec0c`, the new
`scripts/rehearse-local-media-scanner.sh` ran a verified ClamAV 1.4.6
daemon on a child-owned loopback endpoint with no database supplied to
the smoke runner. It loaded only one local signature matching the exact
hash of a harmless generated PNG. A different clean image passed the
real source and derivative scans through the private preview path.
Pillow 13.0.0 preserved the intended pixels while removing metadata.
The marked and truncated PNGs produced no preview; the deliberately
low fixture stream limit and stopping the actual daemon both failed
closed. The daemon and synthetic artifacts were removed.

The ClamAV runtime packages came from
[Debian's signed trixie archive](https://www.debian.org/distrib/packages).
The package index SHA-256 matched
`be3d7d96a040eda0505c1808cccc67f183bbc05dff0842c50f88e6c396557412`
and `clamav-daemon` matched
`1d21c30dda4f0bbb453d44860e7b6cfb41f06b73b19da231d4fb79a20124c4dd`.
Packages were extracted temporarily, not installed as system services.
The matching x86-64 CPython 3.12 [Pillow wheel](https://pypi.org/project/pillow/13.0.0/)
matched PyPI SHA-256
`42d63be3af4f9b951b199b0a9d23365d37ab14687e6d77b74940432c8515c4ca`.

On the same verified local engine, a separate disposable migrated
PostgreSQL run passed 13 private worker and lifecycle tests, including
the opt-in real scanner/Pillow worker test that staged a metadata-free
private PNG. The 34 adapter and processing tests also passed; four
new cases show that refused connections or timeouts at either scan
boundary cannot yield a private preview and a fresh attempt rescans
both boundaries.

This completes a repeatable **local private scanner integration** check
only. The fixture database is not a current antivirus definitions
set; no production scanner, definition freshness, dedicated worker
identity, persistent storage, public upload or publication was
enabled. The small fixture stream limit is a test condition, not a
production configuration.
