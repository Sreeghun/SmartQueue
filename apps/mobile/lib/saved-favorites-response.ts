export type Favorite = {id:string;name:string;category:string};

export const favoriteId = (value:unknown):value is string => typeof value==="string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const plain = (value:unknown,max:number):value is string => typeof value==="string"&&
  !!value.trim()&&Array.from(value).length<=max;
const object = (value:unknown):value is Record<string,unknown> => !!value&&typeof value==="object"&&!Array.isArray(value);

export function readFavoriteList(payload:unknown):Favorite[]{
  if(!Array.isArray(payload)||payload.length>100)throw new Error("Invalid favorites response");
  const ids=new Set<string>();
  return payload.map(row=>{
    if(!object(row)||!favoriteId(row.id)||ids.has(row.id)||!plain(row.name,200)||!plain(row.category,80))throw new Error("Invalid favorite");
    ids.add(row.id);
    return {id:row.id,name:row.category==="unavailable"?"Unavailable business":row.name,category:row.category};
  });
}

export function confirmedFavorite(payload:unknown,expected:boolean):boolean{
  return object(payload)&&payload.saved===expected;
}
