"use client";

import qrCode from "qrcode-generator";
import "./ticket-qr.css";

export function TicketQr({reference}:{reference:string}){
  if(typeof window==="undefined"||!/^[A-Za-z0-9_-]{43}$/.test(reference))return null;
  const url=new URL("/ticket-status",window.location.origin);
  url.hash=reference;
  const qr=qrCode(0,"M");
  qr.addData(url.href);
  qr.make();
  const n=qr.getModuleCount();
  const cells:string[]=[];
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))cells.push(`M${x+4} ${y+4}h1v1h-1z`);
  return <figure className="wf-ticket-qr">
    <svg role="img" aria-label="QR code to check this ticket status" viewBox={`0 0 ${n+8} ${n+8}`}
      shapeRendering="crispEdges" className="wf-ticket-qr-symbol">
      <rect width={n+8} height={n+8} fill="white"/>
      <path d={cells.join("")} fill="black"/>
    </svg>
    <figcaption>Scan to check this ticket only.</figcaption>
    <a href={url.href} target="_blank" rel="noreferrer" className="wf-ticket-qr-link">Open ticket status</a>
  </figure>;
}
