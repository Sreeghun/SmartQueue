/** Public URL context is a hint, never a reservation or an authority. */
export type ProfileBookingContext={business:string;day:string;professional?:string;branch?:string};
type Row={id:string;tenant_id:string;professional_id?:string;branch_name?:string|null;timezone:string;
  starts_at:string;allocation:string;published?:boolean;available:boolean};
const generic="/book#discover";
const uuid=(value:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const branchLabel=(value:string)=>value.trim()===value&&value.length>0&&Array.from(value).length<=120
  &&Array.from(value).every(char=>{const code=char.codePointAt(0)??0;return code>=32&&code!==127&&code!==0xfffd;});
function civilDay(value:string):boolean{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=Date.parse(value+"T00:00:00Z");
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
export function tenantDay(value:number,timezone:string):string|null{
  try{
    if(!timezone||!Number.isFinite(value))return null;
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(value);
    const part=(name:string)=>parts.find(p=>p.type===name)?.value??"";
    return `${part("year")}-${part("month")}-${part("day")}`;
  }catch{return null;}
}
function supportedDay(day:string,timezone:string,now:number){
  const today=tenantDay(now,timezone);
  if(!today||!civilDay(day))return false;
  const offset=(Date.parse(day)-Date.parse(today))/86_400_000;
  return offset>=0&&offset<366; // Existing booking calendar shows 366 civil days.
}
export function parseProfileBookingContext(search:string):{kind:"none"}|{kind:"invalid"}|{kind:"context";context:ProfileBookingContext}{
  if(!search||search==="?")return {kind:"none"};
  // URLSearchParams tolerates malformed escapes; reject them rather than normalize.
  try{decodeURIComponent(search);}catch{return {kind:"invalid"};}
  const params=new URLSearchParams(search);
  const allowed=new Set(["business","day","professional","branch"]);
  for(const key of params.keys())if(!allowed.has(key)||params.getAll(key).length!==1)return {kind:"invalid"};
  const business=params.get("business"),day=params.get("day"),professional=params.get("professional"),branch=params.get("branch");
  if(!business||!uuid(business)||!day||!civilDay(day)
    ||(professional!==null&&!uuid(professional))||(branch!==null&&!branchLabel(branch)))return {kind:"invalid"};
  return {kind:"context",context:{business:business.toLowerCase(),day,
    ...(professional!==null?{professional:professional.toLowerCase()}:{}),...(branch!==null?{branch}:{})}};
}
export function contextualAppointments<T extends Row>(rows:readonly T[],context:ProfileBookingContext,now:number):T[]{
  if(!Array.isArray(rows))return [];
  return rows.filter(row=>row&&typeof row.id==="string"&&row.id.length>0
    &&rows.filter(other=>other?.id===row.id).length===1
    &&row.tenant_id===context.business&&row.published===true&&row.available===true&&row.allocation==="appointment"
    &&Date.parse(row.starts_at)>now&&supportedDay(context.day,row.timezone,now)
    &&tenantDay(Date.parse(row.starts_at),row.timezone)===context.day
    &&(context.professional===undefined||row.professional_id===context.professional)
    &&(context.branch===undefined||row.branch_name===context.branch));
}
export function profileBookingHref(rows:readonly Row[],business:string,timezone:string,receivedAt:number,
  filters:{professional?:string;branch?:string}={},now=Date.now()):string{
  if(!Array.isArray(rows)||!uuid(business)||!Number.isFinite(receivedAt)||receivedAt>now||now-receivedAt>=60_000)return generic;
  for(const row of rows){
    if(!row)continue;
    const day=tenantDay(Date.parse(row.starts_at),timezone);
    if(!day||row.timezone!==timezone)continue;
    const params=new URLSearchParams({business,day,...filters});
    const parsed=parseProfileBookingContext(params.toString());
    if(parsed.kind==="context"&&contextualAppointments(rows,parsed.context,now).some(candidate=>candidate.id===row.id))
      return "/book?"+params.toString()+"#discover";
  }
  return generic;
}
