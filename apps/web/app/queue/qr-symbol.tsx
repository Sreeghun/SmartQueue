"use client";

import qrCode from "qrcode-generator";
import "./ticket-qr.css";

export function QrSymbol({value,label}:{value:string;label:string}){
  const qr=qrCode(0,"M");
  qr.addData(value);
  qr.make();
  const size=qr.getModuleCount();
  const cells:string[]=[];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(qr.isDark(y,x))cells.push(`M${x+4} ${y+4}h1v1h-1z`);
  return <svg role="img" aria-label={label} viewBox={`0 0 ${size+8} ${size+8}`}
    shapeRendering="crispEdges" className="wf-ticket-qr-symbol">
    <rect width={size+8} height={size+8} fill="white"/>
    <path d={cells.join("")} fill="black"/>
  </svg>;
}
