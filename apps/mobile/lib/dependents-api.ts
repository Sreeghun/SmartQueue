import {ApiFailure, request, riskFor} from "../../../packages/schedule-client/index.ts";
import type {Dependent, Slot} from "../../../packages/schedule-client/index.ts";

const endpoint="/account/dependents";

export async function listDependents(base:string,token:string,signal?:AbortSignal){
  return readDependentProfiles(await request<unknown>(base,endpoint,{token,signal}));
}

export function readDependentProfiles(result:unknown):Dependent[]{
  if(result===null||typeof result!=="object"||!("items" in result)||!Array.isArray(result.items)||result.items.length>10){
    throw new Error("Could not load dependent profiles.");
  }
  const seen=new Set<string>();
  const profiles:Dependent[]=[];
  for(const row of result.items){
    const id:unknown=row?.id, name:unknown=row?.name;
    if(typeof id!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(id)||seen.has(id)
      ||typeof name!=="string"||!name.trim()||Array.from(name).length>80
      ||Array.from(name).some(char=>{const n=char.charCodeAt(0);return n<32||n===127||n===8232||n===8233;})){
      throw new Error("Could not load dependent profiles.");
    }
    seen.add(id);
    profiles.push({id,name});
  }
  return profiles;
}

export async function createDependent(base:string,token:string,name:string,signal?:AbortSignal){
  const clean=name.trim();
  if(!clean||Array.from(clean).length>80)throw new Error("Enter a name of up to 80 characters.");
  const receipt=await request<unknown>(base,endpoint,{token,signal,method:"POST",body:{name:clean,confirm_authority:true}});
  const [profile]=readDependentProfiles({items:[receipt]});
  if(profile.name!==clean)throw new Error("Could not confirm the added profile.");
  return profile;
}

export async function archiveDependent(base:string,token:string,id:string,signal?:AbortSignal){
  // Unlike the shared JSON request helper, successful archive responses have no body.
  const response=await fetch(base.replace(/\/$/,"")+"/api/v1"+endpoint+"/"+encodeURIComponent(id),{
    method:"DELETE",headers:{Accept:"application/json",Authorization:`Bearer ${token}`},signal,cache:"no-store",
  });
  if(response.status===204)return;
  const detail=await response.json().catch(()=>null);
  throw new ApiFailure(response.status,typeof detail?.code==="string"?detail.code:"HTTP_ERROR",
    typeof detail?.message==="string"?detail.message:"Could not archive this profile.");
}

export function appointmentRiskReview(
  slot:Slot,deadline:string,account:string|undefined,dependentId?:string,
):string|null{
  if(!account||!slot.available||!deadline||!Number.isFinite(Date.parse(deadline)))return null;
  const risk=riskFor(slot,deadline);
  if(risk!=="tight"&&risk!=="at_risk")return null;
  return JSON.stringify([account,slot.id,slot.starts_at,slot.estimated_start,slot.estimated_finish,
    slot.upper_finish,deadline,dependentId??null]);
}

export function appointmentInput(slotId:string,deadline:string,acceptRisk:boolean,dependentId?:string){
  return {slot_id:slotId,deadline:deadline?new Date(deadline).toISOString():null,accept_risk:acceptRisk,
    ...(dependentId?{dependent_id:dependentId}:{})};
}
