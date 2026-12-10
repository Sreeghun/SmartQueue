import {listedPrice} from "../../../../packages/schedule-client/service-price.ts";

export type DiscoveryOrder="soonest"|"price";
type Summary={id:string;tenant_id:string;starts_at:string;price_currency?:"INR"|null;price_minor?:number|null};

const compareId=(a:string,b:string)=>a<b?-1:a>b?1:0;
const displayedPrice=(summary:Summary)=>{
  const amount=summary.price_minor;
  return summary.price_currency==="INR"&&typeof amount==="number"&&listedPrice(amount)!==null?amount:null;
};

/** Reorder existing result groups. Their representative service/time never changes. */
export function orderDiscovery<T extends Summary>(groups:T[][],order:DiscoveryOrder):T[][]{
  if(order==="soonest")return groups;
  return groups.map(group=>({group,summary:group[0],price:displayedPrice(group[0])}))
    .sort((a,b)=>{
      if(a.price===null&&b.price!==null)return 1;
      if(a.price!==null&&b.price===null)return -1;
      return (a.price??0)-(b.price??0)||
        Date.parse(a.summary.starts_at)-Date.parse(b.summary.starts_at)||
        compareId(a.summary.id,b.summary.id)||compareId(a.summary.tenant_id,b.summary.tenant_id);
    }).map(({group})=>group);
}
