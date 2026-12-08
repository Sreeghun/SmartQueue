export const PROFILE_SLOT_LIMIT=20;
export const isBusinessId=(value:string)=>value.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function profilePaths(businessId:string){
  if(!isBusinessId(businessId))throw new Error("Invalid business reference");
  const id=businessId.toLowerCase();
  return {
    profile:`/businesses/${id}/profile`,
    appointments:`/schedule/catalog?tenant_id=${id}&limit=${PROFILE_SLOT_LIMIT}`,
  };
}

type VisibleSlot={id:string;tenant_id:string;allocation:string;available:boolean;starts_at:string};

export function publishedAppointments<T extends VisibleSlot>(slots:T[],businessId:string,now:number):T[]{
  const seen=new Set<string>();
  return slots.filter(slot=>{
    const safe=slot.tenant_id===businessId&&slot.allocation==="appointment"&&slot.available===true
      &&Date.parse(slot.starts_at)>now&&!seen.has(slot.id);
    if(safe)seen.add(slot.id);
    return safe;
  }).sort((left,right)=>Date.parse(left.starts_at)-Date.parse(right.starts_at)).slice(0,PROFILE_SLOT_LIMIT);
}
