import {calendarDays, localDate} from "../../../packages/schedule-client/index.ts";
import {estimatedFinishCutoff, localClockPattern} from "../../../packages/schedule-client/finish-filter.ts";

export type DeadlineChoice = {kind:"relative"; minutes:30|60|120} | {kind:"custom"; clock:string; nextDay:boolean} | null;
export type DeadlineValue = {ok:true; value:string} | {ok:false; message:string};

export function localDeadline(start:string,timezone:string,choice:DeadlineChoice):DeadlineValue{
  if(!choice)return {ok:true,value:""};
  const startMs=Date.parse(start);
  if(!Number.isFinite(startMs))return {ok:false,message:"The appointment time is unavailable."};
  if(choice.kind==="relative")return {ok:true,value:new Date(startMs+choice.minutes*60000).toISOString()};
  const clock=choice.clock.trim();
  if(clock.length!==5||!localClockPattern.test(clock))return {ok:false,message:"Enter a time like 14:30."};
  let cutoff:number|null=null;
  try{
    const days=calendarDays(localDate(start,timezone),2);
    cutoff=estimatedFinishCutoff(days[choice.nextDay?1:0]??"",clock,timezone);
  }catch{/* Invalid timezone or local time: never guess an offset. */}
  if(cutoff===null)return {ok:false,message:"That local time does not identify one time. Choose a different time."};
  if(cutoff<=startMs)return {ok:false,message:"Choose a finish-by time after the appointment starts."};
  return {ok:true,value:new Date(cutoff).toISOString()};
}
