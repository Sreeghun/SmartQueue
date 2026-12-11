import type {Booking,GroupBookingReceipt} from "../../../packages/schedule-client/index.ts";

export type GroupCancellationPhase="pending"|"uncertain"|"verified";
export type GroupCancellationLocks=Record<string,{
  phase:GroupCancellationPhase;
  members:{id:string;version:number}[];
}>;

export function mergeCancellationReceiptReads(locks:GroupCancellationLocks,receipts:GroupBookingReceipt[],bookings:Booking[]|null):GroupCancellationLocks{
  if(!bookings)return locks;
  const history=new Map(bookings.map(row=>[row.id,row]));
  let next=locks;
  for(const row of receipts){
    const lock=Object.hasOwn(locks,row.id)?locks[row.id]:undefined;
    if(!lock||lock.phase==="pending")continue;
    const received=new Map(row.items.map(member=>[member.id,member]));
    const allMembersVerified=lock.members.every(member=>{
      const groupMember=received.get(member.id),current=history.get(member.id);
      return !!groupMember&&!!current&&groupMember.version>member.version&&
        current.version===groupMember.version&&current.status===groupMember.status;
    });
    if(allMembersVerified){
      if(next===locks)next={...locks};
      delete next[row.id];
    }
  }
  return next;
}
