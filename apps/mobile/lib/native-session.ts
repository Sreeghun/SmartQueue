import type {Session} from "../../../packages/schedule-client/index.ts";

export type SecureSessionStorage = {
  available:()=>Promise<boolean>;
  read:(key:string)=>Promise<string|null>;
  write:(key:string,value:string)=>Promise<void>;
  remove:(key:string)=>Promise<void>;
};
export type RestoreResult = {status:"restored";session:Session} | {status:"empty"|"retry"|"unavailable"};
const key="winterfell.native.session.v1";
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tombstone="signed-out";

export function nativeSessionEndpoint(value:string):string|null{
  try{
    const url=new URL(value);
    if(url.protocol!=="https:"||!url.hostname||url.username||url.password||url.search||url.hash)return null;
    return url.href.replace(/\/+$/,"");
  }catch{return null;}
}
export function validNativeSession(value:unknown, now=Date.now()):value is Session{
  if(typeof value!=="object"||!value)return false;
  const s=value as Record<string,unknown>;
  return typeof s.access_token==="string"&&tokenPattern.test(s.access_token)
    && typeof s.user_id==="string"&&idPattern.test(s.user_id)
    && typeof s.expires_at==="string"&&s.expires_at.length<=40&&Date.parse(s.expires_at)>now;
}

export function sessionVault(storage:SecureSessionStorage|null,base:string,clock=Date.now){
  const endpoint=nativeSessionEndpoint(base);
  let tail:Promise<unknown>=Promise.resolve();
  function serialized<T>(op:()=>Promise<T>):Promise<T>{
    const next=tail.then(op);
    tail=next.catch(()=>undefined);
    return next;
  }
  async function clear():Promise<boolean>{
    if(!storage)return true;
    // First overwrite the bearer with a non-restorable marker. Either successful
    // overwrite or deletion is sufficient; never silently retain a usable secret.
    const invalidated=await storage.write(key,tombstone).then(()=>true,()=>false);
    const removed=await storage.remove(key).then(()=>true,()=>false);
    return invalidated||removed;
  }
  return {
    enabled:Boolean(storage&&endpoint),
    forget:()=>serialized(clear),
    save:(session:Session)=>serialized(async()=>{
      if(!storage||!endpoint)return false;
      try{
        if(!validNativeSession(session,clock())||!await storage.available()){
          await clear();
          return false;
        }
        await storage.write(key,JSON.stringify({endpoint,session:{
          access_token:session.access_token,expires_at:session.expires_at,user_id:session.user_id,
        }}));
        return true;
      }catch{
        await clear();
        return false;
      }
    }),
    restore:(authorize:(token:string)=>Promise<"valid"|"revoked">)=>serialized(async():Promise<RestoreResult>=>{
      if(!storage||!endpoint)return {status:"empty"};
      let raw:string|null;
      try{
        if(!await storage.available())return {status:"unavailable"};
        raw=await storage.read(key);
      }catch{return {status:"unavailable"};}
      if(!raw||raw===tombstone)return {status:"empty"};
      let stored:{endpoint?:unknown;session?:unknown}|undefined;
      try{if(raw.length<=1024)stored=JSON.parse(raw);}catch{/* discard damaged entry */}
      const candidate=stored?.session;
      if(stored?.endpoint!==endpoint||!validNativeSession(candidate,clock())){
        return {status:await clear()?"empty":"unavailable"};
      }
      let verdict:"valid"|"revoked";
      try{verdict=await authorize(candidate.access_token);}catch{return {status:"retry"};}
      if(verdict!=="valid"||!validNativeSession(candidate,clock()))return {status:await clear()?"empty":"unavailable"};
      return {status:"restored",session:candidate};
    }),
  };
}
