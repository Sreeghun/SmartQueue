import {readBookingHistory} from "./history-response.ts";

export type Status = "offered" | "accepted" | "declined" | "expired" | "revoked";
export type Offer = {
  id: string; slot_id: string; service_id: string; business: string; service: string;
  branch_name?: string | null;
  starts_at: string; timezone: string; expires_at: string; status: Status; version: number;
};

const statuses: readonly string[] = ["offered", "accepted", "declined", "expired", "revoked"];
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const instant = (value: unknown): value is string => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value));

function zone(value: unknown): boolean {
  if (!text(value) || value.length > 100) return false;
  try {
    new Intl.DateTimeFormat("en-IN", {timeZone:value});
    return true;
  } catch {
    return false;
  }
}

function displayable(row: unknown): row is Offer {
  if (typeof row !== "object" || !row) return false;
  const r = row as Record<string, unknown>;
  return text(r.id) && text(r.slot_id) && text(r.service_id) && text(r.business) && text(r.service)
    && (r.branch_name === undefined || r.branch_name === null || text(r.branch_name))
    && instant(r.starts_at) && instant(r.expires_at) && zone(r.timezone)
    && typeof r.status === "string" && statuses.includes(r.status)
    && typeof r.version === "number" && Number.isSafeInteger(r.version) && r.version > 0;
}

export function readOfferList(value: unknown): Offer[] {
  const rows: unknown = value && typeof value === "object" && "items" in value ? value.items : null;
  if (!Array.isArray(rows) || !rows.every(displayable) || new Set(rows.map(row=>row.id)).size !== rows.length)
    throw new Error("Offer list is unavailable.");
  return rows;
}


export function readDeclinedOffer(value:unknown,reviewed:Offer):Offer {
  if(!displayable(value)||value.id!==reviewed.id||value.slot_id!==reviewed.slot_id||
    value.service_id!==reviewed.service_id||value.version!==reviewed.version+1||value.status!=="declined")
    throw new Error("Decline receipt is unavailable.");
  return value;
}


export function readOfferAcceptanceReceipt(value:unknown,offer:Offer) {
  const booking=readBookingHistory([value])?.[0];
  if(!booking||booking.status!=="confirmed"||booking.source!=="self"||booking.dependent!=null||
    booking.slot.allocation!=="appointment"||booking.slot.id!==offer.slot_id||booking.slot.service_id!==offer.service_id||
    !instant(booking.slot.starts_at)||Date.parse(booking.slot.starts_at)!==Date.parse(offer.starts_at))
    throw new Error("Acceptance receipt is unavailable.");
  return booking;
}
