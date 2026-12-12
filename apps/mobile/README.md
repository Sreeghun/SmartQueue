# SmartQueue mobile

Run `npm ci` and `npm start` from this directory with Node 24. On PowerShell, use `npm.cmd` if script execution is restricted.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. The build runs Expo export: Android and iOS Hermes bundles and a web bundle, not an installable APK or IPA. Use `npm run build -- --max-workers 2` to limit Metro workers on a development host.

The app shell does not need a provider service. Discovery, booking, visit details, and other data-backed workflows require a reachable API. The web default is `http://127.0.0.1:8000`; native has no default. Configure `EXPO_PUBLIC_SMARTQUEUE_API_URL` in the candidate build for the approved disposable test API. A host's loopback URL does not reach that host from a physical phone without an authorized local connection.

For [physical-device acceptance](../../docs/phase-1-physical-device-checklist.md), use an installable Android/iOS candidate from an approved native build path, with its artifact hash, app revision, and the actual device recorded. This checkout does not include generated Android/iOS projects or a checked-in EAS build profile. Browser, export, emulator and simulator results are useful fallback evidence, not physical-device passes. Push delivery has [separate pilot prerequisites](../../docs/mobile-push-pilot.md).
