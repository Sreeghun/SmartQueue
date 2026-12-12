import type { GroupBookingPreview, GroupBookingRequest, Slot } from "../../../packages/schedule-client/index";

import {readMobileCatalog} from "./availability-response.ts";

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

export function groupBookingInput(items: GroupDraftItem[], deadline: string, acceptRisk: boolean): GroupBookingRequest & {deadline:string|null} {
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

const previewRisks=new Set(["none","on_track","tight","at_risk"]);
const previewTime=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));

export function readGroupBookingPreview(value:unknown,items:readonly GroupDraftItem[],deadline:string|null):GroupBookingPreview|null {
  if(!value||typeof value!=="object"||items.length<2||items.length>maxGroupAppointments)return null;
  const preview=value as GroupBookingPreview;
  if(!previewTime(preview.estimated_finish)||!previewTime(preview.upper_finish)||
    Date.parse(preview.estimated_finish)>Date.parse(preview.upper_finish)||!previewRisks.has(preview.risk)||
    (deadline===null?preview.deadline!==null||preview.risk!=="none":
      !previewTime(preview.deadline)||Date.parse(preview.deadline)!==Date.parse(deadline)||preview.risk==="none"))
    return null;
  try{
    const slots=readMobileCatalog(preview.slots,{business:items[0].slot.tenant_id,limit:maxGroupAppointments});
    if(slots.length!==items.length)return null;
    return slots.every((slot,index)=>{
      const expected=items[index].slot;
      return slot.available&&slot.id===expected.id&&slot.tenant_id===expected.tenant_id&&slot.service_id===expected.service_id&&
        slot.professional_id===expected.professional_id&&slot.timezone===expected.timezone&&
        (slot.branch_name??null)===(expected.branch_name??null)&&Date.parse(slot.starts_at)===Date.parse(expected.starts_at);
    })?preview:null;
  }catch{return null;}
}
