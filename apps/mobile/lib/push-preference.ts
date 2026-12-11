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

export const pushChangeTimeoutMs=15_000;

// A timed-out request may already have committed. Only a new status read can
// reconcile the preference; never retry a PUT or DELETE automatically.
export function beginPushChange(onTimeout:()=>void){
  const controller=new AbortController();
  const timer=setTimeout(()=>{
    controller.abort();
    onTimeout();
  },pushChangeTimeoutMs);
  return {
    signal:controller.signal,
    finish:()=>clearTimeout(timer),
    cancel:()=>{clearTimeout(timer);controller.abort();},
  };
}
