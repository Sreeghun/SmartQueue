export * from "../../../packages/schedule-client/index";
export const apiBase = process.env.NEXT_PUBLIC_SMARTQUEUE_API_URL ?? (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8000" : "");
