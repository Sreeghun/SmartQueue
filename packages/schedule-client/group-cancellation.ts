import {bookingGroupsPath} from "./index.ts";
import type {GroupBookingReceipt} from "./index.ts";

export function groupCancellationInput(group: GroupBookingReceipt, now: number) {
  if (group.items.length < 2 || group.items.length > 5 || group.items.some(item =>
    item.status !== "confirmed" || Date.parse(item.slot.starts_at) <= now || !Number.isFinite(Date.parse(item.slot.starts_at)),
  )) return null;
  return {members: group.items.map(item => ({booking_id:item.id, expected_version:item.version}))};
}

export function groupCancellationPath(id: string) {
  return bookingGroupsPath + "/" + encodeURIComponent(id) + "/cancel";
}
