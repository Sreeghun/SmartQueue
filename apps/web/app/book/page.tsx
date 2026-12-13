"use client";
import { ArrowUpRight, CalendarDays, MapPin, Moon, RefreshCw, Search, Sun } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { appointmentTimeOffset } from "./appointment-time-offset";
import { apiBase, ApiFailure, formatTime, request, riskFor, groupBusinesses, tokenLabel, localDate, calendarDays, catalogDayPath } from "../../lib/schedule-api";
import type { Booking, GroupBookingReceipt, Slot } from "../../lib/schedule-api";
import { useSession } from "../session-provider";
import { SignIn } from "./auth";
import { Availability } from "./availability";
import { catalogResponse, InvalidCatalog } from "./catalog-response";
import { displayedPrice, orderDiscovery, type DiscoveryOrder } from "./discovery-order";
import { contextualAppointments, parseProfileBookingContext } from "./profile-booking-context";
import type { ProfileBookingContext } from "./profile-booking-context";
import { AppointmentCheckInCode } from "./check-in-code";
import { appointmentQrMode } from "../../../../packages/schedule-client/appointment-qr";
import { RescheduleDialog } from "./reschedule";
import { RescheduleProposals } from "./reschedule-proposals";
import { BookingAttendee } from "./booking-attendee";
import { GroupCheckout, PrivateGroupReceipts } from "./group-booking";
import { AppointmentWaitlist, appointmentWaitlistHeading } from "./appointment-waitlist";
import { AppointmentOffers } from "./appointment-offers";
import { BusinessArt, VisitCalendar, visitDateLabel } from "./visuals";
import { DiscoverResultCard, DiscoverResults } from "./discover-results";
import { BusinessDetails } from "./profile";
import { RateVisit } from "./rate-visit";
import type { Session } from "../../lib/schedule-api";
import { budgetParam, listedPrice, parseRupees } from "../../lib/service-price";
import { isVisitDay, visitDayParam } from "../../../../packages/schedule-client/visit-day-filter";
import { minimumRatingParam, ratingChoices } from "../../../../packages/schedule-client/rating-filter";
import {deadlineFieldValue,resolveBookingDeadline} from "./business-local-deadline";
import { estimatedFinishCutoff, fitsEstimatedFinish, localClockPattern } from "../../../../packages/schedule-client/finish-filter";

import { activeAppointment, appointmentStatus, deadlineLabel, finishLabel, safeAppointmentTime } from "../../../../packages/schedule-client/appointment-history";
import { BookingHistory } from "./booking-history";
import { readBookingHistory } from "./booking-history-response";
import { readSingleBookingReceipt, SingleBookingConfirmation } from "./single-booking-confirmation";
import { CancelAppointment } from "./cancel-appointment";
import { BookingEditorial, BookingPromise } from "./booking-editorial";
import "./booking-editorial.css";

const serviceParam=(filter:string)=>filter?"&service="+encodeURIComponent(filter):"";
const unreadableCatalog=(error:unknown)=>error instanceof InvalidCatalog||error instanceof SyntaxError;
const loadingAvailability="Loading availability…";
class UnreadableBookingSnapshot extends Error {}
function receiptSnapshotRevision(value:unknown):string|null {
  if(!Array.isArray(value))return null;
  const entries:(readonly [string,number,string])[]=[];
  for(const row of value as unknown[]){
    if(!row||typeof row!=="object")return null;
    const {id,version,status,slot}=row as Record<string,unknown>;
    if(typeof id!=="string"||!id||typeof status!=="string"||!status||
      typeof version!=="number"||!Number.isSafeInteger(version)||version<1||!slot||typeof slot!=="object")return null;
    entries.push([id,version,status]);
  }
  return JSON.stringify(entries.sort(([left],[right])=>left<right?-1:left>right?1:0));
}

const categories=["All", "healthcare", "salon", "diagnostics", "bank", "spa", "other"];
function BookingCard({booking,onCancel,onReschedule,session,asOf,readOnly,checkingStatus,onCheckStatus}:{booking:Booking;readOnly:boolean;checkingStatus:boolean;onCheckStatus:()=>void;onCancel:(next:Booking,restoreFocus:boolean)=>void;onReschedule:()=>void;session:Session;asOf:number}){const {expireSession}=useSession();const s=booking.slot, finish=finishLabel(booking), deadlineState=deadlineLabel(booking), qrMode=!readOnly&&asOf>0?appointmentQrMode(booking,asOf):null;return <article className="sq-booking-card"><div className="sq-ticket-head"><span className="sq-kicker">{appointmentStatus(booking.status)}</span><span className="sq-ticket-code">{tokenLabel(booking.token_number)}</span></div><h3>{s.service}</h3>{booking.dependent&&<p>Booked for {booking.dependent.name}</p>}<p>{s.business} · {s.professional}</p>{s.branch_name&&<p>{s.branch_name}</p>}<div className="sq-timing"><div><small>Scheduled start</small><strong>{safeAppointmentTime(s.starts_at,s.timezone)??"Time unavailable"}</strong></div></div>{finish&&<p>{finish}</p>}{activeAppointment(booking.status)&&booking.ahead!=null&&<p>{booking.ahead} earlier active reservations with this professional</p>}{deadlineState&&booking.deadline&&<p className={booking.risk==="at_risk"||booking.risk==="tight"?"sq-error":"sq-positive"}>Finish by {safeAppointmentTime(booking.deadline,s.timezone)??"Time unavailable"} · {deadlineState}</p>}{!readOnly&&["confirmed","checked_in"].includes(booking.status)&&<CancelAppointment key={session.session_id+":"+booking.version} booking={booking} sessionRef={session.session_id} snapshotAt={asOf} checkingStatus={checkingStatus} onCheckStatus={onCheckStatus} onCancelled={onCancel} onExpired={()=>expireSession(session.session_id)}/>}{!readOnly&&booking.status==="confirmed"&&booking.source==="self"&&s.allocation==="appointment"&&Date.parse(s.starts_at)>asOf&&<button type="button" className="sq-outline" onClick={onReschedule}>Change appointment time</button>}{qrMode&&<AppointmentCheckInCode key={session.session_id+":"+booking.version+":"+qrMode} bookingId={booking.id} sessionRef={session.session_id} mode={qrMode} timezone={s.timezone}/>}{!readOnly&&booking.status==="completed"&&<RateVisit key={`${session.session_id}:${booking.id}`} booking={booking.id} session={session}/>}</article>}
export default function Book(){
  const [business,setBusiness]=useState<string|null>(null);const [businessInfo,setBusinessInfo]=useState<Slot|null>(null);const [browseDay,setBrowseDay]=useState("");const [browseDays,setBrowseDays]=useState<string[]>([]);const [detailSlots,setDetailSlots]=useState<Slot[]>([]);const [detailError,setDetailError]=useState("");const [theme,setTheme]=useState("dark");const [catalog,setCatalog]=useState<{filter:string;slots:Slot[];error:string;requiresNarrowing?:boolean}|null>(null);const [serviceDraft,setServiceDraft]=useState("");const [serviceFilter,setServiceFilter]=useState("");const [detailFilter,setDetailFilter]=useState("");const catalogSequence=useRef(0);const [bookingSnapshot,setBookingSnapshot]=useState<{sessionRef:string;rows:Booking[];asOf:number}|null>(null);const [query,setQuery]=useState("");const [category,setCategory]=useState("All");const {session,setSession,expireSession,signOut,checking,unavailable,logoutPending}=useSession();const [selected,setSelected]=useState<Slot|null>(null);const [deadline,setDeadline]=useState("");const [acceptedRiskReview,setAcceptedRiskReview]=useState<string|null>(null);const [busy,setBusy]=useState(false);const [notice,setNotice]=useState("");const dialog=useRef<HTMLDialogElement>(null);const key=useRef<{payload:string;key:string}|null>(null);
  const bookingsHeading=useRef<HTMLHeadingElement>(null);
  const discoverHeading=useRef<HTMLHeadingElement>(null);
  const retryDetail=useRef<(() => void)|null>(null);
  const detailRequest=useRef<AbortController|null>(null);
  const [opening,setOpening]=useState(0);
  const rejectedSlots=useRef(new Set<string>());
  const [bookingConflict,setBookingConflict]=useState(false);
  const [selectionLost,setSelectionLost]=useState(false);
  const reviewPanel=useRef<HTMLElement>(null);
  const calendarHeading=useRef<HTMLHeadingElement>(null);
  const serviceField=useRef<HTMLInputElement>(null);
  const budgetField=useRef<HTMLInputElement>(null);
  const visitAvailabilityHeading=useRef<HTMLHeadingElement>(null);
  const finishField=useRef<HTMLInputElement>(null);
  const refreshDate=useRef<HTMLButtonElement>(null);
  const detailLoading=detailError===loadingAvailability;
  const localityField=useRef<HTMLInputElement>(null);
  const [localityDraft,setLocalityDraft]=useState("");
  const [localityFilter,setLocalityFilter]=useState("");
  const [budgetDraft,setBudgetDraft]=useState("");
  const [budget,setBudget]=useState<number|null>(null);
  const [detailBudget,setDetailBudget]=useState<number|null>(null);
  const [budgetError,setBudgetError]=useState("");
  const [minimumRating,setMinimumRating]=useState(0);
  const [discoveryOrder,setDiscoveryOrder]=useState<DiscoveryOrder>("soonest");
  const [visitDay,setVisitDay]=useState("");
  const visitDateField=useRef<HTMLInputElement>(null);
  const discoveryFinishField=useRef<HTMLInputElement>(null);
  const businessSearchField=useRef<HTMLInputElement>(null);
  const allCategoriesButton=useRef<HTMLButtonElement>(null);
  const discoveryResults=useRef<HTMLDivElement>(null);
  const focusDiscoveryResults=useCallback(()=>discoveryResults.current?.focus(),[]);
  const catalogRetryRead=useRef<{path:string;controller:AbortController}|null>(null);
  const [catalogRetry,setCatalogRetry]=useState<{path:string;controller:AbortController}|null>(null);
  const [discoveryFinishClock,setDiscoveryFinishClock]=useState("");
  const activeFinishClock=isVisitDay(visitDay)&&localClockPattern.test(discoveryFinishClock)?discoveryFinishClock:"";
  const catalogPath="/schedule/catalog?limit=100&one_per_business=true"+serviceParam(serviceFilter)+
    (localityFilter?"&locality="+encodeURIComponent(localityFilter):"")+budgetParam(budget)+minimumRatingParam(minimumRating)+
    visitDayParam(visitDay)+(activeFinishClock?"&finish_by="+encodeURIComponent(activeFinishClock):"");
  const [profileScope,setProfileScope]=useState<(ProfileBookingContext&{receivedAt:number;firstStart:number})|null>(null);
  const [profileNotice,setProfileNotice]=useState("");
  const [profileLinkDeferred,setProfileLinkDeferred]=useState(false);
  const [profileLinkChecking,setProfileLinkChecking]=useState(false);
  const profileReopen=useRef<((button:HTMLButtonElement)=>void)|null>(null);
  const profileSearchEdited=useRef(false);
  const contextRequest=useRef<AbortController|null>(null);
  const [attendee,setAttendee]=useState<{sessionRef:string;id:string;name:string}|null>(null);
  const [groupMode,setGroupMode]=useState(false);
  const [recentSingle,setRecentSingle]=useState<{sessionRef:string;id:string;focus:boolean}|null>(null);
  const [recentGroup,setRecentGroup]=useState<{sessionRef:string;receipt:GroupBookingReceipt}|null>(null);
  const dependentId=attendee?.sessionRef===session?.session_id?attendee?.id??"":"";
  const [waitlistRevision,setWaitlistRevision]=useState(0);
  const [change,setChange]=useState<{booking:Booking;sessionRef:string}|null>(null);
  const onWaitlistSessionExpired=useCallback(()=>{if(session)expireSession(session.session_id);},[session,expireSession]);
  const bookings=session&&bookingSnapshot?.sessionRef===session.session_id?bookingSnapshot.rows:[];
  const [bookingFailure,setBookingFailure]=useState<{sessionRef:string;message:string;unreadable:boolean}|null>(null);
  // Group history watches member changes, not a new timestamp on an unchanged poll.
  const receiptRevision=bookingFailure?.sessionRef===session?.session_id&&bookingFailure?.unreadable
    ?"unreadable":receiptSnapshotRevision(bookings)??"unreadable";
  const bookingSessionRef=session?.session_id;
  const historyFailure=bookingFailure?.sessionRef===bookingSessionRef?bookingFailure?.message??null:null;
  const historyRefresh=useRef<HTMLButtonElement>(null);
  const [rescheduleStatusRead,setRescheduleStatusRead]=useState<{sessionRef:string;bookingId:string}|null>(null);
  const [cancellationCheck,setCancellationCheck]=useState<{sessionRef:string;asOf:number;message:string}|null>(null);
  const historyRead=useRef<{sessionRef:string;controller:AbortController;manual:boolean}|null>(null);
  const [manualHistoryRead,setManualHistoryRead]=useState<string|null>(null);
  const historyRefreshing=!!bookingSessionRef&&manualHistoryRead===bookingSessionRef;
  const refreshBookings=useCallback(async(mode:"poll"|"user"|"reconcile"="poll")=>{
    if(!bookingSessionRef)return;
    const old=historyRead.current;
    if(old?.sessionRef===bookingSessionRef&&(mode==="poll"||mode==="user"&&old.manual))return;
    const controller=new AbortController();
    const active={sessionRef:bookingSessionRef,controller,manual:mode==="user"||Boolean(old?.sessionRef===bookingSessionRef&&old.manual)};
    historyRead.current=active;
    old?.controller.abort();
    if(active.manual)setManualHistoryRead(bookingSessionRef);
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},12000);
    try{
      const payload=await request<unknown>(apiBase,"/schedule/bookings",{sessionRef:bookingSessionRef,signal:controller.signal});
      if(historyRead.current!==active||controller.signal.aborted)return;
      const rows=readBookingHistory(payload);
      if(!rows)throw new UnreadableBookingSnapshot("Appointment history could not be read.");
      const focusedReview=document.activeElement?.closest<HTMLElement>("[data-cancellation-booking]");
      if(focusedReview&&!rows.some(row=>row.id===focusedReview.dataset.cancellationBooking&&
        String(row.version)===focusedReview.dataset.cancellationVersion&&["confirmed","checked_in"].includes(row.status)))
        historyRefresh.current?.focus();
      const asOf=Date.now();
      setBookingSnapshot({sessionRef:bookingSessionRef,asOf,rows});
      setBookingFailure(null);
      return {rows,asOf};
    }catch(error){
      if(historyRead.current!==active||controller.signal.aborted&&!timedOut)return;
      const focused=document.activeElement;
      const review=focused?.closest<HTMLDialogElement>("dialog[aria-label='Change appointment time']");
      if(review?.open)review.close();
      if(review||focused?.closest("#my-bookings .sq-booking-card"))historyRefresh.current?.focus();
      setChange(null);
      setBookingFailure({sessionRef:bookingSessionRef,message:timedOut?"Appointment history took too long.":
        error instanceof Error?error.message:"Unable to reach the booking service.",
        unreadable:error instanceof UnreadableBookingSnapshot||error instanceof SyntaxError});
      if(error instanceof ApiFailure&&error.status===401){expireSession(bookingSessionRef);setBookingSnapshot(null);}
    }finally{
      clearTimeout(timer);
      if(historyRead.current===active){
        historyRead.current=null;
        if(active.manual)setManualHistoryRead(null);
      }
    }
  },[bookingSessionRef,expireSession]);
  async function checkRescheduledBooking(bookingId:string){
    if(!bookingSessionRef)return;
    const check={sessionRef:bookingSessionRef,bookingId};
    setRescheduleStatusRead(check);
    setChange(null);
    bookingsHeading.current?.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
    bookingsHeading.current?.focus({preventScroll:true});
    try{await refreshBookings("user");}
    finally{setRescheduleStatusRead(previous=>previous===check?null:previous);}
  }
  async function checkCancellationStatus(booking:Booking){
    if(!bookingSessionRef||historyRefreshing)return;
    setCancellationCheck(null);
    bookingsHeading.current?.focus();
    const current=await refreshBookings("user");
    if(!current)return;
    const updated=current.rows.find(item=>item.id===booking.id);
    const label="Appointment "+tokenLabel(booking.token_number);
    const message=updated?.status==="cancelled"
      ?label+" is listed as cancelled. See Past appointments."
      :updated?label+" status: "+appointmentStatus(updated.status)+". No new cancellation request was sent."
      :label+" was not in the refreshed history. No new cancellation request was sent.";
    setCancellationCheck({sessionRef:bookingSessionRef,asOf:current.asOf,message});
  }
  const refreshCatalog=useCallback(async(signal?:AbortSignal,onVerified?:()=>void)=>{
    const revision=++catalogSequence.current;
    try{
      const slots=catalogResponse(await request<unknown>(apiBase,catalogPath,{signal}));
      if(budget!==null&&slots.some(slot=>{
        const price=displayedPrice(slot);
        return price===null||price>budget;
      })){
        if(!signal?.aborted&&revision===catalogSequence.current)setCatalog({filter:catalogPath,slots:[],
          error:"The available prices could not be verified for this budget. Apply budget again to retry."});
        return;
      }
      if(!signal?.aborted&&revision===catalogSequence.current){
        onVerified?.();
        setCatalog({filter:catalogPath,slots,error:""});
      }
    }catch(e){
      if(!signal?.aborted&&revision===catalogSequence.current)setCatalog(old=>({filter:catalogPath,
        slots:!unreadableCatalog(e)&&budget===null&&!activeFinishClock&&!localityFilter&&old?.filter===catalogPath?old.slots:[],
        requiresNarrowing:e instanceof ApiFailure&&e.code==="CATALOG_FINISH_LIMIT",
        error:unreadableCatalog(e)?"Appointments could not be read. Refresh to try again.":e instanceof ApiFailure&&e.code==="CATALOG_FINISH_LIMIT"
          ?"Too many appointments to estimate safely. Narrow by service or locality, or remove the finish-by filter."
          :localityFilter?"Locality results could not be refreshed. Choose Find locality again to retry.":e instanceof Error?e.message:"Unable to load appointments."}));
    }
  },[catalogPath,activeFinishClock,budget,localityFilter]);
  useEffect(()=>{
    void refreshBookings();const timer=setInterval(()=>void refreshBookings(),20000);
    return()=>{
      clearInterval(timer);
      const previous=historyRead.current;
      if(previous?.sessionRef===bookingSessionRef){historyRead.current=null;previous?.controller.abort();}
    };
  },[bookingSessionRef,refreshBookings]);
  useEffect(()=>{
    const controller=new AbortController();
    const update=()=>{if(!catalogRetryRead.current)void refreshCatalog(controller.signal);};
    update();
    const timer=setInterval(update,activeFinishClock?60000:20000);
    return()=>{
      controller.abort();
      clearInterval(timer);
      catalogRetryRead.current?.controller.abort();
      catalogRetryRead.current=null;
    };
  },[refreshCatalog,activeFinishClock]);

  async function retryDiscovery(button:HTMLButtonElement){
    if(catalogRetryRead.current)return;
    const active={path:catalogPath,controller:new AbortController()};
    catalogRetryRead.current=active;
    setCatalogRetry(active);
    const timeout=setTimeout(()=>active.controller.abort(),12_000);
    try{
      await refreshCatalog(active.controller.signal,()=>{
        if(document.activeElement===button)discoveryResults.current?.focus({preventScroll:true});
      });
    }finally{
      clearTimeout(timeout);
      if(catalogRetryRead.current===active)catalogRetryRead.current=null;
      setCatalogRetry(previous=>previous===active?null:previous);
    }
  }
  function clearDiscoveryFinish(){
    discoveryFinishField.current?.focus();
    setDiscoveryFinishClock("");
  }

  const refresh=()=>Promise.all([refreshCatalog(),refreshBookings("reconcile")]);
  useEffect(()=>{
    const controller=new AbortController();
    contextRequest.current=controller;
    let deadlineTimer:ReturnType<typeof setTimeout>|undefined;
    const timer=setTimeout(()=>{
      if(controller.signal.aborted)return;
      const parsed=parseProfileBookingContext(window.location.search);
      if(parsed.kind==="none")return;
      const fallback=()=>{
        setProfileLinkDeferred(false);
        setProfileNotice("The profile availability link is invalid, expired or no longer available. Explore other appointments below.");
      };
      if(parsed.kind==="invalid"){fallback();return;}
      const context=parsed.context;
      let checking=false;
      const load=(trigger?:HTMLButtonElement)=>{
        if(checking||controller.signal.aborted||document.querySelector("dialog[open]"))return;
        checking=true;
        const startingFocus=document.activeElement;
        setProfileLinkChecking(true);
        setProfileNotice("Checking fresh profile availability…");
        deadlineTimer=setTimeout(()=>{
          if(!controller.signal.aborted){fallback();setProfileLinkChecking(false);controller.abort();}
        },12_000);
        void request<unknown>(apiBase,catalogDayPath(context.business,context.day),{signal:controller.signal}).then(payload=>{
          if(controller.signal.aborted)return;
          const receivedAt=Date.now();
          const matching=contextualAppointments(catalogResponse(payload,{...context,contextual:true}),context,receivedAt);
          if(!matching.length||document.querySelector("dialog[open]")){fallback();return;}
          const active=document.activeElement;
          const focusedOnDiscoveryControl=active instanceof HTMLElement&&active.matches(
            "#discover input, #discover select, #discover textarea, #discover button, #discover a",
          );
          if(trigger?active!==trigger&&active!==startingFocus:profileSearchEdited.current||focusedOnDiscoveryControl){
            setProfileLinkDeferred(true);
            setProfileNotice("Linked availability is ready. Open it when you’re ready to view the times.");
            return;
          }
          const first=matching[0];
          setProfileScope({...context,receivedAt,firstStart:Math.min(...matching.map(row=>Date.parse(row.starts_at)))});
          setBusiness(first.tenant_id);setBusinessInfo(first);
          setBrowseDay(context.day);setBrowseDays(calendarDays(localDate(new Date().toISOString(),first.timezone),366));
          setDetailFilter("");setDetailBudget(null);setDetailSlots(matching);setDetailError("");setSelected(null);
          setDeadline("");setAcceptedRiskReview(null);key.current=null;
          setProfileNotice("");
          // A deliberate deferred open returns to its own button. An untouched
          // deep link has no opener, so retain the Discover heading fallback.
          if(!active||active===document.body||active===document.documentElement)
            discoverHeading.current?.focus({preventScroll:true});
          setOpening(value=>value+1);
          dialog.current?.showModal();
        }).catch(()=>{if(!controller.signal.aborted)fallback();}).finally(()=>{
          clearTimeout(deadlineTimer);
          if(!controller.signal.aborted){checking=false;setProfileLinkChecking(false);}
        });
      };
      profileReopen.current=load;
      load();
    },0);
    return()=>{clearTimeout(timer);clearTimeout(deadlineTimer);profileReopen.current=null;controller.abort();};
  },[]);

  function confirmGroup(receipt:GroupBookingReceipt) {
    if(!session)return;
    const sessionRef=session.session_id;
    setRecentSingle(null);
    setRecentGroup({sessionRef,receipt});
    setBookingSnapshot(old=>{
      const freshIds=new Set(receipt.items.map(item=>item.id));
      return {sessionRef,asOf:Date.now(),rows:[...receipt.items,...(
        old?.sessionRef===sessionRef?old.rows.filter(item=>!freshIds.has(item.id)):[]
      )]};
    });
    setNotice("Group booking confirmed. Open Group bookings under My bookings to view your receipt.");
    closeBookingDialog();
    void refresh();
  }
  const visibleCatalog=catalog?.filter===catalogPath?catalog:null;
  const slots=visibleCatalog?.slots??[];
  const bookableSlots=slots.filter(s=>{
    if(!s.available)return false;
    if(!activeFinishClock)return true;
    const cutoff=estimatedFinishCutoff(visitDay,activeFinishClock,s.timezone);
    return cutoff!==null&&fitsEstimatedFinish(s,cutoff)&&localDate(s.starts_at,s.timezone)===visitDay;
  });
  const matchesSearch=(s:Slot)=>`${s.business} ${s.category}`.toLowerCase().includes(query.toLowerCase());
  const scopeSlots=bookableSlots.filter(s=>category==="All"||s.category.toLowerCase().includes(category));
  const filtered=scopeSlots.filter(matchesSearch);
  const categoryMiss=Boolean(visibleCatalog&&!visibleCatalog.error&&category!=="All"&&!filtered.length&&bookableSlots.some(matchesSearch));
  const businessSearchMiss=Boolean(query.trim()&&scopeSlots.length&&!filtered.length&&!visibleCatalog?.error);
  useEffect(()=>{
    if(!business||!browseDay)return;
    const c=new AbortController();
    detailRequest.current=c;
    let sequence=0;
    let expiry:ReturnType<typeof setTimeout>|undefined;
    const scope=profileScope?{...profileScope,day:browseDay}:null;
    const noMatch="The profile availability is no longer available. Close this sheet to explore other appointments.";
    // Initial navigation data is also bounded if a subsequent catalog request hangs.
    if(profileScope&&profileScope.day===browseDay){
      expiry=setTimeout(()=>{if(!c.signal.aborted){setDetailSlots([]);setDetailError(noMatch);}},
        Math.max(1,Math.min(profileScope.receivedAt+60_000,profileScope.firstStart)-Date.now()));
    }
    const publish=(rows:Slot[],receivedAt=Date.now())=>{
      clearTimeout(expiry);
      const now=Date.now();
      const eligible=rows.filter(row=>!rejectedSlots.current.has(row.id));
      const matching=scope?(now-receivedAt<60_000?contextualAppointments(eligible,scope,now):[]):eligible;
      setDetailSlots(matching);setDetailError(scope&&!matching.length?noMatch:"");
      // A later poll may show times again, but cannot restore an appointment or its risk consent.
      if(!matching.some(slot=>slot.available)){
        setSelected(null);setDeadline("");setAcceptedRiskReview(null);
      }
      if(scope&&matching.length){
        const until=Math.min(receivedAt+60_000-now,...matching.map(row=>Date.parse(row.starts_at)-now));
        expiry=setTimeout(()=>{if(!c.signal.aborted)publish(matching,receivedAt);},Math.max(1,until));
      }
    };
    const load=()=>{
      const revision=++sequence;
      void request<unknown>(apiBase,catalogDayPath(business,browseDay)+serviceParam(detailFilter)+budgetParam(detailBudget),{signal:c.signal})
        .then(payload=>{if(!c.signal.aborted&&revision===sequence)publish(catalogResponse(payload,{business,day:browseDay,contextual:!!scope}));})
        .catch(e=>{if(!c.signal.aborted&&revision===sequence){
          clearTimeout(expiry);
          setDetailSlots([]);setSelected(null);setDeadline("");setAcceptedRiskReview(null);
          setDetailError(unreadableCatalog(e)?"Availability could not be read. Try checking this date again.":
            e instanceof Error&&e.message?e.message:"Availability unavailable.");
        }});
    };
    retryDetail.current=()=>{
      clearTimeout(expiry);
      setDetailSlots([]);setSelected(null);setDeadline("");setAcceptedRiskReview(null);
      setDetailError(loadingAvailability);
      load();
    };
    load();const timer=setInterval(load,15000);
    return()=>{
      if(detailRequest.current===c)detailRequest.current=null;
      retryDetail.current=null;clearInterval(timer);clearTimeout(expiry);c.abort();
    };
  },[business,browseDay,detailFilter,detailBudget,profileScope,opening]);
  const groups=orderDiscovery(groupBusinesses(filtered),discoveryOrder);
  const discoveryScoped=Boolean(query.trim()||category!=="All"||serviceFilter||localityFilter||budget!==null||minimumRating||visitDay||activeFinishClock);
  const [finishFilter,setFinishFilter]=useState<{business:string;day:string;clock:string}|null>(null);
  const finishClock=finishFilter?.business===business&&finishFilter?.day===browseDay?finishFilter?.clock??"":"";
  const finishCutoff=finishClock&&businessInfo?estimatedFinishCutoff(browseDay,finishClock,businessInfo.timezone):null;
  const matchingSlots=finishClock?detailSlots.filter(s=>finishCutoff!==null&&fitsEstimatedFinish(s,finishCutoff)):detailSlots;
  const hasAvailableTimes=detailSlots.some(slot=>slot.available);
  const current=selected?matchingSlots.find(s=>s.id===selected.id&&s.available)??null:null;
  // A slot withdrawn from an otherwise nonempty date needs a new explicit choice.
  if(selected&&!current) {
    setSelected(null);setDeadline("");setAcceptedRiskReview(null);setSelectionLost(true);
  }
  const cutoff=current&&deadline?resolveBookingDeadline(deadline,current.timezone):null;
  const valid=!!current&&(!deadline||cutoff!==null&&cutoff>Date.parse(current.starts_at));
  const deadlineInstant=cutoff!==null&&valid?new Date(cutoff).toISOString():null;
  const risk=current&&valid?riskFor(current,deadlineInstant??""):"none";
  const needsConsent=risk==="tight"||risk==="at_risk";
  const riskReview=current&&session&&needsConsent?JSON.stringify([
    session.session_id,current.id,current.starts_at,current.estimated_start,current.estimated_finish,
    current.upper_finish,deadlineInstant,dependentId??null,
  ]):null;
  const acceptRisk=riskReview!==null&&acceptedRiskReview===riskReview;
  if(acceptedRiskReview!==null&&!acceptRisk)setAcceptedRiskReview(null);
  const choose=(s:Slot|null)=>{setSelectionLost(false);setBookingConflict(false);if(profileScope&&s&&Date.parse(s.starts_at)<=Date.now()){const expiredId=s.id;setDetailSlots(old=>old.filter(row=>row.id!==expiredId));setDetailError("This time is no longer available. Refresh or choose another date.");s=null;}setSelected(s);setDeadline("");setAcceptedRiskReview(null);setNotice("");key.current=null;};
  function closeBookingDialog(){
    if(!dialog.current?.open)return;
    // The browser queues its close event after restoring focus. Finish the
    // outgoing sheet before unlocking that opener rather than clearing a
    // different sheet if the customer opens it before the event arrives.
    detailRequest.current?.abort();
    rejectedSlots.current.clear();
    setSelectionLost(false);setBookingConflict(false);setSelected(null);
    setDeadline("");setAcceptedRiskReview(null);key.current=null;
    setBusiness(null);setFinishFilter(null);setDetailSlots([]);
    setAttendee(null);setGroupMode(false);
    if(profileScope&&detailError)
      setProfileNotice("The profile availability is no longer available. Explore other appointments below.");
    setProfileScope(null);
    dialog.current.close();
    if(profileScope)requestAnimationFrame(()=>{
      const heading=discoverHeading.current;
      // The dialog restores focus, not scroll. Measure after it closes and
      // do not override focus if another sheet or control has taken it.
      if(!heading||dialog.current?.open||document.activeElement!==heading)return;
      const {top,bottom}=heading.getBoundingClientRect();
      if(top<0||bottom>window.innerHeight)
        heading.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
    });
  }
  async function book(){
    if(!current||!session||busy||!valid||detailError||!current.available||(needsConsent&&!acceptRisk))return;
    setBusy(true);setRecentSingle(null);setNotice("");setBookingConflict(false);
    try{
      const body={slot_id:current.id,deadline:deadlineInstant,accept_risk:acceptRisk,...(dependentId?{dependent_id:dependentId}:{})};
      const fingerprint=JSON.stringify(body);
      if(key.current?.payload!==fingerprint)key.current={payload:fingerprint,key:crypto.randomUUID()};
      const response=await request<unknown>(apiBase,"/schedule/bookings",{method:"POST",sessionRef:session.session_id,key:key.current.key,body});
      const booking=readSingleBookingReceipt(response,current,dependentId);
      if(!booking)throw new Error("Booking could not be confirmed. Retry with the same request.");
      setBookingSnapshot(old=>({sessionRef:session.session_id,asOf:Date.now(),rows:[booking,...(
        old?.sessionRef===session.session_id?old.rows.filter(row=>row.id!==booking.id):[]
      )]}));
      setRecentSingle({sessionRef:session.session_id,id:booking.id,focus:!!dialog.current?.open&&document.visibilityState==="visible"&&document.hasFocus()});
      closeBookingDialog();
      await refresh();
    }catch(cause){
      if(cause instanceof ApiFailure&&cause.status===409&&cause.code==="SLOT_UNAVAILABLE"){
        rejectedSlots.current.add(current.id);
        choose(null);
        setDetailSlots(old=>old.filter(slot=>slot.id!==current.id));
        setBookingConflict(true);
        reviewPanel.current?.focus();
      }else{
        setNotice(cause instanceof Error?cause.message:"Booking could not be confirmed. Retry with the same request.");
        if(cause instanceof ApiFailure&&cause.status===401)expireSession(session.session_id);
      }
    }finally{setBusy(false);}
  }
  return <div className="sq-shell wf-customer wf-editorial-booking" data-theme={theme}><a className="sq-skip" href="#discover">Skip to appointments</a><header className="sq-nav"><Link className="sq-brand" href="/book"><span><svg aria-hidden="true" width="22" height="22" viewBox="0 0 120 110"><path fill="currentColor" d="M6 22 L32 89 L60 46 L88 89 L114 22 L91 22 L81 55 L60 15 L39 55 L29 22 Z"/></svg></span>WINTERFELL<span className="sq-ai">BOOKING</span></Link><nav aria-label="Primary"><a href="#discover">Explore</a><a href="#my-bookings">My bookings</a><Link href="/account">Account</Link><Link href="/business">For businesses</Link>{session?.can_use_operations&&<Link href="/operations">Business workspace</Link>}</nav><button className="sq-icon" aria-label={theme==="dark"?"Use light mode":"Use dark mode"} onClick={()=>setTheme(theme==="dark"?"light":"dark")}>{theme==="dark"?<Sun size={19}/>:<Moon size={19}/>}</button>{session&&<button className="sq-outline" onClick={()=>{signOut(session.session_id);setBookingSnapshot(null);}}>Sign out</button>}</header>
    <main id="wf-main" tabIndex={-1} className="sq-main"><BookingEditorial/>
    {session&&!checking&&!unavailable&&!logoutPending&&<AppointmentOffers session={session} onExpired={onWaitlistSessionExpired} onAccepted={()=>{setWaitlistRevision(revision=>revision+1);void refresh();}}/>}
    <BookingPromise/><section id="discover" className="sq-section" onInputCapture={()=>{profileSearchEdited.current=true;}}><div className="sq-section-head"><div><p className="sq-kicker">Discover</p><h2 ref={discoverHeading} tabIndex={-1}>Find your next appointment</h2></div><button className="sq-outline" onClick={()=>void refresh()}><RefreshCw size={16}/> Refresh</button></div>{profileNotice&&<p role="status">{profileNotice}</p>}{profileLinkDeferred&&<button type="button" className="sq-outline"
      style={{minHeight:44}} aria-disabled={profileLinkChecking} onClick={event=>{
        if(!profileLinkChecking)profileReopen.current?.(event.currentTarget);
      }}>Open linked availability</button>}<div className="wf-editorial-search-panel" role="region" aria-label="Appointment search">
    <p className="wf-editorial-search-label">Search appointments</p>
    <div className="sq-search"><Search size={21}/><input ref={businessSearchField} aria-label="Search businesses and categories" placeholder="Search businesses or categories" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="wf-editorial-search-grid">
    <form className="wf-service-filter" onSubmit={e=>{e.preventDefault();setServiceFilter(serviceDraft.trim());}}><div className="sq-search"><Search size={21} aria-hidden="true"/><input ref={serviceField} aria-label="Search by service" placeholder="Search by service, e.g. haircut" maxLength={80} value={serviceDraft} onChange={e=>setServiceDraft(e.target.value)}/></div><div className="wf-service-actions"><button className="sq-outline" type="submit">Find service</button>{serviceFilter&&<button className="sq-outline" type="button" onClick={()=>{serviceField.current?.focus();setServiceDraft("");setServiceFilter("");}}>Clear service</button>}</div></form>
    <form className="wf-service-filter" onSubmit={e=>{e.preventDefault();const area=localityDraft.trim();
      if(area&&area===localityFilter){void refreshCatalog();return;}
      setLocalityFilter(area);}}>
      <div className="sq-search"><MapPin size={21} aria-hidden="true"/>
        <input ref={localityField} aria-label="Search by locality" placeholder="Search by locality, e.g. Hanamkonda" maxLength={200}
          value={localityDraft} onChange={e=>setLocalityDraft(e.target.value)}/>
      </div>
      <div className="wf-service-actions"><button className="sq-outline" type="submit">Find locality</button>
        {localityFilter&&<button className="sq-outline" type="button"
          onClick={()=>{localityField.current?.focus();setLocalityDraft("");setLocalityFilter("");}}>Clear locality</button>}
      </div>
    </form>
    {localityFilter&&<p>Locality filter: {localityFilter}. Matches the locality listed by businesses, not your device location.</p>}
    <form className="wf-service-filter" onSubmit={e=>{
      e.preventDefault();
      const parsed=parseRupees(budgetDraft);
      if(parsed===undefined){setBudgetError("Enter a budget in rupees, up to ₹10,00,000 and with at most two decimal places.");return;}
      setBudgetError("");
      if(parsed!==null&&parsed===budget){void refreshCatalog();return;}
      setBudget(parsed);
    }}>
      <label className="sq-search">Maximum service price (₹)
        <input aria-describedby="catalog-budget-help" inputMode="decimal" maxLength={10}
          ref={budgetField} value={budgetDraft} onChange={e=>{setBudgetDraft(e.target.value);setBudgetError("");}}/>
      </label>
      <div className="wf-service-actions">
        <button className="sq-outline" type="submit">Apply budget</button>
        {budget!==null&&<button className="sq-outline" type="button" onClick={()=>{budgetField.current?.focus();setBudgetDraft("");setBudget(null);setBudgetError("");}}>Clear budget</button>}
      </div>
      <small id="catalog-budget-help">Only services with a listed price match a budget. No online payment.</small>
      {budgetError&&<p role="alert" className="sq-error">{budgetError}</p>}
    </form>
    <div className="sq-form">
      <label>Minimum business rating
        <select value={minimumRating} onChange={e=>setMinimumRating(Number(e.target.value))} aria-describedby="rating-filter-help">
          {ratingChoices.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <small id="rating-filter-help">Uses the average of visible ratings from completed visits.</small>
    </div>
    <div className="sq-form wf-discovery-visit">
      <label>Visit date<input ref={visitDateField} type="date" value={visitDay} aria-describedby="visit-day-help"
        onChange={e=>{setVisitDay(e.target.value);if(!e.target.value)setDiscoveryFinishClock("");}}/></label>
      <small id="visit-day-help">Search the date in each business’s timezone.</small>
      <label>Estimated finish by<input ref={discoveryFinishField} type="time" value={discoveryFinishClock} disabled={!isVisitDay(visitDay)}
        aria-describedby="discovery-finish-help" onChange={e=>setDiscoveryFinishClock(e.target.value)}/></label>
      <small id="discovery-finish-help">{!isVisitDay(visitDay)&&"Choose a visit date first. "}Matches include a buffer in each business’s local time, not a guaranteed finish.</small>
      {discoveryFinishClock&&<button type="button" className="sq-outline" onClick={clearDiscoveryFinish}>Clear discovery finish-by</button>}
      {visitDay&&<button type="button" className="sq-outline" onClick={()=>{visitDateField.current?.focus();setVisitDay("");setDiscoveryFinishClock("");}}>Clear visit date</button>}
    </div>
    </div></div>
    <div className="sq-form wf-discovery-order">
      <label>Sort appointments
        <select value={discoveryOrder} onChange={event=>setDiscoveryOrder(event.target.value==="price"?"price":"soonest")} aria-describedby="discovery-order-help">
          <option value="soonest">Soonest available</option>
          <option value="price">Lowest listed service price</option>
        </select>
      </label>
      <small id="discovery-order-help">Sorts these results by the service shown on each card. Unlisted prices go last.</small>
    </div>
    <div className="sq-carousel" role="group" aria-label="Business categories">{categories.map(c=><button className="sq-pill" ref={c==="All"?allCategoriesButton:null} aria-pressed={category===c} key={c} onClick={()=>setCategory(c)}>{c}</button>)}</div>
    <div ref={discoveryResults} role="group" aria-label="Appointment search results" tabIndex={-1}>
      {visibleCatalog&&!visibleCatalog.error&&groups.length>0&&<p role="status" aria-atomic="true">Showing {groups.length} {groups.length===1?"business":"businesses"}{discoveryScoped?" matching your search and filters":""}. Each card shows one published appointment time.</p>}
      {visibleCatalog?.error&&<div className="sq-form">
        {catalogRetry?.path===catalogPath?<p role="status">Checking the same appointment search…</p>:<p className="sq-error" role="alert">{visibleCatalog.error}</p>}
        {!visibleCatalog.requiresNarrowing&&<button type="button" className="sq-outline" style={{minHeight:44}}
          aria-disabled={catalogRetry?.path===catalogPath} onClick={event=>void retryDiscovery(event.currentTarget)}>Retry appointment search</button>}
      </div>}
      {!visibleCatalog&&<p role="status">Loading available appointments…</p>}
    {!visibleCatalog?null:visibleCatalog.error&&(activeFinishClock||!slots.length)?null:filtered.length===0?<div className="sq-empty" style={businessSearchMiss||categoryMiss||activeFinishClock?{paddingBlock:"clamp(1rem, 5vw, 2rem)",paddingInline:"clamp(1rem, 4vw, 2rem)"}:undefined}><CalendarDays size={32} aria-hidden="true"/>
      {categoryMiss?<><h3>No matching businesses in this category</h3>
        <p>Clear the category to see matches. Your search and other filters stay applied.</p>
        <button type="button" className="sq-outline" style={{minHeight:44}} onClick={()=>{
          allCategoriesButton.current?.focus();setCategory("All");
        }}>Clear category</button>
      </>:businessSearchMiss?<><h3>No matching businesses</h3>
        <p>Clear the business search. Your other filters stay applied.</p>
        <button type="button" className="sq-outline" style={{minHeight:44}} onClick={()=>{
          businessSearchField.current?.focus();setQuery("");
        }}>Clear business search</button>
      </>:<><h3>No published appointments found</h3>
        {activeFinishClock?<><p>Try this date without the finish estimate. Your other filters stay applied.</p>
          <button type="button" className="sq-outline" style={{minHeight:44}} onClick={clearDiscoveryFinish}>Search this date without finish-by</button>
        </>:<p>{discoveryScoped?"No published times match this combination. Try changing a filter or choosing another visit date.":"Try another search or ask a business to publish available slots."}</p>}
      </>}
    </div>:<DiscoverResults>{groups.map(group=>{const s=group[0];const price=listedPrice(displayedPrice(s));return <DiscoverResultCard key={s.tenant_id} onFocusLost={focusDiscoveryResults}><BusinessArt category={s.category}/><div className="sq-result-body"><span className="sq-kicker">{s.category}</span><h3><span>{s.business}</span></h3><p>{serviceFilter?`Next available service: ${s.service}`:"Discover services, specialists and available dates."}</p><p>{s.service} · {price!==null?`Listed price ${price}`:"Price not listed"}</p><div className="sq-result-time"><CalendarDays size={17}/><span>{activeFinishClock?"Matching published time":"Next published time"}<br/><strong>{formatTime(s.starts_at,s.timezone)}</strong></span></div><button className="sq-primary" onClick={()=>{contextRequest.current?.abort();setProfileScope(null);setProfileNotice("");setProfileLinkDeferred(false);setProfileLinkChecking(false);setBusiness(s.tenant_id);setBusinessInfo(s);setDetailFilter(serviceFilter);setDetailBudget(budget);const day=localDate(s.starts_at,s.timezone);setBrowseDay(day);
      setFinishFilter(activeFinishClock&&day===visitDay?{business:s.tenant_id,day,clock:activeFinishClock}:null);setBrowseDays(calendarDays(localDate(new Date().toISOString(),s.timezone),366));setDetailSlots([]);setDetailError(loadingAvailability);choose(null);setOpening(value=>value+1);dialog.current?.showModal();}}>Explore availability <ArrowUpRight size={16}/></button><Link className="sq-outline" href={`/business/${s.tenant_id}`} aria-label={`View profile for ${s.business}`}>Business profile</Link></div></DiscoverResultCard>;})}</DiscoverResults>}</div></section>
    <section id="my-bookings" className="sq-section"><div className="sq-section-head"><div><p className="sq-kicker">Your day</p><h2 ref={bookingsHeading} tabIndex={-1}>My bookings</h2></div>{session&&<button type="button" ref={historyRefresh} className="sq-outline" style={{minHeight:44}}
      aria-disabled={historyRefreshing} onClick={()=>void refreshBookings("user")}>Refresh</button>}</div>{cancellationCheck&&cancellationCheck.sessionRef===bookingSessionRef&&cancellationCheck.asOf===bookingSnapshot?.asOf&&!checking&&!unavailable&&!logoutPending&&!historyFailure&&<p role="status">{cancellationCheck.message}</p>}{checking?<p role="status">Checking your secure session…</p>:unavailable?<p role="status">Session service unavailable. Use the session retry above.</p>:logoutPending?<p>Complete sign out before signing in again.</p>:!session?<div className="sq-auth"><SignIn onSession={setSession}/></div>:<BookingHistory key={session.session_id} bookings={bookings}
      asOf={bookingSnapshot?.sessionRef===session.session_id?bookingSnapshot.asOf:0}
      failure={historyFailure} refreshing={historyRefreshing} onBrowseAppointments={()=>{
        discoverHeading.current?.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
        discoverHeading.current?.focus({preventScroll:true});
      }}
      renderBooking={(b,readOnly)=><BookingCard key={b.id} booking={b} readOnly={readOnly||rescheduleStatusRead?.sessionRef===session.session_id&&rescheduleStatusRead.bookingId===b.id} session={session} asOf={bookingSnapshot?.asOf??0} checkingStatus={historyRefreshing} onCheckStatus={()=>void checkCancellationStatus(b)} onReschedule={()=>{if(Date.parse(b.slot.starts_at)<=Date.now()){setNotice("This appointment can no longer be changed.");void refresh();return;}setChange({booking:b,sessionRef:session.session_id});}} onCancel={(next,restoreFocus)=>{
        if(restoreFocus)bookingsHeading.current?.focus();
        setCancellationCheck(null);
        setBookingSnapshot(old=>old?.sessionRef===session.session_id
          ?{...old,asOf:Date.now(),rows:old.rows.map(row=>row.id===next.id?next:row)}:old);
        setNotice(`Appointment ${tokenLabel(next.token_number)} cancelled.`);
        void refresh();
      }}/>}/>}
      {session&&!checking&&!unavailable&&!logoutPending&&<PrivateGroupReceipts key={"group-receipts:"+session.session_id} session={session}
        recent={recentGroup?.sessionRef===session.session_id?recentGroup.receipt:null}
        revision={receiptRevision} onExpired={onWaitlistSessionExpired} onChanged={()=>void refresh()}/>}
    </section>{session&&!checking&&!unavailable&&!logoutPending&&<><RescheduleProposals key={"reschedule-proposals:"+session.session_id} session={session} bookings={bookings} onExpired={onWaitlistSessionExpired} onAccepted={(next,previousId)=>{setBookingSnapshot(old=>({sessionRef:session.session_id,asOf:Date.now(),rows:[next,...(old?.sessionRef===session.session_id?old.rows.filter(row=>row.id!==previousId&&row.id!==next.id):[])]}));void refresh();}}/><AppointmentWaitlist key={waitlistRevision} session={session} onExpired={onWaitlistSessionExpired}/></>}{notice&&<p role="status" className="sq-notice">{notice}</p>}<SingleBookingConfirmation receiptId={session&&!unavailable&&!logoutPending&&recentSingle?.sessionRef===session.session_id&&!notice?recentSingle.id:null} focusOnArrival={recentSingle?.focus??false} onView={()=>bookingsHeading.current?.focus()}/></main><footer className="sq-footer">WINTERFELL · Estimates are not guaranteed. {session?.can_use_queue&&<Link href="/queue">Staff queue</Link>}</footer>
    {!historyFailure&&change&&session?.session_id===change.sessionRef&&<RescheduleDialog key={change.booking.id} booking={change.booking} session={session} onClose={()=>setChange(null)} onCheckBookings={()=>void checkRescheduledBooking(change.booking.id)} onExpired={onWaitlistSessionExpired} onChanged={next=>{setBookingSnapshot(old=>({sessionRef:session.session_id,asOf:Date.now(),rows:[next,...(old?.sessionRef===session.session_id?old.rows.filter(row=>row.id!==change.booking.id&&row.id!==next.id):[])]}));setChange(null);setNotice("Appointment changed. Your new reference is "+tokenLabel(next.token_number)+".");void refresh();}}/>}
    <dialog ref={dialog} className="sq-sheet wf-booking-sheet wf-premium-sheet" aria-label="Book your visit" onCancel={event=>{
      event.preventDefault();
      if(!busy)closeBookingDialog();
    }}><div className="wf-booking-toolbar">
      <span>Book your visit</span><button type="button" className="sq-outline" aria-label="Close booking" disabled={busy} onClick={closeBookingDialog}>Close</button>
    </div><div className="wf-booking-body">{business&&<><div className="wf-booking-cover"><BusinessArt category={businessInfo?.category??"other"}/><div><p className="sq-kicker">Your visit / availability</p><h2>{businessInfo?.business??"Select a time"}</h2><p>Choose the day, service and professional that suit you. · {businessInfo?.timezone}</p></div></div><BusinessDetails key={`${business}:${session?.session_id??"guest"}`} business={business} session={session}/><div className="wf-booking-columns"><div className="wf-booking-choices">{profileScope&&<p role="status">Profile filters are active. Choose a time yourself; this link does not reserve an appointment. To explore all businesses, close this sheet.</p>}<VisitCalendar headingRef={calendarHeading} day={browseDay} days={browseDays} disabled={busy} onChange={d=>{if(d===browseDay)return;setBrowseDay(d);setFinishFilter(null);setDetailSlots([]);setDetailError(loadingAvailability);choose(null);}}/><h3 ref={visitAvailabilityHeading} tabIndex={-1} className="wf-availability-date">Availability for {visitDateLabel(browseDay)}</h3><div className="wf-service-actions" role="group" aria-label="Availability refresh">{detailLoading?<p role="status">{loadingAvailability}</p>:detailError&&<p role="alert" className="sq-error">{detailError}</p>}
      <button ref={refreshDate} type="button" className="sq-outline" style={{minHeight:44}} aria-disabled={busy||detailLoading}
        onClick={()=>{if(!busy&&!detailLoading)retryDetail.current?.();}}>Check this date again</button></div>{detailFilter&&<div className="wf-service-actions"><p>Showing services matching &quot;{detailFilter}&quot;</p><button type="button" className="sq-outline" disabled={busy} onClick={()=>{visitAvailabilityHeading.current?.focus();setDetailFilter("");setDetailSlots([]);setDetailError(loadingAvailability);choose(null);}}>Show all services here</button></div>}{detailBudget!==null&&<div className="wf-service-actions">
      <p>Maximum listed price: {listedPrice(detailBudget)}</p>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>{visitAvailabilityHeading.current?.focus();setDetailBudget(null);setDetailSlots([]);setDetailError(loadingAvailability);choose(null);}}>Clear budget here</button>
    </div>}<div className="sq-form">
      <label>Show times estimated to finish by
        <input ref={finishField} type="time" value={finishClock} disabled={busy} aria-describedby="finish-filter-help"
          onChange={e=>{setFinishFilter(business&&e.target.value?{business,day:browseDay,clock:e.target.value}:null);choose(null);}}/>
      </label>
      <small id="finish-filter-help">{businessInfo?.timezone}: uses the later end of the finish estimate. Not a guarantee or booking deadline.</small>
      {finishClock&&<button className="sq-outline" type="button" disabled={busy} onClick={()=>{finishField.current?.focus();setFinishFilter(null);choose(null);}}>Clear finish-by filter</button>}
      {finishClock&&finishCutoff===null&&<p role="alert">Choose a valid, unambiguous local time.</p>}
      {finishClock&&finishCutoff!==null&&!detailError&&hasAvailableTimes&&!matchingSlots.some(slot=>slot.available)&&<p role="status">No loaded times meet this finish estimate.</p>}
    </div>{!detailError&&!hasAvailableTimes&&<div className="wf-empty-visit-date">
      <p role="status">{detailFilter||detailBudget!==null?"No available times match your filters on this date.":"No appointments are available to book on this date."}</p>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>calendarHeading.current?.focus()}>Choose another date</button>
      {!detailFilter&&detailBudget===null&&!profileScope&&<small>{session&&!checking&&!unavailable&&!logoutPending
        ?"If the business accepts waitlist entries, choose a service and date in the waitlist. Nothing is reserved."
        :"Sign in under My bookings to see whether this business accepts waitlist entries."}</small>}
      {!detailFilter&&detailBudget===null&&!profileScope&&session&&!checking&&!unavailable&&!logoutPending&&
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>{
          const target=document.getElementById(appointmentWaitlistHeading);
          if(!target)return;
          closeBookingDialog();
          target.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
          target.focus({preventScroll:true});
        }}>See appointment waitlist</button>}
    </div>}<Availability hideChoices={Boolean(detailError)||!hasAvailableTimes} key={`${business}:${browseDay}:${detailFilter}:${detailBudget}:${profileScope?JSON.stringify(profileScope):""}`} profileContext={Boolean(profileScope)} slots={detailSlots} finishCutoff={finishClock?finishCutoff:undefined} selected={current} onSelect={choose} disabled={busy}/>{selectionLost&&!detailError&&<p role="status">Your earlier time choice was cleared when availability changed. Choose a time to continue.</p>}{current&&<button type="button" className="sq-outline wf-review-jump" onClick={event=>{
      const scroller=event.currentTarget.closest(".wf-booking-body");
      const review=scroller?.querySelector<HTMLElement>("#visit-review");
      if(!scroller||!review)return;
      review.focus({preventScroll:true});
      scroller.scrollTop+=review.getBoundingClientRect().top-scroller.getBoundingClientRect().top-12;
    }}>Review selected appointment <ArrowUpRight size={16}/></button>}</div><aside ref={reviewPanel} id="visit-review" className="wf-booking-review" aria-label="Appointment summary" tabIndex={-1}>
      {bookingConflict&&<div className="sq-form">
        <p role="alert" className="sq-error">This time is no longer available. No appointment was booked. Choose another time to continue.</p>
        <button type="button" className="sq-outline" style={{minHeight:44}} disabled={busy||detailLoading}
          onClick={()=>{refreshDate.current?.focus();retryDetail.current?.();}}>Look for another time</button>
      </div>}
      {session&&<button type="button" className="sq-outline" aria-pressed={groupMode} disabled={busy} onClick={()=>setGroupMode(mode=>!mode)}>Book multiple visits</button>}
      {groupMode&&session?<div className="sq-form">
        {current&&<BookingAttendee key={session.session_id} session={session} selected={dependentId} disabled={busy}
          onSelect={(id,name)=>setAttendee({sessionRef:session.session_id,id,name})} onExpired={onWaitlistSessionExpired}/>}
        <GroupCheckout key={session.session_id} session={session}
          candidate={current?.available&&!detailError?{slot:current,dependentId,attendee:dependentId?attendee?.name??"Selected dependent":"Myself"}:null}
          busy={busy} setBusy={setBusy} onExpired={onWaitlistSessionExpired} onConfirmed={confirmGroup}/>
      </div>:!current?<div className="wf-review-empty"><CalendarDays size={28}/><h3>Your visit, at a glance</h3><p>Select an available time to review the selected start, estimated finish and optional finish-by deadline.</p></div>:<><p className="sq-kicker">Review · Not booked yet</p><h2>{current.service}</h2><p>{current.business} · {current.professional}</p>{current.branch_name&&<p>{current.branch_name}</p>}<p>Times shown in {current.timezone}. An estimated finish is not guaranteed.</p>
    <div className="sq-timing">
      <div><small>Selected appointment start</small><strong><time dateTime={current.starts_at}>{formatTime(current.starts_at,current.timezone)} ({appointmentTimeOffset(current.starts_at,current.timezone)})</time></strong></div>
      <div><small>Estimated finish</small><strong><time dateTime={current.estimated_finish}>{formatTime(current.estimated_finish,current.timezone)} ({appointmentTimeOffset(current.estimated_finish,current.timezone)})</time></strong></div>
    </div><button type="button" className="sq-outline" disabled={busy} onClick={event=>{
      const scroller=event.currentTarget.closest(".wf-booking-body");
      const target=scroller?.querySelector<HTMLButtonElement>(".wf-time-grid button[aria-pressed='true']:not(:disabled)")
        ??scroller?.querySelector<HTMLHeadingElement>("[data-time-choices-heading]")
        ??refreshDate.current;
      if(!scroller||!target)return;
      target.focus({preventScroll:true});
      scroller.scrollTop+=target.getBoundingClientRect().top-scroller.getBoundingClientRect().top-12;
    }}>Back to time choices</button><form className="sq-form" onSubmit={e=>{e.preventDefault();void book();}}>{session&&<BookingAttendee key={session.session_id} session={session} selected={dependentId} disabled={busy} onSelect={(id,name)=>setAttendee({sessionRef:session.session_id,id,name})} onExpired={onWaitlistSessionExpired}/>}<label>Optional finish-by deadline ({current.timezone})<input disabled={busy} type="datetime-local" value={deadline} aria-describedby="visit-deadline-purpose" onChange={e=>{setDeadline(e.target.value);setAcceptedRiskReview(null);}}/></label>
    <small id="visit-deadline-purpose">Set a time you need to leave by. This does not change the selected start. Shortcuts add time to the selected start.</small>
    <div className="wf-options" role="group" aria-label="Deadline shortcuts from selected start">{[30,60,120].map(m=><button type="button" disabled={busy} className="wf-option" key={m} onClick={()=>{setDeadline(deadlineFieldValue(Date.parse(current.starts_at)+m*60000,current.timezone));setAcceptedRiskReview(null);}}>+{m} min</button>)}<button type="button" disabled={busy} className="wf-option" onClick={()=>{setDeadline("");setAcceptedRiskReview(null);}}>Flexible</button></div>{!valid&&<p role="alert" className="sq-error">Choose a valid time in the business’s timezone after your appointment starts.</p>}{risk!=="none"&&<p className={risk==="on_track"?"sq-positive":"sq-error"}>Deadline {risk.replaceAll("_"," ")} · Estimates include a configured buffer, not a guarantee.</p>}{(risk==="tight"||risk==="at_risk")&&<label className="sq-check"><input type="checkbox" checked={acceptRisk} onChange={e=>setAcceptedRiskReview(e.target.checked?riskReview:null)}/> I accept the risk that this visit may finish after my deadline.</label>}{session&&<button className="sq-primary" disabled={busy||!current.available||!valid||!!detailError||((risk==="tight"||risk==="at_risk")&&!acceptRisk)}>{busy?"Confirming…":"Confirm appointment"}</button>}</form>{!session&&!checking&&!unavailable&&!logoutPending&&<SignIn onSession={setSession}/>} {notice&&<p role="status" className="sq-error">{notice}</p>}</>}</aside></div></>}</div></dialog></div>;
}
