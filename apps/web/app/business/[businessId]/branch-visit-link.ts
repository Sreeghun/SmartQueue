import {parseProfileBookingContext,tenantDay} from "../../book/profile-booking-context";
import {branchPath,isBusinessId} from "./profile-data";

/** An exact public branch projection supplies a date hint, not a slot or a booking. */
export function branchVisitHref(
  businessId:string,businessTimezone:string,branch:{name:string;next_appointment:string},receivedAt:number,now=Date.now(),
):string|null{
  if(!isBusinessId(businessId)||!Number.isFinite(receivedAt)||receivedAt>now||now-receivedAt>=60_000)return null;
  try{branchPath(businessId,branch.name);}catch{return null;}
  const start=Date.parse(branch.next_appointment);
  if(!Number.isFinite(start)||start<=now)return null;
  const day=tenantDay(start,businessTimezone),today=tenantDay(now,businessTimezone);
  if(!day||!today)return null;
  const offset=(Date.parse(day)-Date.parse(today))/86_400_000;
  if(!Number.isFinite(offset)||offset<0||offset>=366)return null;
  const search=new URLSearchParams({business:businessId,day,branch:branch.name}).toString();
  return parseProfileBookingContext(search).kind==="context"?"/book?"+search+"#discover":null;
}
