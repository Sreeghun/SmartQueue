import type {Booking} from "../../../packages/schedule-client/index";

export const activeAppointment=(status:string)=>["confirmed","checked_in","serving"].includes(status);
const terminal=new Set(["completed","cancelled","no_show","skipped"]);
export type HistorySection={key:"attention"|"upcoming"|"past";title:string;items:Booking[]};
export function appointmentSections(bookings:Booking[],now:number):HistorySection[]{
  const sections:HistorySection[]=[{key:"attention",title:"In progress or needs attention",items:[]},{key:"upcoming",title:"Upcoming appointments",items:[]},{key:"past",title:"Past appointments",items:[]}];
  const seen=new Set<string>();
  for(const b of bookings){
    if(seen.has(b.id))continue;
    seen.add(b.id);
    const start=Date.parse(b.slot.starts_at);
    const target=terminal.has(b.status)?2:b.status==="confirmed"&&Number.isFinite(start)&&start>now?1:0;
    sections[target].items.push(b);
  }
  for(const section of sections)section.items.sort((a,b)=>{
    const left=Date.parse(a.slot.starts_at),right=Date.parse(b.slot.starts_at);
    if(!Number.isFinite(left)||!Number.isFinite(right))return Number.isFinite(left)?-1:Number.isFinite(right)?1:a.id.localeCompare(b.id);
    return (section.key==="past"?right-left:left-right)||a.id.localeCompare(b.id);
  });
  return sections;
}
export function appointmentStatus(status:string):string{
  switch(status){case "confirmed":return "Confirmed";case "checked_in":return "Checked in";case "serving":return "In service";case "completed":return "Completed";case "cancelled":return "Cancelled";case "no_show":return "No-show";case "skipped":return "Skipped";default:return "Status unavailable";}
}
export function deadlineLabel(booking:Pick<Booking,"status"|"deadline"|"risk">):string|null{
  if(!activeAppointment(booking.status)||!booking.deadline)return null;
  switch(booking.risk){case "on_track":return "Estimated within deadline";case "tight":return "Deadline is tight";case "at_risk":return "Deadline at risk";default:return "Deadline assessment unavailable";}
}
export function safeAppointmentTime(value:string|null|undefined,zone:string):string|null{
  if(!value||!Number.isFinite(Date.parse(value)))return null;
  try{return new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:zone}).format(new Date(value));}catch{return null;}
}
export function finishLabel(booking:Booking):string{
  const zone=booking.slot.timezone;
  if(booking.status==="completed")return booking.actual_finish?`Finished ${safeAppointmentTime(booking.actual_finish,zone)??"at an unavailable time"}`:"Completed · actual finish unavailable";
  if(!activeAppointment(booking.status))return "";
  const first=safeAppointmentTime(booking.slot.estimated_finish,zone),last=safeAppointmentTime(booking.slot.upper_finish,zone);
  if(!first||!last||Date.parse(booking.slot.upper_finish)<Date.parse(booking.slot.estimated_finish))return "Estimated finish unavailable";
  return `Estimated finish ${first} – ${last} (not guaranteed)`;
}
