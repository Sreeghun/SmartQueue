const maxPreview=4*1024*1024;

export async function boundedPng(response:Response){
  const length=response.headers.get("Content-Length");
  const reader=response.body?.getReader();
  if(!reader)throw new Error("No verified preview was returned.");
  const parts:ArrayBuffer[]=[];
  let total=0;
  try{
    if(response.headers.get("Content-Type")!=="image/png" || (length!==null && (!/^\d+$/.test(length)||Number(length)>maxPreview)))throw new Error("Invalid verified PNG.");
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>maxPreview)throw new Error("Verified PNG exceeded the preview limit.");
      parts.push(Uint8Array.from(value).buffer);
    }
    if(total===0||(length!==null&&Number(length)!==total))throw new Error("Incomplete verified PNG.");
    return new Blob(parts,{type:"image/png"});
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
