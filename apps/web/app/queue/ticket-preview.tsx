"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import "./ticket-print.css";
import { TicketQr } from "./ticket-qr";

export function TicketPreview({label,businessDate,reference,referencePending,referenceFailed,onClose}:{
  label:string;businessDate:string;reference?:string;referencePending:boolean;referenceFailed:boolean;onClose:()=>void;
}){
  const title=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const current=dialog.current;
    if(current&&!current.open)current.showModal();
  },[]);
  return createPortal(<dialog ref={dialog} onClose={onClose} aria-labelledby={title} data-wf-ticket>
    <header className="wf-ticket-screen"><h2 id={title}>Walk-in ticket preview</h2>
      <p>Only this ticket will be printed.</p></header>
    <article className="wf-ticket-paper" aria-label="Printable walk-in ticket">
      <p className="wf-ticket-brand">WINTERFELL</p>
      <p>Walk-in ticket</p>
      <strong>{label}</strong>
      <p><time dateTime={businessDate}>{businessDate}</time></p>
      <p>Wait for your number to be called. This ticket is not an appointment.</p>
      {reference&&<TicketQr reference={reference}/>}
      {referencePending&&<p className="wf-ticket-screen" role="status">Preparing the private status link…</p>}
      {referenceFailed&&<p className="wf-ticket-screen" role="status">Status link unavailable. You can still print the ticket number.</p>}
    </article>
    <div className="sq-actions wf-ticket-screen">
      <button type="button" className="sq-primary" onClick={()=>window.print()}>Print ticket</button>
      <button type="button" className="sq-outline" onClick={()=>dialog.current?.close()}>Close preview</button>
    </div>
  </dialog>,document.body);
}
