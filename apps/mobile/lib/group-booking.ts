import type { GroupBookingRequest, Slot } from "../../../packages/schedule-client/index";

export const maxGroupAppointments = 5;

export type GroupDraftItem = {
  slot: Slot;
  dependentId?: string;
};

export function canAddGroupAppointment(items: GroupDraftItem[], candidate?: GroupDraftItem) {
  return !!candidate && candidate.slot.available && candidate.slot.published &&
    candidate.slot.allocation === "appointment" && items.length < maxGroupAppointments &&
    items.every(item => item.slot.tenant_id === candidate.slot.tenant_id && item.slot.id !== candidate.slot.id);
}

export function groupBookingInput(items: GroupDraftItem[], deadline: string, acceptRisk: boolean): GroupBookingRequest {
  const value = deadline.trim();
  if (value && (!/T.*(?:[+-]\d{2}:\d{2}|Z)$/i.test(value) ||
    !Number.isFinite(Date.parse(value)) || items.some(item => Date.parse(value) <= Date.parse(item.slot.starts_at)))) {
    throw new Error("Enter a deadline with a timezone offset after every appointment starts.");
  }
  return {
    items: items.map(item => ({
      slot_id: item.slot.id,
      dependent_id: item.dependentId || null,
    })),
    deadline: value ? new Date(value).toISOString() : null,
    accept_risk: acceptRisk,
  };
}
