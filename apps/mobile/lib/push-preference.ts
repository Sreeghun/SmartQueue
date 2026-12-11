export type PushState={available:boolean;enabled:boolean};

export function pushPreferenceMode(platform:string,projectId:string|undefined){
  return platform==="web"?"browser":projectId?.trim()?"native":"unconfigured";
}

export function readPushState(value:unknown,expectedEnabled?:boolean):PushState {
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Invalid push settings.");
  const {available,enabled}=value as Record<string,unknown>;
  if(typeof available!=="boolean"||typeof enabled!=="boolean"||
     (!available&&enabled)||(expectedEnabled!==undefined&&enabled!==expectedEnabled))
    throw new Error("Invalid push settings.");
  return {available,enabled};
}

export const pushStatusTimeoutMs=10_000;

export function checkPushStatus(
  load:(signal:AbortSignal)=>Promise<unknown>,
  finish:(state:PushState|null)=>void,
):()=>void{
  const controller=new AbortController();
  let pending=true;
  const timer=setTimeout(()=>{
    pending=false;
    controller.abort();
    finish(null);
  },pushStatusTimeoutMs);
  function settle(state:PushState|null){
    if(!pending)return;
    pending=false;
    clearTimeout(timer);
    finish(state);
  }
  void load(controller.signal).then(value=>{
    if(pending)settle(readPushState(value));
  }).catch(()=>settle(null));
  return ()=>{
    pending=false;
    clearTimeout(timer);
    controller.abort();
  };
}
