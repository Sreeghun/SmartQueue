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

type VisibleSlot={id:string;tenant_id:string;allocation:string;available:boolean;published?:boolean;starts_at:string};

export function publishedAppointments<T extends VisibleSlot>(slots:T[],businessId:string,now:number):T[]{
  const seen=new Set<string>();
  return slots.filter(slot=>{
    const safe=slot.tenant_id===businessId&&slot.allocation==="appointment"&&slot.available===true&&slot.published!==false
      &&Date.parse(slot.starts_at)>now&&!seen.has(slot.id);
    if(safe)seen.add(slot.id);
    return safe;
  }).sort((left,right)=>Date.parse(left.starts_at)-Date.parse(right.starts_at)).slice(0,PROFILE_SLOT_LIMIT);
}


export function professionalPath(businessId:string,professionalId:string):string{
  if(!isBusinessId(businessId)||!isBusinessId(professionalId))throw new Error("Invalid profile reference");
  return `/business/${businessId.toLowerCase()}/professionals/${professionalId.toLowerCase()}`;
}

type ProfessionalSlot=VisibleSlot&{professional_id?:string;professional:string;published:boolean};

export function listedProfessionals<T extends ProfessionalSlot>(slots:T[],businessId:string,now:number){
  const byId=new Map<string,{id:string;name:string}>();
  for(const slot of publishedAppointments(slots,businessId,now)){
    const id=slot.professional_id;
    if(slot.published===true&&id&&isBusinessId(id)&&slot.professional.trim()&&!byId.has(id))
      byId.set(id,{id,name:slot.professional});
  }
  return Array.from(byId.values());
}

export function professionalAppointments<T extends ProfessionalSlot>(
  slots:T[],businessId:string,professionalId:string,now:number,
):T[]{
  if(!isBusinessId(professionalId))return [];
  return publishedAppointments(slots,businessId,now).filter(slot=>
    slot.published===true&&slot.professional_id===professionalId&&slot.professional.trim());
}

export function branchesPath(businessId:string,name?:string):string{
  if(!isBusinessId(businessId))throw new Error("Invalid business reference");
  const path=`/businesses/${businessId.toLowerCase()}/branches`;
  return name===undefined?path:path+"?"+new URLSearchParams({name});
}

function branchRef(name:string):string{
  return Array.from(new TextEncoder().encode(name),part=>part.toString(16).padStart(2,"0")).join("");
}

export function branchNameForRef(ref:string):string|null{
  if(ref.length<2||ref.length>960||ref.length%2!==0||/[^0-9a-f]/.test(ref))return null;
  try{
    const name=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(
      Uint8Array.from(ref.match(/../g)??[],pair=>Number.parseInt(pair,16)));
    return name.trim()===name&&name.length>0&&Array.from(name).length<=120
      && !/[\u0000-\u001f\u007f]/.test(name)&&branchRef(name)===ref?name:null;
  }catch{return null;}
}

export function branchPath(businessId:string,name:string):string{
  const ref=branchRef(name);
  if(!isBusinessId(businessId)||branchNameForRef(ref)!==name)throw new Error("Invalid branch reference");
  return `/business/${businessId.toLowerCase()}/branches/${ref}`;
}


/** These are public catalog comparisons, not verified practitioner directories. */
export function professionalComparison<T extends ProfessionalSlot & {service:string;timezone:string;branch_name?:string|null}>(
  slots:T[],businessId:string,now:number,
){
  const eligible=publishedAppointments(slots,businessId,now).filter(s=>s.published===true);
  return listedProfessionals(eligible,businessId,now).map(person=>{
    const appointments=eligible.filter(s=>s.professional_id===person.id);
    return {...person,next:appointments[0],services:[...new Set(appointments.map(s=>s.service))],
      branches:[...new Set(appointments.flatMap(s=>s.branch_name?[s.branch_name]:[]))]};
  });
}
export type BranchAvailability={name:string;timezone:string;next_appointment:string};
export function visibleBranches(branches:BranchAvailability[],now:number):BranchAvailability[]{
  return branches.filter(b=>typeof b.name==="string"&&branchNameForRef(branchRef(b.name))===b.name&&Date.parse(b.next_appointment)>now&&validZone(b.timezone))
    .filter((b,i,all)=>all.findIndex(other=>other.name===b.name)===i)
    .sort((a,b)=>Date.parse(a.next_appointment)-Date.parse(b.next_appointment)||a.name.localeCompare(b.name));
}
function validZone(zone:string):boolean{
  try{if(!zone)return false;new Intl.DateTimeFormat("en-IN",{timeZone:zone});return true;}catch{return false;}
}
// The public catalog and branch endpoints expose only snapshots. Do not keep
// presenting a passed start time, or a snapshot older than one minute.
export function availabilityLifetime(rows:unknown,now:number):number{
  if(!Array.isArray(rows))return 0;
  let limit=60_000;
  for(const row of rows){
    if(!row||typeof row!=="object")continue;
    const timestamp=Date.parse(row.starts_at??row.next_appointment??"");
    if(Number.isFinite(timestamp)&&timestamp>now)limit=Math.min(limit,timestamp-now);
  }
  return limit;
}
