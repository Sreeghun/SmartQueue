import type { components } from "../../../packages/shared-types";

export type MockState = "ready" | "loading" | "empty" | "error" | "unauthorized";
export type Token = components["schemas"]["Token"];

export const mockTokens: readonly Token[] = [
  { id: "e10c0aab-00f1-414a-8173-4d9bd8a84038", display_number: "A038", status: "serving", position: null, estimated_wait_min: null, estimated_wait_max: null, version: 3 },
  { id: "e10c0aab-00f1-414a-8173-4d9bd8a84039", display_number: "A039", status: "waiting", position: 1, estimated_wait_min: 5, estimated_wait_max: 10, version: 1 },
  { id: "e10c0aab-00f1-414a-8173-4d9bd8a84040", display_number: "A040", status: "waiting", position: 2, estimated_wait_min: 10, estimated_wait_max: 20, version: 1 },
];

export function filterTokens(tokens: readonly Token[], query: string) {
  const normalizedQuery = query.trim().toUpperCase();
  return tokens.filter(({ display_number }) => display_number.includes(normalizedQuery));
}

export function formatEstimate({ estimated_wait_min, estimated_wait_max }: Token) {
  return estimated_wait_min === null || estimated_wait_max === null
    ? "Unavailable"
    : `${estimated_wait_min}–${estimated_wait_max} min`;
}
