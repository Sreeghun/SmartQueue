export type CalendarInterval={id:string;starts_at:string;allocation:string;available:boolean;published:boolean;professional:string;service:string};
export function shiftCalendarDay(date:string,days:number):string {
  const value=new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate()+days);
  return value.toISOString().slice(0,10);
}
export function businessDay(value:string,zone:string):string {
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(value));
  const part=(type:string)=>parts.find(p=>p.type===type)?.value??"";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function calendarIntervals<T extends CalendarInterval>(slots:T[],day:string,zone:string,capacity:string):T[]{
  return slots.filter(slot=>Number.isFinite(Date.parse(slot.starts_at))&&businessDay(slot.starts_at,zone)===day&&(capacity==="all"||slot.allocation===capacity))
    .sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at)||a.id.localeCompare(b.id));
}
export function intervalState(slot:CalendarInterval):string {
  const lane=slot.allocation==="walk_in"?"Walk-in reserve":slot.allocation==="recovery"?"Recovery reserve":"Appointment";
  return `${lane} · ${slot.available?"Open":"Unavailable"} · ${slot.published?"Published":"Internal"}`;
}
export function timeBand(value:string,zone:string):string {
  // Offset disambiguates the repeated local hour on the autumn DST transition.
  return new Intl.DateTimeFormat("en-IN",{timeZone:zone,hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZoneName:"shortOffset"}).format(new Date(value));
}
