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

export function SingleBookingConfirmation({receiptId}:{receiptId:string|null}){
  return <div className={receiptId?`sq-notice ${styles.cue}`:"sr-only"}>
    <p role="status">
      {receiptId&&<span key={receiptId} className={styles.message}><Check aria-hidden="true" size={20}/>
        Booking confirmed. Your appointment is now in My bookings.
      </span>}
    </p>
    {receiptId&&<a className={styles.next} href="#my-bookings">View My bookings</a>}
  </div>;
}
