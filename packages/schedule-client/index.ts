export type Slot = {id:string; tenant_id:string; professional_id?:string; service_id?:string; business:string; branch_name?:string|null; price_minor?:number|null; price_currency?:"INR"|null; category:string; timezone:string; professional:string; specialty:string; service:string; starts_at:string; ends_at:string; duration_min:number; buffer_min:number; allocation:string; available:boolean; published:boolean; estimated_start:string; estimated_finish:string; upper_finish:string};
export type Dependent = {id:string;name:string};
export type Booking = {dependent?:Dependent|null;id:string; token_number:number; ahead:number|null; slot:Slot; source:string; status:string; deadline:string|null; risk:string; actual_start:string|null; actual_finish:string|null; version:number; counter_id?:string|null; call_held?:boolean};
export type GroupBookingRequest = {
  items: {slot_id: string; dependent_id?: string | null}[];
  deadline?: string | null;
  accept_risk?: boolean;
};
type GroupFinishEstimate = {
  estimated_finish: string;
  upper_finish: string;
  deadline: string | null;
  risk: string;
};
export type GroupBookingPreview = GroupFinishEstimate & {slots: Slot[]};
export type GroupBookingReceipt = GroupFinishEstimate & {id: string; items: Booking[]};
export const bookingGroupsPath = "/schedule/booking-groups";
export type Tenant = {id:string; name:string; role:string; timezone:string; status?:string};
export type ServiceMode = "hybrid" | "appointment_only" | "queue_only";
export type Service = {id:string; name:string; duration_min:number; capacity:number; active:boolean; mode?:ServiceMode; mode_version?:number; price_minor?:number|null; price_version?:number};
export type Professional = {id:string; name:string; specialty:string};
export type Session = {access_token:string; expires_at:string; user_id:string};
export class ApiFailure extends Error {
  readonly status:number;
  readonly code:string;
  readonly retryAfter?:number;
  constructor(status:number, code:string, message:string, retryAfter?:number) { super(message); this.status=status; this.code=code; this.retryAfter=retryAfter; }
}
export async function request<T>(base:string, path:string, options:{token?:string; tenant?:string; key?:string; method?:string; body?:unknown; signal?:AbortSignal}={}):Promise<T> {
  const headers:Record<string,string>={Accept:"application/json"};
  if(options.token) headers.Authorization=`Bearer ${options.token}`;
  if(options.tenant) headers["X-Tenant-ID"]=options.tenant;
  if(options.key) headers["Idempotency-Key"]=options.key;
  if(options.body!==undefined) headers["Content-Type"]="application/json";
  const response=await fetch(`${base.replace(/\/$/,"")}/api/v1${path}`,{method:options.method??"GET",headers,body:options.body===undefined?undefined:JSON.stringify(options.body),signal:options.signal,cache:"no-store"});
  if(!response.ok){const data=await response.json().catch(()=>null);throw new ApiFailure(response.status,typeof data?.code==="string"?data.code:"HTTP_ERROR",typeof data?.message==="string"?data.message:`Request failed (${response.status}).`);}
  return await response.json() as T;
}
export const formatTime=(value:string,timezone?:string)=>new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:timezone}).format(new Date(value));
export function riskFor(slot:Slot,deadline:string):"none"|"at_risk"|"tight"|"on_track"{
  if(!deadline)return "none";
  const target=new Date(deadline).getTime();
  if(!Number.isFinite(target))return "none";
  if(new Date(slot.estimated_finish).getTime()>target)return "at_risk";
  return new Date(slot.upper_finish).getTime()>target?"tight":"on_track";
}

export const professionalKey = (s:Slot) => s.professional_id ?? JSON.stringify([s.professional,s.specialty]);
export const serviceKey = (s:Slot) => s.service_id ?? s.service;
export function localDate(value:string,timezone:string):string {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
  const part=(name:string)=>parts.find(p=>p.type===name)?.value??'';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function groupBusinesses(slots:Slot[]):Slot[][] {
  const groups=new Map<string,Slot[]>();
  for(const s of slots){if(!s.available)continue;const group=groups.get(s.tenant_id)??[];group.push(s);groups.set(s.tenant_id,group);}
  return [...groups.values()].map(group=>group.sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at)||a.id.localeCompare(b.id)));
}
export function choices(slots:Slot[],service:string,professional:string,day:string):Slot[] {
  return slots.filter(s=>s.available&&(!service||serviceKey(s)===service)&&(!professional||professionalKey(s)===professional)&&(!day||localDate(s.starts_at,s.timezone)===day));
}
/** Filter only customer-visible availability; never use private inventory identifiers. */
export function availableLocations(slots: readonly Slot[]): {value: string; label: string}[] {
  const names = new Set(slots.filter(slot => slot.available).map(slot => slot.branch_name ?? null));
  return [...names].sort((a, b) => a === null ? 1 : b === null ? -1 : a.localeCompare(b))
    .map(name => ({value: JSON.stringify(name), label: name ?? "No branch listed"}));
}
export function slotsAtLocation(slots: readonly Slot[], location: string): Slot[] {
  return slots.filter(slot => slot.available && (!location || JSON.stringify(slot.branch_name ?? null) === location));
}
export function deadlineValid(slot:Slot,deadline:string):boolean {
  return !deadline || (Number.isFinite(Date.parse(deadline)) && Date.parse(deadline)>Date.parse(slot.starts_at));
}
export function deviceDateTime(value:string):string {
  const d=new Date(value);const pad=(n:number)=>String(n).padStart(2,'0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function tokenLabel(number:number):string {
  return Number.isSafeInteger(number)&&number>0?`WF-${String(number).padStart(4,"0")}`:"Token unavailable";
}

/** Calendar arithmetic in civil dates, not device-local 24-hour increments. */
export function calendarDays(first:string,count=60):string[] {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(first)||!Number.isInteger(count)||count<1||count>366)return [];
  const start=new Date(`${first}T12:00:00Z`);
  if(!Number.isFinite(start.getTime())||start.toISOString().slice(0,10)!==first)return [];
  return Array.from({length:count},(_,i)=>new Date(start.getTime()+i*86400000).toISOString().slice(0,10));
}
export function catalogDayPath(tenant:string,day:string):string {
  return `/schedule/catalog?limit=100&tenant_id=${encodeURIComponent(tenant)}&day=${encodeURIComponent(day)}`;
}
export type RecurringRule={id:string;branch_id?:string|null;resource_id?:string|null;professional_id:string;service_id:string;first_date:string;opens:string;closes:string;weekdays:number[];break_start:string|null;break_end:string|null;buffer_min:number;walk_in_every:number;horizon_days:number;closed_dates:string[];active:boolean;next_refresh_at:string;created:number;existing:number;conflicts:number;skipped_days:number};
