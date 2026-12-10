import type { Slot } from "../../lib/schedule-api";

export class InvalidCatalog extends Error {}

const id=(value:unknown):value is string=>typeof value==="string"&&/^[a-z0-9_-]{1,80}$/i.test(value);
const text=(value:unknown,max=200):value is string=>typeof value==="string"&&value.length<=max*2&&[...value].length<=max;
const integer=(value:unknown,minimum:number):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=minimum;
const time=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));

/** The catalog is display data, never booking authority. An invalid row makes the snapshot unavailable. */
export function catalogResponse(payload:unknown,scope?:{business:string;day:string;contextual?:boolean}):Slot[]{
  if(!Array.isArray(payload)||payload.length>100)throw new InvalidCatalog();
  const seen=new Set<string>();
  const zones=new Map<string,Intl.DateTimeFormat>();
  const rows:Slot[]=[];
  for(const value of payload as unknown[]){
    if(!value||typeof value!=="object")throw new InvalidCatalog();
    const row=value as Partial<Slot>;
    if(!id(row.id)||seen.has(row.id)||!id(row.tenant_id)||
      (row.professional_id!==undefined&&!id(row.professional_id))||(row.service_id!==undefined&&!id(row.service_id))||
      !text(row.business)||!text(row.category)||!text(row.professional)||!text(row.specialty)||!text(row.service)||
      !text(row.timezone,128)||!row.timezone.trim()||(row.branch_name!=null&&!text(row.branch_name))||
      (row.price_minor!=null&&!integer(row.price_minor,0))||(row.price_currency!=null&&row.price_currency!=="INR")||
      !time(row.starts_at)||!time(row.ends_at)||!time(row.estimated_start)||!time(row.estimated_finish)||!time(row.upper_finish)||
      !integer(row.duration_min,1)||!integer(row.buffer_min,0)||row.allocation!=="appointment"||
      typeof row.available!=="boolean"||typeof row.published!=="boolean")throw new InvalidCatalog();
    seen.add(row.id);
    // Existing deep links only show matching published contextual rows. Ordinary
    // scoped reads treat a mismatched tenant as an unavailable snapshot.
    if(!row.published||(scope&&row.tenant_id!==scope.business)){
      if(scope?.contextual)continue;
      throw new InvalidCatalog();
    }
    try{
      let zone=zones.get(row.timezone);
      if(!zone){
        zone=new Intl.DateTimeFormat("en-CA",{timeZone:row.timezone,year:"numeric",month:"2-digit",day:"2-digit"});
        zones.set(row.timezone,zone);
      }
      if(scope){
        const parts=zone.formatToParts(Date.parse(row.starts_at));
        const part=(name:string)=>parts.find(value=>value.type===name)?.value??"";
        if(`${part("year")}-${part("month")}-${part("day")}`!==scope.day){
          if(scope.contextual)continue;
          throw new InvalidCatalog();
        }
      }
    }catch{throw new InvalidCatalog();}
    rows.push(row as Slot);
  }
  return rows;
}
