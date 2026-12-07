"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import "./ticket-print.css";

export function TicketPreview({label,businessDate,onClose}:{
  label:string;businessDate:string;onClose:()=>void;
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
    </article>
    <div className="sq-actions wf-ticket-screen">
      <button type="button" className="sq-primary" onClick={()=>window.print()}>Print ticket</button>
      <button type="button" className="sq-outline" onClick={()=>dialog.current?.close()}>Close preview</button>
    </div>
  </dialog>,document.body);
}
