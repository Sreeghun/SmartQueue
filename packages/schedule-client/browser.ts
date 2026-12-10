import { ApiFailure } from "./index.ts";

export type WebSession = {
  user_id: string;
  session_id: string; // Public correlation reference, NOT a bearer credential.
  expires_at: string;
  can_use_operations: boolean;
  can_use_queue: boolean;
};
export type BrowserOptions = {
  sessionRef?: string;
  tenant?: string;
  key?: string;
  staffApproval?: string;
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
};
export async function browserRequest<T>(base: string, path: string, options: BrowserOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", "X-Winterfell-Web": "1" };
  if (options.sessionRef) headers["X-Winterfell-Session"] = options.sessionRef;
  if (options.tenant) headers["X-Tenant-ID"] = options.tenant;
  if (options.key) headers["Idempotency-Key"] = options.key;
  if (options.staffApproval !== undefined) {
    const removal=options.method==="POST"&&
      /^\/staff\/members\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/revoke$/i.test(path);
    const addition=options.method==="PUT"&&
      /^\/queue\/counters\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/assignments\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(path)&&
      options.body!==null&&typeof options.body==="object"&&Object.keys(options.body).length===1&&
      Object.hasOwn(options.body,"assigned")&&(options.body as {assigned?:unknown}).assigned===true;
    if ((!removal&&!addition) || !options.sessionRef || !options.tenant ||
        !/^[A-Za-z0-9_-]{43}$/.test(options.staffApproval)) {
      throw new TypeError("Staff approval requires its exact supported request.");
    }
    headers["X-Winterfell-Staff-Approval"] = options.staffApproval;
  }
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  // Do not attach the browser cookie to public catalog/OTP challenge requests.
  const privateRequest = Boolean(options.sessionRef) || path.startsWith("/auth/web/");
  const response = await fetch(`${base.replace(/\/$/, "")}/api/v1${path}`, {
    method: options.method ?? "GET", headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal, cache: "no-store", redirect: "error",
    credentials: privateRequest ? "include" : "omit",
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const retry = response.headers.get("Retry-After");
    const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : undefined;
    throw new ApiFailure(response.status, typeof data?.code === "string" ? data.code : "HTTP_ERROR",
      typeof data?.message === "string" ? data.message : `Request failed (${response.status}).`,
      seconds !== undefined && Number.isSafeInteger(seconds) ? Math.min(seconds, 86400) : undefined);
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}
