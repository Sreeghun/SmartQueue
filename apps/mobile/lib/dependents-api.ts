import {ApiFailure, request, riskFor} from "../../../packages/schedule-client/index.ts";
import type {Dependent, Slot} from "../../../packages/schedule-client/index.ts";

const endpoint="/account/dependents";

export async function listDependents(base:string,token:string,signal?:AbortSignal){
  const result=await request<{items:Dependent[]}>(base,endpoint,{token,signal});
  if(!Array.isArray(result?.items))throw new Error("Could not load dependent profiles.");
  return result.items;
}

export function createDependent(base:string,token:string,name:string,signal?:AbortSignal){
  const clean=name.trim();
  if(!clean||Array.from(clean).length>80)throw new Error("Enter a name of up to 80 characters.");
  return request<Dependent>(base,endpoint,{token,signal,method:"POST",body:{name:clean,confirm_authority:true}});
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
