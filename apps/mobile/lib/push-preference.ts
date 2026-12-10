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
