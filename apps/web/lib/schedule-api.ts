export * from "../../../packages/schedule-client/index";
export { browserRequest as request } from "../../../packages/schedule-client/browser";
export type { WebSession as Session } from "../../../packages/schedule-client/browser";
export const apiBase = process.env.NEXT_PUBLIC_SMARTQUEUE_API_URL ?? (
  process.env.NODE_ENV === "development"
    ? (typeof window !== "undefined" && window.location.hostname === "localhost"
      ? "http://localhost:8000" : "http://127.0.0.1:8000")
    : ""
);
