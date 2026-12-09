# Native synthetic gallery — Phase 1 candidate

Local branch reported by owner: `0a28b27`, following `5e3a023`. This patch is derived from the committed `2865d86` archive and is restricted to mobile UI/model/test files and this new document. The two later commits affect waitlist and purge paths, not these mobile files, as shown by the supplied Git output. Apply with `git apply --check` on the actual checkout; no claim of access to its Git objects is made.

- Adds an optional photo viewer to the selected business availability modal. Owner-selected order, previous/next, explicit refresh, accessible labels and non-blocking empty/error state. Fetches one selected image per refresh; only canonical UUIDs from the manifest are used. A gallery failure never changes booking selection, authentication or availability.
- Native development only (`__DEV__`, non-web platform, `EXPO_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY=true`, exact `http://127.0.0.1:<port>` API). It requires the existing disposable test gallery server guard. Do not expose the service on a LAN or enable a production listener. Use only synthetic images. A physical Android phone would need an approved USB loopback connection (e.g. adb reverse); no device connection is created by this patch.
- Anonymous streaming GET only, no bearer or cookie intentionally supplied; request redirect refusal and final URL validation; 1 KiB manifest and 4 MiB image ceilings, 6 unique UUID limit, exact sanitized three-chunk PNG structure, worker dimensions and format checks. No arbitrary image URLs, writes, private source file access or upload/decoder changes. Expo's native streaming transport and credential/redirect behavior require actual runtime verification. Server approval and digest verification remain authoritative; the client structure check is not independent malware scanning.
- Clears previous image on refresh, business switch, app background, unmount or error; refreshes after 30 seconds plus request duration. In-flight requests are aborted on navigation and have a 5-second timeout. As with web, an already served image cannot be recalled immediately. No persistent app-side file storage is introduced; native image decoder/cache behavior has not been measured.

## Actual evidence

- Six new model/streaming tests passed using Node 22.16.0 with type stripping.
- Standalone strict TypeScript check passed for `lib/test-gallery.ts`.
- Full Expo lint, typecheck, export and installed Android/iOS acceptance require the pinned local Node 24 dependencies, which are absent here.
- No backend changes, migrations, new dependencies, production publication or provider activation. Production media storage/scanning/purge and native device sign-off remain open.

## Local verification

From `apps/mobile`, run `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck`, and `npm.cmd run build -- --max-workers 2`. Keep the flag off for regular builds.

For separately approved local native acceptance: on a disposable PostgreSQL test stack with gallery enabled, publish two synthetic approved PNGs for one business; opt in the development native client with the above environment variable and loopback URL. Verify selection order, refresh, previous/next, another tenant, withdrawal after refresh, background/foreground clearing, unavailable gallery, and normal booking while gallery unavailable. Verify no credential transmission, no redirects, no real personal images and no public listener. Turn off test flags afterward. Never use a real customer database.
