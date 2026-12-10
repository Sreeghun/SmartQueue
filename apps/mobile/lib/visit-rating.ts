export function readVisitStars(payload:unknown):number|null|undefined{
  if(payload===null||typeof payload!=="object"||Array.isArray(payload)||!("stars" in payload))return undefined;
  const {stars}=payload;
  if(stars===null)return null;
  return typeof stars==="number"&&Number.isInteger(stars)&&stars>=1&&stars<=5?stars:undefined;
}
