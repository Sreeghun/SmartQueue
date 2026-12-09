import type {Slot} from "./index.ts";

const datePattern=/^\d{4}-\d{2}-\d{2}$/;
export const localClockPattern=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dayMs=86_400_000;

// Resolve a business-local date/time only when the clock identifies one instant.
// Probe the offsets on either side to reject a skipped or repeated clock time.
export function estimatedFinishCutoff(day:string,clock:string,timezone:string):number|null{
  if(!datePattern.test(day)||!localClockPattern.test(clock))return null;
  const wall=Date.parse(day+"T"+clock+":00Z");
  if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,16)!==day+"T"+clock)return null;
  try{
    const format=new Intl.DateTimeFormat("en-GB",{
      timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23",
    });
    const encoded=(ms:number)=>{
      const p=Object.fromEntries(format.formatToParts(ms).map(part=>[part.type,part.value]));
      return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute;
    };
    const matches=new Set<number>();
    for(const sample of [wall-dayMs,wall,wall+dayMs]){
      const offset=Date.parse(encoded(sample)+":00Z")-sample;
      const candidate=wall-offset;
      if(Number.isFinite(candidate)&&encoded(candidate)===day+"T"+clock)matches.add(candidate);
    }
    return matches.size===1?[...matches][0]:null;
  }catch{return null;}
}

// An unknown or internally inconsistent forecast is not a match.
export function fitsEstimatedFinish(slot:Slot,cutoff:number):boolean{
  const start=Date.parse(slot.starts_at), finish=Date.parse(slot.estimated_finish), upper=Date.parse(slot.upper_finish);
  return slot.available===true && Number.isFinite(start) && Number.isFinite(finish)
    && Number.isFinite(upper) && Number.isFinite(cutoff)
    && start < finish && finish <= upper && upper <= cutoff;
}
