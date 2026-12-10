import { listedHoursValid, type OpeningInterval } from "../../book/opening-hours";
import { branchPath, isBusinessId, PROFILE_SLOT_LIMIT } from "./profile-data";

export type PublicBranch={
  opening_hours?:OpeningInterval[];
  public_address?:string|null;
  name:string;
  timezone:string;
  next_appointment:string;
};

export type PublicTime={
  id:string;tenant_id:string;professional_id?:string;service:string;professional:string;specialty:string;
  branch_name?:string|null;timezone:string;starts_at:string;allocation:"appointment";available:boolean;published?:boolean;
};

const invalid=()=>new Error("Invalid public availability preview");
const text=(value:unknown,max:number):value is string=>
  typeof value==="string"&&value.length<=max*2&&[...value].length<=max;
const label=(value:unknown,max:number):value is string=>text(value,max)&&value.trim().length>0;
const stamp=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
function checkZone(value:unknown,zones:Set<string>):string {
  if(!label(value,128))throw invalid();
  if(!zones.has(value)){
    try{new Intl.DateTimeFormat("en-IN",{timeZone:value});}
    catch{throw invalid();}
    zones.add(value);
  }
  return value;
}

function openingHours(payload:unknown):OpeningInterval[]|undefined {
  if(payload===undefined)return undefined;
  if(!Array.isArray(payload)||payload.length>14)throw invalid();
  const rows:OpeningInterval[]=[];
  for(const entry of payload as unknown[]){
    if(!entry||typeof entry!=="object")throw invalid();
    const {weekday,opens_at,closes_at}=entry as Record<string,unknown>;
    if(typeof weekday!=="number"||typeof opens_at!=="string"||typeof closes_at!=="string")throw invalid();
    rows.push({id,tenant_id,professional_id,service,professional,specialty:specialty??"",branch_name,
      timezone:checkZone(timezone,zones),starts_at,allocation,available,published});
  }
  if(hasForeign&&!hasLocal)throw invalid();
  return rows;
}
