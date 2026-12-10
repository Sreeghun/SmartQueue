export type DisplayToken = {token_number:number;counter:string;state:"Called"|"Called again"|"On hold"|"Serving"};

/** Accept only the existing token-only public projection. Never render arbitrary counter labels. */
export function displayTokens(value:unknown):DisplayToken[] {
  if(!value||typeof value!=="object"||!("tokens" in value)||!Array.isArray(value.tokens)||value.tokens.length>100)
    throw new Error("Invalid display snapshot");
  const result:DisplayToken[]=[];
  const seen=new Set<number>();
  for(const row of value.tokens){
    if(!row||typeof row!=="object")throw new Error("Invalid display token");
    const {token_number,counter,state}=row as Record<string,unknown>;
    if(typeof token_number!=="number"||!Number.isSafeInteger(token_number)||token_number<=0||seen.has(token_number)
      ||typeof counter!=="string"||!/^Counter [1-9]\d{0,9}$/.test(counter)
      ||(state!=="Called"&&state!=="Called again"&&state!=="On hold"&&state!=="Serving"))throw new Error("Invalid display token");
    seen.add(token_number);
    result.push({token_number,counter,state});
  }
  return result;
}
