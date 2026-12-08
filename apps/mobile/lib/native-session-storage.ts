import type {SecureSessionStorage} from "./native-session";
// Metro selects the native implementation on iOS/Android. Web has no vault.
export const nativeSessionStorage: SecureSessionStorage|null=null;
