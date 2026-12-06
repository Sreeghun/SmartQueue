import type { components } from "../../../packages/shared-types";

type Token = components["schemas"]["Token"];

export const mockToken: Readonly<Token> = {
  id: "6b872047-3a18-479d-94a2-875a855ef042",
  display_number: "A042",
  status: "waiting",
  position: 4,
  estimated_wait_min: 15,
  estimated_wait_max: 25,
  version: 1,
};

export function describeToken(token: Pick<Token, "position" | "estimated_wait_min" | "estimated_wait_max">) {
  const { position, estimated_wait_min, estimated_wait_max } = token;
  const queuePosition = position === null ? "Queue position unavailable" : `Queue position ${position}`;
  const estimate = estimated_wait_min === null || estimated_wait_max === null
    ? "Wait estimate unavailable"
    : `Estimated wait ${estimated_wait_min}–${estimated_wait_max} minutes`;
  return { queuePosition, estimate };
}
