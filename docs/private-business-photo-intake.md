# Private business photo intake

The owner/manager-only business media endpoints reserve a bounded amount of
storage before accepting a raw image into private quarantine. Enable intake
explicitly with SMARTQUEUE_ENABLE_PRIVATE_MEDIA_INTAKE=true and provision
SMARTQUEUE_MEDIA_QUARANTINE_DIR as a dedicated, absolute local path outside all
served directories. The process and directory must be private, with Windows ACLs
provisioned explicitly. Windows/production configuration is not assumed safe by
default. No uploader-supplied filename, path, object ID, scanner state, or tenant
ownership claim is accepted as storage input.

- POST /api/v1/business-media?purpose=cover or ?purpose=gallery: signed-in
  owner/manager; tenant via X-Tenant-ID. A raw JPEG or PNG body needs exactly one
  valid Content-Length between one byte and 2 MiB, with no content or transfer encoding.
  Signature checks do not certify that a file is a valid or safe image. The response
  is metadata only; quarantined does not mean scanned or published.
- GET /api/v1/business-media and GET /api/v1/business-media/{media_id}: scoped
  owner/manager metadata. Only business purpose, format, size/status and dates
  are returned. Storage IDs, raw digests, paths, actor IDs and content are omitted.
- Admission caps: four receiving requests per application process, a twelve-second
  body deadline, twelve admitted attempts per tenant per hour (malformed admitted
  bodies count), at most twenty objects or 40 MiB per tenant, and shared caps of
  4096 objects and 512 MiB. Reservations are charged before body reads and counts
  include both in-flight and quarantined objects. Edge request limits, disk
  monitoring and ingress connection budgets are still required.
- Local storage uses an opaque pre-reserved ID. After a clean write the system
  atomically updates the tenant-scoped metadata, content digest and metadata-only
  audit. A known incomplete/invalid body releases its reservation. If storage
  or its subsequent DB commit fails, the row remains charged as receiving until
  controlled reconciliation; that state must never enter a review/publishing path.
  Do not delete or publish any receiving object automatically. Use a reconciler
  with exact matching, grace periods, operator audit and quota accounting.
- No route returns source or derivative media. Scanner job scheduling, ownership
  verification against the recorded digest, private reviewer tooling, approval,
  rejection, restart reconciliation, authorized deletion, and public derivatives
  remain open; do not enable public serving before those checks pass.
