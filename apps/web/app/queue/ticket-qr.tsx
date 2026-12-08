"use client";

import { QrSymbol } from "./qr-symbol";

export function TicketQr({reference,labels={qr:"QR code to check this ticket status",scan:"Scan to check this ticket only.",link:"Open ticket status"}}:{reference:string;labels?:{qr:string;scan:string;link:string}}){
  if(typeof window==="undefined"||!/^[A-Za-z0-9_-]{43}$/.test(reference))return null;
  const url=new URL("/ticket-status",window.location.origin);
  url.hash=reference;
  return <figure className="wf-ticket-qr">
    <QrSymbol value={url.href} label={labels.qr}/>
    <figcaption>{labels.scan}</figcaption>
    <a href={url.href} target="_blank" rel="noreferrer" className="wf-ticket-qr-link">{labels.link}</a>
  </figure>;
}
