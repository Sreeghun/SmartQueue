import type {GroupBookingReceipt} from "./index";

const record=(value:unknown):value is Record<string,unknown>=>typeof value==="object"&&value!==null&&!Array.isArray(value);
const text=(value:unknown):value is string=>typeof value==="string"&&value.length>0;
const date=(value:unknown)=>text(value)&&Number.isFinite(Date.parse(value));
const positive=(value:unknown)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>0;
const zones=new Map<string,boolean>();
function timezone(value:unknown):boolean{
  if(!text(value))return false;
  const cached=zones.get(value);
  if(cached!==undefined)return cached;
  let valid=false;
  try{new Intl.DateTimeFormat("en-IN",{timeZone:value});valid=true;}catch{/* unavailable timezone */}
  if(zones.size<64)zones.set(value,valid);
  return valid;
}

export function isGroupReceiptList(value:unknown):value is GroupBookingReceipt[]{
  return Array.isArray(value)&&value.length<=25&&value.every(group=>
    record(group)&&text(group.id)&&date(group.estimated_finish)&&date(group.upper_finish)
      &&(group.deadline===null||date(group.deadline))&&text(group.risk)
      &&Array.isArray(group.items)&&group.items.length>=1&&group.items.length<=5
      &&group.items.every(item=>record(item)&&text(item.id)&&text(item.status)&&positive(item.version)
        &&positive(item.token_number)&&record(item.slot)&&text(item.slot.business)&&text(item.slot.service)
        &&text(item.slot.professional)&&date(item.slot.starts_at)&&timezone(item.slot.timezone)
        &&(item.slot.branch_name==null||typeof item.slot.branch_name==="string")
        &&(item.dependent==null||record(item.dependent)&&text(item.dependent.name))));
}
