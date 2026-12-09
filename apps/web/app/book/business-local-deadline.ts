import {estimatedFinishCutoff} from "../../../../packages/schedule-client/finish-filter.ts";

export function resolveBookingDeadline(value:string,timezone:string):number|null{
  if(value.length!==16||value[10]!=="T")return null;
  return estimatedFinishCutoff(value.slice(0,10),value.slice(11),timezone);
}

export function deadlineFieldValue(instant:number,timezone:string):string{
  if(!Number.isFinite(instant))return "";
  try{
    const format=new Intl.DateTimeFormat("en-GB",{
      timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23",
    });
    const parts=Object.fromEntries(format.formatToParts(instant).map(part=>[part.type,part.value]));
    return parts.year+"-"+parts.month+"-"+parts.day+"T"+parts.hour+":"+parts.minute;
  }catch{return "";}
}
