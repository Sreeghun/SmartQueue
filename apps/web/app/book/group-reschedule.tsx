"use client";

import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {apiBase,ApiFailure,bookingGroupsPath,catalogDayPath,formatTime,localDate,request} from "../../lib/schedule-api";
import type {GroupBookingPreview,GroupBookingReceipt,Slot} from "../../lib/schedule-api";
import {deadlineFieldValue,resolveBookingDeadline} from "./business-local-deadline";
import {catalogResponse} from "./catalog-response";
import {isGroupReceiptList} from "../../../../packages/schedule-client/group-receipt-list";

type MemberMove={booking_id:string;expected_version:number;slot_id:string};
type MoveRequest={items:MemberMove[];accept_risk:boolean;deadline?:string|null};
type Quote=GroupBookingPreview&{requires_risk_acceptance:boolean;members:{booking_id:string;slot_id:string;deadline:string|null;risk:string}[]};

const acceptedRisks=new Set(["none","on_track","tight","at_risk"]);
const timestamp=(value:unknown):value is string=>typeof value==="string"&&Number.isFinite(Date.parse(value));
const risky=(risk:string)=>risk==="tight"||risk==="at_risk";

function verifiedOrderedQuote(payload:unknown,body:MoveRequest,picked:Slot[]):Quote|null{
  if(!payload||typeof payload!=="object")return null;
  const quote=payload as Quote;
  if(typeof quote.requires_risk_acceptance!=="boolean"||!Array.isArray(quote.members)||
    quote.members.length!==body.items.length||!timestamp(quote.estimated_finish)||!timestamp(quote.upper_finish)||
    Date.parse(quote.upper_finish)<Date.parse(quote.estimated_finish)||
    (quote.deadline!==null&&!timestamp(quote.deadline))||!acceptedRisks.has(quote.risk))return null;
  if(body.deadline!==undefined&&(body.deadline===null?quote.deadline!==null:
    quote.deadline===null||Date.parse(quote.deadline)!==Date.parse(body.deadline)))return null;

  const members=new Map<string,Quote["members"][number]>();
  for(const member of quote.members){
    if(!member||typeof member.booking_id!=="string"||members.has(member.booking_id)||
      typeof member.slot_id!=="string"||(member.deadline!==null&&!timestamp(member.deadline))||!acceptedRisks.has(member.risk))return null;
    members.set(member.booking_id,member);
  }
  if(!quote.requires_risk_acceptance&&(risky(quote.risk)||quote.members.some(member=>risky(member.risk))))return null;

  let offered:Slot[];
  try{offered=catalogResponse(quote.slots);}catch{return null;}
  if(offered.length!==body.items.length)return null;
  const slotsById=new Map(offered.map(slot=>[slot.id,slot]));
  const chosenById=new Map(picked.map(slot=>[slot.id,slot]));
  const orderedSlots:Slot[]=[];
  const orderedMembers:Quote["members"]=[];
  // A quote can return itinerary order. The review pairs entries by their request IDs.
  for(const item of body.items){
    const member=members.get(item.booking_id),slot=slotsById.get(item.slot_id),chosen=chosenById.get(item.slot_id);
    if(!member||member.slot_id!==item.slot_id||!slot||!chosen||!slot.available||
      slot.tenant_id!==chosen.tenant_id||slot.service_id!==chosen.service_id||slot.timezone!==chosen.timezone||
      slot.professional_id!==chosen.professional_id||(slot.branch_name??null)!==(chosen.branch_name??null)||
      Date.parse(slot.starts_at)!==Date.parse(chosen.starts_at))return null;
    orderedMembers.push(member);
    orderedSlots.push(slot);
  }
  return {...quote,members:orderedMembers,slots:orderedSlots};
}

const sameDeadline=(left:string|null,right:string|null)=>
  left===null?right===null:typeof right==="string"&&Date.parse(left)===Date.parse(right);
const unverifiedMove="The group change is not confirmed. Check the same request, or check the group receipt without sending it again.";

function verifiedGroupMove(payload:unknown,group:GroupBookingReceipt,quote:Quote):GroupBookingReceipt|null{
  const rows=[payload];
  if(!isGroupReceiptList(rows))return null;
  const [receipt]=rows;
  if(receipt.id!==group.id||receipt.items.length!==group.items.length||!sameDeadline(quote.deadline,receipt.deadline))return null;
  const originalIds=new Set(group.items.map(item=>item.id));
  const ids=new Set<string>(),tokens=new Set(group.items.map(item=>item.token_number));
  const updatedBySlot=new Map(receipt.items.map(item=>[item.slot.id,item]));
  for(const [index,member] of quote.members.entries()){
    const prior=group.items.find(item=>item.id===member.booking_id);
    const expected=quote.slots[index],updated=updatedBySlot.get(member.slot_id);
    if(!prior||!expected||!updated||expected.id!==member.slot_id||originalIds.has(updated.id)||
      ids.has(updated.id)||tokens.has(updated.token_number)||updated.status!=="confirmed"||updated.source!=="self"||
      updated.version!==1||updated.slot.tenant_id!==expected.tenant_id||updated.slot.service_id!==expected.service_id||
      updated.slot.timezone!==expected.timezone||updated.slot.allocation!=="appointment"||
      updated.slot.professional_id!==expected.professional_id||(updated.slot.branch_name??null)!==(expected.branch_name??null)||
      Date.parse(updated.slot.starts_at)!==Date.parse(expected.starts_at)||
      (updated.dependent==null)!==(prior.dependent==null)||(updated.dependent?.id??null)!==(prior.dependent?.id??null)||
      !sameDeadline(member.deadline,updated.deadline))return null;
    ids.add(updated.id);tokens.add(updated.token_number);
  }
  return ids.size===group.items.length?receipt:null;
}

export function GroupRescheduleAction({group,sessionRef,onMoved,onExpired,onCheckReceipt}:{
  group:GroupBookingReceipt;sessionRef:string;onMoved:(receipt:GroupBookingReceipt)=>void;onExpired:()=>void;onCheckReceipt:()=>void;
}){
  const [asOf]=useState(Date.now);
  const [open,setOpen]=useState(false);
  const opener=useRef<HTMLButtonElement>(null);
  const returnFocus=useRef(false);
  useLayoutEffect(()=>{
    if(open||!returnFocus.current)return;
    returnFocus.current=false;
    if(document.activeElement===document.body)opener.current?.focus();
  },[open]);
  if(group.items.length<2||group.items.some(row=>row.status!=="confirmed"||Date.parse(row.slot.starts_at)<=asOf||!row.slot.service_id))return null;
  return open?<MoveGroup key={group.items.map(item=>item.id+":"+item.version).join("|")} group={group} sessionRef={sessionRef}
    onMoved={receipt=>{setOpen(false);onMoved(receipt);}} onExpired={onExpired} onCheckReceipt={onCheckReceipt} onClose={restore=>{returnFocus.current=restore;setOpen(false);}}/>
    :<button ref={opener} type="button" className="sq-outline" onClick={()=>setOpen(true)}>Change all appointment times</button>;
}

function MoveGroup({group,sessionRef,onMoved,onExpired,onClose,onCheckReceipt}:{
  group:GroupBookingReceipt;sessionRef:string;onMoved:(receipt:GroupBookingReceipt)=>void;onExpired:()=>void;onClose:(restore:boolean)=>void;onCheckReceipt:()=>void;
}){
  const tenant=group.items[0].slot.tenant_id;
  const [days,setDays]=useState<Record<string,string>>(()=>Object.fromEntries(group.items.map(item=>
    [item.id,localDate(item.slot.starts_at,item.slot.timezone)])));
  const [choices,setChoices]=useState<Record<string,string>>({});
  const [available,setAvailable]=useState<Record<string,Slot[]>>({});
  const [loading,setLoading]=useState(true);
  const [availabilityError,setAvailabilityError]=useState("");
  const [refresh,setRefresh]=useState(0);
  const [deadlineMode,setDeadlineMode]=useState<"keep"|"edit"|"clear">("keep");
  const [deadlineText,setDeadlineText]=useState("");
  const [quote,setQuote]=useState<Quote|null>(null);
  const [acceptRisk,setAcceptRisk]=useState(false);
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [error,setError]=useState("");
  const inFlight=useRef<AbortController|null>(null);
  const attempt=useRef<{signature:string;key:string;body:MoveRequest}|null>(null);
  const selections=group.items.map(item=>choices[item.id]??"");
  const selected=group.items.flatMap(item=>(available[days[item.id]]??[]).filter(slot=>slot.id===choices[item.id]));
  const anchor=selected.reduce<Slot|undefined>((latest,slot)=>!latest||Date.parse(slot.starts_at)>Date.parse(latest.starts_at)?slot:latest,undefined);
  const timezone=anchor?.timezone??group.items[0].slot.timezone;
  const cutoff=deadlineMode==="edit"?resolveBookingDeadline(deadlineText,timezone):null;
  const validDeadline=deadlineMode!=="edit"||Boolean(anchor&&cutoff!==null&&cutoff>Date.parse(anchor.starts_at));
  const valid=selections.every(Boolean)&&new Set(selections).size===selections.length&&selected.length===selections.length&&validDeadline;

  useEffect(()=>{
    const controller=new AbortController();
    const dates=[...new Set(Object.values(days).filter(Boolean))];
    Promise.all(dates.map(async(day)=>[day,await request<Slot[]>(apiBase,catalogDayPath(tenant,day),{signal:controller.signal})] as const))
      .then(entries=>{if(!controller.signal.aborted){setAvailable(Object.fromEntries(entries));setAvailabilityError("");}})
      .catch(()=>{if(!controller.signal.aborted)setAvailabilityError("Availability could not load. Retry before reviewing your changes.");})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[days,tenant,refresh]);
  useEffect(()=>()=>inFlight.current?.abort(),[]);

  function clearQuote(){
    setQuote(null);setAcceptRisk(false);setError("");
    attempt.current=null;
  }
  async function submit(mode:"preview"|"commit"){
    if(inFlight.current||(mode==="preview"&&uncertain)||
      (!uncertain&&(!valid||loading||availabilityError))||
      mode==="commit"&&(!quote||quote.requires_risk_acceptance&&!acceptRisk||uncertain&&!attempt.current))return;
    const controller=new AbortController();
    inFlight.current=controller;setError("");setBusy(true);
    const path=bookingGroupsPath+"/"+encodeURIComponent(group.id)+"/reschedule";
    const body:MoveRequest=uncertain&&attempt.current?attempt.current.body:{items:group.items.map(item=>({
      booking_id:item.id,expected_version:item.version,slot_id:choices[item.id],
    })),accept_risk:mode==="commit"&&acceptRisk,
      ...(deadlineMode==="clear"?{deadline:null}:deadlineMode==="edit"&&cutoff!==null?{deadline:new Date(cutoff).toISOString()}:{}),
    };
    try{
      if(mode==="preview"){
        const payload=await request<unknown>(apiBase,path+"/preview",{method:"POST",sessionRef,body,signal:controller.signal});
        const result=verifiedOrderedQuote(payload,body,selected);
        if(!result)throw new Error("Could not verify each replacement in this review. Review the same times again or choose different times.");
        if(!controller.signal.aborted){setQuote(result);setAcceptRisk(false);}
      }else{
        const signature=JSON.stringify(body);
        if(attempt.current?.signature!==signature)attempt.current={signature,key:crypto.randomUUID(),body};
        const payload=await request<unknown>(apiBase,path,{method:"POST",sessionRef,body,
          key:attempt.current.key,signal:controller.signal});
        if(controller.signal.aborted)return;
        const result=quote&&verifiedGroupMove(payload,group,quote);
        if(!result){setUncertain(true);setError(unverifiedMove);return;}
        onMoved(result);
      }
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
      if(mode==="commit"&&(uncertain||!(cause instanceof ApiFailure)||[408,429].includes(cause.status)||cause.status>=500)){
        setUncertain(true);setError(unverifiedMove);return;
      }
      if(cause instanceof ApiFailure&&["DEADLINE_RISK","SLOT_UNAVAILABLE","STALE_GROUP_MEMBERSHIP","STALE_VERSION"].includes(cause.code)){
        setQuote(null);setAcceptRisk(false);attempt.current=null;
      }
      setError(cause instanceof Error?cause.message:"The change could not be confirmed. Check your receipt before retrying.");
    }finally{
      inFlight.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <section className="sq-form" aria-label="Change group appointments">
    <h4>Change every appointment in this group</h4>
    <p>{uncertain?"The request may already have changed these appointments. Check the saved group receipt before starting a new change."
      :"Choose a new time for each person. The current appointments stay booked until you confirm all changes."}</p>
    {group.items.map((item,index)=>{
      const options=(available[days[item.id]]??[]).filter(slot=>slot.id!==item.slot.id&&slot.available&&slot.published&&
        slot.allocation==="appointment"&&slot.tenant_id===tenant&&slot.service_id===item.slot.service_id);
      return <fieldset key={item.id} disabled={busy||uncertain}>
        <legend>{index+1}. {item.slot.service} · {item.dependent?.name??"Myself"}</legend>
        <p>Currently {formatTime(item.slot.starts_at,item.slot.timezone)}</p>
        <label>New date for appointment {index+1}<input type="date" value={days[item.id]} min={localDate(new Date().toISOString(),item.slot.timezone)}
          onChange={event=>{clearQuote();setLoading(true);setDays(old=>({...old,[item.id]:event.target.value}));
            setChoices(old=>({...old,[item.id]:""}));}}/></label>
        <label>New time for appointment {index+1}<select value={choices[item.id]??""} disabled={loading}
          onChange={event=>{clearQuote();setChoices(old=>({...old,[item.id]:event.target.value}));}}>
          <option value="">{loading?"Loading times…":"Choose a replacement"}</option>
          {options.map(slot=><option value={slot.id} key={slot.id} disabled={selections.some((id,i)=>i!==index&&id===slot.id)}>
            {formatTime(slot.starts_at,slot.timezone)} · {slot.professional}{slot.branch_name?" · "+slot.branch_name:""}
          </option>)}
        </select></label>
        {!loading&&!options.length&&!availabilityError&&<p>No eligible times on this date.</p>}
      </fieldset>;
    })}
    <fieldset disabled={busy||uncertain}>
      <legend>Group finish-by time</legend>
      <p>{group.deadline?"Current preference: "+formatTime(group.deadline,timezone)+" · "+timezone:"No finish-by time is set."}</p>
      <label>Finish-by preference<select value={deadlineMode} onChange={event=>{
        const mode=event.target.value as typeof deadlineMode;
        clearQuote();setDeadlineMode(mode);
        if(mode==="edit"&&deadlineMode!=="edit")setDeadlineText(group.deadline?deadlineFieldValue(Date.parse(group.deadline),timezone):"");
      }}>
        <option value="keep">Keep current preference</option><option value="edit">Set a new finish-by time</option>
        <option value="clear">Remove finish-by time</option>
      </select></label>
      {deadlineMode==="edit"&&<label>New group finish-by time ({timezone})<input type="datetime-local" value={deadlineText}
        onChange={event=>{clearQuote();setDeadlineText(event.target.value);}}/></label>}
      {!validDeadline&&deadlineText&&<p role="alert">Choose a valid business-local time after the last replacement starts.</p>}
      {deadlineMode!=="keep"&&<p>This finish-by preference applies to all replacement appointments.</p>}
    </fieldset>
    {availabilityError&&<p role="alert">{availabilityError} <button type="button" className="sq-outline"
      onClick={()=>{setLoading(true);setRefresh(value=>value+1);}}>Retry availability</button></p>}
    {error&&<p className="sq-error" role="alert">{error}</p>}
    {quote&&<section className="sq-panel sq-form" aria-label="Review group reschedule">
      <h4>Review replacement appointments</h4>
      <ol>{quote.slots.map((slot,index)=><li key={slot.id}>
        {group.items[index]?.dependent?.name??"Myself"} · {slot.service} · {formatTime(slot.starts_at,slot.timezone)}
        {quote.members[index]?.deadline&&<span> · Deadline risk: {quote.members[index].risk.replaceAll("_"," ")}</span>}
      </li>)}</ol>
      <p>Estimated group finish: {formatTime(quote.estimated_finish,group.items[0].slot.timezone)} · with buffer {formatTime(quote.upper_finish,group.items[0].slot.timezone)}</p>
      {quote.deadline&&<p>Finish by {formatTime(quote.deadline,timezone)} · {timezone}</p>}
      {quote.requires_risk_acceptance&&<label className="sq-check"><input type="checkbox" checked={acceptRisk} disabled={busy||uncertain}
        onChange={event=>setAcceptRisk(event.target.checked)}/>I accept that one or more appointments may finish after the finish-by time.</label>}
      <button type="button" className="sq-primary" aria-disabled={busy} disabled={quote.requires_risk_acceptance&&!acceptRisk}
        onClick={()=>void submit("commit")}>{busy?"Changing appointments…":uncertain?"Check same group change":"Confirm all appointment changes"}</button>
    </section>}
    {!quote&&<button type="button" className="sq-outline" disabled={!valid||busy||loading||!!availabilityError}
      onClick={()=>void submit("preview")}>{busy?"Checking times…":"Review group changes"}</button>}
    {uncertain?<button type="button" className="sq-outline" disabled={busy} onClick={onCheckReceipt}>Close and check group receipt</button>
      :<button type="button" className="sq-outline" disabled={busy} onClick={event=>onClose(document.activeElement===event.currentTarget)}>Keep current appointments</button>}
  </section>;
}
