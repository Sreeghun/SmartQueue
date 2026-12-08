import * as SecureStore from "expo-secure-store";
import type {SecureSessionStorage} from "./native-session";

const options: SecureStore.SecureStoreOptions={
  keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  keychainService:"com.smartqueue.app.session",
};
export const nativeSessionStorage:SecureSessionStorage={
  available:()=>SecureStore.isAvailableAsync(),
  read:key=>SecureStore.getItemAsync(key,options),
  write:(key,value)=>SecureStore.setItemAsync(key,value,options),
  remove:key=>SecureStore.deleteItemAsync(key,options),
};
