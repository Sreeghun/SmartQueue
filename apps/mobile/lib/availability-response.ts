import type {Slot} from "../../../packages/schedule-client/index";
import type {DiscoveryBusiness} from "./saved-discovery";

export class InvalidAvailability extends Error {}
export class InvalidBudgetAvailability extends InvalidAvailability {}

const fail=()=>{throw new InvalidAvailability("Invalid appointment availability.");};
const bounded=(value:unknown,max:number):value is string=>
  typeof value==="string"&&value.length<=2*max&&value.trim().length>0&&[...value].length<=max;
const id=(value:unknown):value is string=>typeof value==="string"&&/^[a-z0-9_-]{1,80}$/i.test(value);
const timestamp=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
const integer=(value:unknown,min:number)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=min;
const formatter=(value:unknown):Intl.DateTimeFormat=>{
  if(!bounded(value,128))return fail();
  try{return new Intl.DateTimeFormat("en-CA",{timeZone:value,year:"numeric",month:"2-digit",day:"2-digit"});}
  catch{return fail();}
};
export const unreadableAvailability=(e:unknown)=>e instanceof InvalidAvailability||e instanceof SyntaxError;

export function readMobileCatalog(payload:unknown,scope?:{business?:string;day?:string;limit?:number;budget?:number|null}):Slot[] {
  if(!Array.isArray(payload)||payload.length>(scope?.limit??100))return fail();
  const seen=new Set<string>(),zones=new Map<string,Intl.DateTimeFormat>();
  for(const value of payload as unknown[]){
    if(!value||typeof value!=="object")return fail();
    const row=value as Partial<Slot>;
    if(!id(row.id)||seen.has(row.id)||!id(row.tenant_id)||(scope?.business!==undefined&&row.tenant_id!==scope.business)||
      (row.professional_id!==undefined&&!id(row.professional_id))||(row.service_id!==undefined&&!id(row.service_id))||
      !bounded(row.business,160)||!bounded(row.category,80)||!bounded(row.professional,160)||!bounded(row.service,160)||
      (row.specialty!==""&&!bounded(row.specialty,120))||
      (row.branch_name!=null&&!bounded(row.branch_name,120))||!bounded(row.timezone,128)||
      (row.price_minor!=null&&!integer(row.price_minor,0))||(row.price_currency!=null&&row.price_currency!=="INR")||
      !timestamp(row.starts_at)||!timestamp(row.ends_at)||!timestamp(row.estimated_start)||
      !timestamp(row.estimated_finish)||!timestamp(row.upper_finish)||!integer(row.duration_min,1)||!integer(row.buffer_min,0)||
      row.allocation!=="appointment"||row.published!==true||typeof row.available!=="boolean")return fail();
    if(scope?.budget!=null&&(row.price_currency!=="INR"||!integer(row.price_minor,0)||
      (row.price_minor as number)>scope.budget))
      throw new InvalidBudgetAvailability("Could not verify these prices against your budget. Check again or clear the budget filter.");
    seen.add(row.id);
    let zone=zones.get(row.timezone);
    if(!zone){zone=formatter(row.timezone);zones.set(row.timezone,zone);}
    if(scope?.day){
      const parts=zone.formatToParts(Date.parse(row.starts_at));
      const part=(key:string)=>parts.find(item=>item.type===key)?.value??"";
      if(`${part("year")}-${part("month")}-${part("day")}`!==scope.day)return fail();
    }
  }
  return payload as Slot[];
}

export function readSavedBusiness(payload:unknown,expectedId:string):DiscoveryBusiness{
  if(!payload||typeof payload!=="object"||!id(expectedId))return fail();
  const {id:businessId,name,category,timezone}=payload as Record<string,unknown>;
  if(businessId!==expectedId||!bounded(name,160)||!bounded(category,80)||!bounded(timezone,128))return fail();
  formatter(timezone);
  return {id:businessId,name,category,timezone};
}
