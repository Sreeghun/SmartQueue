import {useLayoutEffect,useRef} from "react";
import {Check} from "lucide-react";
import type {Slot} from "../../lib/schedule-api";
import {readBookingHistory} from "./booking-history-response";
import styles from "./single-booking-confirmation.module.css";

export function readSingleBookingReceipt(payload:unknown,slot:Slot,dependentId:string){
  const booking=readBookingHistory([payload])?.[0];
  if(!booking||booking.status!=="confirmed"||booking.slot.id!==slot.id||booking.slot.tenant_id!==slot.tenant_id||
    Date.parse(booking.slot.starts_at)!==Date.parse(slot.starts_at)||(booking.dependent?.id??"")!==dependentId||
    (booking.dependent!=null&&!dependentId))return null;
  return booking;
}

export function SingleBookingConfirmation({receiptId,focusOnArrival,onView}:{receiptId:string|null;focusOnArrival:boolean;onView:()=>void}){
  const next=useRef<HTMLAnchorElement>(null);
  const focusedReceipt=useRef<string|null>(null);
  useLayoutEffect(()=>{
    if(!receiptId||focusedReceipt.current===receiptId)return;
    focusedReceipt.current=receiptId;
    if(focusOnArrival)next.current?.focus();
  },[receiptId,focusOnArrival]);
  return <div className={receiptId?`sq-notice ${styles.cue}`:"sr-only"}>
    <p role="status">
      {receiptId&&<span key={receiptId} className={styles.message}><Check aria-hidden="true" size={20}/>
        Booking confirmed. Your appointment is now in My bookings.
      </span>}
    </p>
    {receiptId&&<a ref={next} className={styles.next} href="#my-bookings" onClick={event=>{if(!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey)requestAnimationFrame(onView);}}>View My bookings</a>}
  </div>;
}
