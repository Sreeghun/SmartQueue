import { listedHoursValid, type OpeningInterval } from "../../book/opening-hours";

export type Profile={opening_hours?:OpeningInterval[];id:string;name:string;category:string;description:string;locality:string;timezone:string;rating:number|null;rating_count:number};

const boundedText=(value:unknown,max:number):value is string=>
  typeof value==="string"&&value.length<=max*2&&[...value].length<=max;

/** Accept only the requested public record and fields safe for the page to render. */
export function publicBusinessResponse(payload:unknown,businessId:string):Profile {
  const invalid=()=>new Error("Invalid public business profile");
  if(!payload||typeof payload!=="object"||Array.isArray(payload))throw invalid();
  const {id,name,category,description,locality,timezone,rating,rating_count,opening_hours}=payload as Record<string,unknown>;
  if(id!==businessId||!boundedText(name,160)||!name.trim()||!boundedText(category,80)||!category.trim()||
    !boundedText(description,1000)||!boundedText(locality,200)||!boundedText(timezone,128)||!timezone.trim()||
    typeof rating_count!=="number"||!Number.isSafeInteger(rating_count)||rating_count<0||
    (rating!==null&&(typeof rating!=="number"||!Number.isFinite(rating)||rating<1||rating>5))||
    (rating_count===0)!==(rating===null))throw invalid();
  try{new Intl.DateTimeFormat("en-IN",{timeZone:timezone});}
  catch{throw invalid();}
  let hours:OpeningInterval[]|undefined;
  if(opening_hours!==undefined){
    if(!Array.isArray(opening_hours)||opening_hours.length>14)throw invalid();
    hours=[];
    for(const entry of opening_hours as unknown[]){
      if(!entry||typeof entry!=="object")throw invalid();
      const {weekday,opens_at,closes_at}=entry as Record<string,unknown>;
      if(typeof weekday!=="number"||typeof opens_at!=="string"||typeof closes_at!=="string")throw invalid();
      hours.push({weekday,opens_at,closes_at});
    }
    if(!listedHoursValid(hours))throw invalid();
  }
  return {id:businessId,name,category,description,locality,timezone,rating,rating_count,opening_hours:hours};
}
