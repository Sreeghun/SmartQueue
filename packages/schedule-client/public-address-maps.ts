/**
 * Construct a user-initiated search URL from already-public, business-entered
 * text. Never append account, booking, referrer or starting-location data.
 * https://developers.google.com/maps/documentation/urls/get-started
 */
export function publicAddressMapsUrl(value:unknown):string|null {
  if(typeof value!=="string"||value.length>480||Array.from(value).length>240||
     /[\p{C}\p{Zl}\p{Zp}]/u.test(value))return null;
  const address=value.trim();
  if(!address)return null;
  const url="https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(address);
  return url.length<=2048?url:null;
}
