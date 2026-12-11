# Mobile push pilot: appointment changes and waitlist offers

## Behavior

- Native Updates offers explicit device opt-in only when a project ID is configured and the authenticated server has enabled push. Neither browser builds nor signed-out users ask for device permission.
- The first two triggers are a staff-proposed appointment change and an issued waitlist offer, including a worker-created replacement. The booking or offer transaction stages an alert only for already-enrolled sessions for that customer. No business operator can supply push addresses or text.
- The provider receives a device routing token, the app title, and “You have a new update. Open WINTERFELL to view it.” No customer, business, time, specialty, or booking details are sent. Tapping a phone notification opens the app; the customer can then open Updates. Push does not accept, check in, or modify an appointment.
- Subscriptions are per native sign-in; the existing session lasts up to 30 minutes. Registration is revoked on sign-out or opt-out and stops sending at session expiration. Customers sign in and enable it again for a later session. Durable installation consent across renewed sessions is out of this pilot and must not be achieved by weakening session expiration.
- Address ciphertext and a keyed fingerprint stay in the database; no read API returns either. A second active session cannot claim an enrolled address. Reset registrations as part of changing the server key. The disabled-by-default delivery loop queues no alerts when off. Independent people using shared devices should sign out rather than handing over an active session.

## Controlled native-device rollout

1. Apply migration 0065 and run the isolated acceptance tests. Do not configure delivery on a production environment as part of local testing.
2. Configure a dedicated Expo project and native development build with project ID as `EXPO_PUBLIC_EAS_PROJECT_ID`. Set up Android FCM V1 credentials and, separately if approved, an iOS APNs credential. Do not commit credentials. Expo Go and Expo web are not physical delivery acceptance environments.
3. Enable enhanced push security on that Expo project. On the isolated pilot API, set `SMARTQUEUE_ENABLE_MOBILE_PUSH=true` and supply `SMARTQUEUE_EXPO_PUSH_ACCESS_TOKEN` through the server's secret configuration. The app must be built with API access; the server's access token must never be in the client build.
4. Sign in to the test build, enable push in Updates, leave the app closed and issue a test staff proposal and waitlist offer. Check the lock screen, tap to open, confirm the original booking does not move without acceptance, and repeat with opt-out, sign-out, and permission denied. Use synthetic accounts on an authorized test device.
5. Leave production disabled until physical delivery and provider receipt monitoring have been approved and verified. The service treats pushes as hints: bounded expiry, at most one app-to-provider attempt, no retry after an ambiguous send. A provider ticket is not confirmation of phone delivery; asynchronous receipt monitoring is not implemented in this pilot. The in-app Updates screen remains the authoritative experience.

Official setup: [Expo push notifications setup](https://docs.expo.dev/push-notifications/push-notifications-setup/) and [Sending notifications](https://docs.expo.dev/push-notifications/sending-notifications/).

## Status recovery verification

A native push-status read times out after ten seconds. The user can
explicitly check again before changing settings. A late response or an
inactive view cannot update the displayed state; there is no enrollment or
write on retry. Fake-clock tests cover the timeout and cancellation.
Physical permission, provider receipts, and device delivery remain outside
this verification.
