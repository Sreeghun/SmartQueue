import {ApiFailure} from "../../../packages/schedule-client/index.ts";

export type AccountSession={session_id:string;created_at:string;expires_at:string;current:boolean};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateSessions(value:unknown):AccountSession[]{
  if(!Array.isArray(value)||value.length<1||value.length>50)throw new Error("Session list is unavailable.");
  const seen=new Set<string>();
  let current=0;
  const rows:AccountSession[]=value.map(row=>{
    if(!row||typeof row!=="object"||typeof row.session_id!=="string"||!uuid.test(row.session_id)||seen.has(row.session_id.toLowerCase())||
      typeof row.current!=="boolean"||typeof row.created_at!=="string"||typeof row.expires_at!=="string"||
      !Number.isFinite(Date.parse(row.created_at))||!Number.isFinite(Date.parse(row.expires_at))||Date.parse(row.expires_at)<=Date.parse(row.created_at)){
      throw new Error("Session list is unavailable.");
    }
    seen.add(row.session_id.toLowerCase());
    if(row.current)current++;
    return {session_id:row.session_id,created_at:row.created_at,expires_at:row.expires_at,current:row.current};
  });
  if(current!==1)throw new Error("Session list is unavailable.");
  return rows;
}
async function sessionRequest(base:string,path:string,token:string,method:"GET"|"POST",signal?:AbortSignal):Promise<unknown>{
  const response=await fetch(`${base.replace(/\/$/,"")}/api/v1${path}`,{
    method,headers:{Accept:"application/json",Authorization:`Bearer ${token}`},credentials:"omit",redirect:"error",cache:"no-store",signal,
  });
  if(response.redirected)throw new Error("Unexpected session response.");
  if(!response.ok)throw new ApiFailure(response.status,"SESSION_REQUEST_FAILED","Session request failed.");
  return await response.json();
}
export async function listAccountSessions(base:string,token:string,signal?:AbortSignal){
  return validateSessions(await sessionRequest(base,"/auth/sessions",token,"GET",signal));
}
export async function revokeAccountSession(base:string,token:string,session:AccountSession,signal?:AbortSignal){
  if(session.current||!uuid.test(session.session_id))throw new Error("Choose another session to revoke.");
  const receipt=await sessionRequest(base,`/auth/sessions/${session.session_id}/revoke`,token,"POST",signal);
  if(!receipt||typeof receipt!=="object"||!("status" in receipt)||receipt.status!=="revoked")throw new Error("Revocation was not confirmed.");
}
