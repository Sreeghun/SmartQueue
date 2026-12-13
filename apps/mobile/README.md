# SmartQueue mobile

Run `npm ci` and `npm start` from this directory with Node 24. On PowerShell, use `npm.cmd` if script execution is restricted.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. The build runs Expo export: Android and iOS Hermes bundles and a web bundle, not an installable APK or IPA. Use `npm run build -- --max-workers 2` to limit Metro workers on a development host.

The app shell does not need a provider service. Discovery, booking, visit details, and other data-backed workflows require a reachable API. The web default is `http://127.0.0.1:8000`; native has no default. Configure `EXPO_PUBLIC_SMARTQUEUE_API_URL` in the candidate build for the approved disposable test API. A host's loopback URL does not reach that host from a physical phone without an authorized local connection.

For [physical-device acceptance](../../docs/phase-1-physical-device-checklist.md), use an installable Android/iOS candidate from an approved native build path, with its artifact hash, app revision, and the actual device recorded. This checkout does not include generated Android/iOS projects or a checked-in EAS build profile. Browser, export, emulator and simulator results are useful fallback evidence, not physical-device passes. Push delivery has [separate pilot prerequisites](../../docs/mobile-push-pilot.md).

## Offline Android project prep (not an APK)

For the pinned Expo 54.0.38 toolchain, the CLI template reader uses the
old tar stream API. Keep the tar security pin. In a fresh disposable
source archive with the exact locked dependencies already available, run
`node scripts/prepare-android-offline.cjs` from `apps/mobile`. This
one-purpose command verifies the pinned CLI and Expo-bundled template,
adapts the reader in memory, and only generates `android/`. It does not
install dependencies, run Gradle, sign anything, or create an APK.
Remove the compatibility command when standard prebuild works with the
approved locked dependencies.

Building an Android APK after prep requires a compatible JDK, Android
SDK/build tools and the generated wrapper's Gradle dependencies on an
approved build machine. An iOS candidate requires an approved macOS /
Xcode build and signing path. Do not count this prep as either build.

The retained generated Android template assigns the bundled debug
key to both debug and release build types. An APK from that template
may be used only for approved internal checks; `assembleRelease`
alone is not release signing. Use an explicitly approved signing
identity and verify the resulting certificate before any release.
The pinned defaults require Gradle 8.14.3, Android SDK 36, Build
Tools 36.0.0 and NDK 27.1.12297006; compatible build dependencies
must actually be available on the build host. Set the native API
URL for the approved test environment, use HTTPS for persisted
private sessions, and do not substitute host loopback for reachable
device networking.
