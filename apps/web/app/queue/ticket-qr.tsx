"use client";

import { QrSymbol } from "./qr-symbol";

export function TicketQr({reference}:{reference:string}){
  if(typeof window==="undefined"||!/^[A-Za-z0-9_-]{43}$/.test(reference))return null;
  const url=new URL("/ticket-status",window.location.origin);
  url.hash=reference;
  return <figure className="wf-ticket-qr">
    <QrSymbol value={url.href} label="QR code to check this ticket status"/>
    <figcaption>Scan to check this ticket only.</figcaption>
    <a href={url.href} target="_blank" rel="noreferrer" className="wf-ticket-qr-link">Open ticket status</a>
  </figure>;
}
