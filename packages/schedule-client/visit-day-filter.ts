export function isVisitDay(value:string):boolean{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith("0000"))return false;
  const timestamp=Date.parse(value+"T00:00:00Z");
  return Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===value;
}
export function visitDayParam(value:string):string{
  return isVisitDay(value)?"&visit_day="+value:"";
}
