"use client";
import { CalendarDays, ChevronDown, ClipboardList, Clock3, LayoutDashboard, MapPin, Moon, PanelLeftClose, PanelLeftOpen, RefreshCw, Settings2, Sun, Users, UserRoundCog } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, MouseEvent } from "react";
import { apiBase, ApiFailure, formatTime, localDate, request, tokenLabel } from "../../lib/schedule-api";
import type { Booking, Professional, Service, Slot, Tenant } from "../../lib/schedule-api";
import { AppointmentCheckIn } from "./appointment-check-in";
import receptionStyles from "./reception-reservation.module.css";
import { useSession } from "../session-provider";
import { WorkspaceGate } from "../workspace-gate";
import { SignIn } from "../book/auth";
import { OperationsCalendar } from "./calendar";
import { intervalState, timeBand } from "./calendar-grid-model";
import { RecurringStudio } from "./recurring";
import { SlotAssignmentFields, slotAssignment } from "./slot-assignment";
import { StaffStudio } from "./staff";
import { AppointmentClosures } from "./appointment-closures";
import closureStyles from "./appointment-closures.module.css";
import { DisruptionTracker } from "./disruption-tracker";
import { RescheduleProposalAction } from "./reschedule-proposal";
import { RecoveryOptionsAction } from "./recovery-options";
import { currentRecoveryBooking } from "./recovery-proposal-selection";
import type { RecoveryProposalSelection } from "./recovery-proposal-selection";
import type { Session } from "../../lib/schedule-api";
import { CounterStudio } from "./counters";
import { ServiceModeControls } from "./service-mode-controls";
import { ServicePrices } from "./service-prices";
import { AppointmentWaitlistStaff } from "./appointment-waitlist-staff";
import { AppointmentOffersStaff } from "./appointment-offers-staff";
import { LocationsStudio } from "./locations";
import { BranchTravelSettings } from "./branch-travel-settings";
import { BusinessProfileStudio } from "../book/profile";
import { BusinessVerificationRequest } from "./business-verification";
import { RatingDisputes } from "../platform-rating-moderation/rating-disputes";
import { ProfessionalVerificationPanel } from "./professional-verification";
import { PrivateBusinessMedia } from "./private-business-media";
import { PrivilegedMfaPanel } from "./privileged-mfa";
import "./workspace-editorial.css";
import { ReservationLookup, type ReservationLookupHandle, reservationReferenceInputId } from "./reservation-lookup";
import reservationLookupStyles from "./reservation-lookup.module.css";
import { AppointmentQueuePolicy } from "./appointment-queue-policy";
import { WalkInRejoinPolicy } from "./walk-in-rejoin-policy";
import styles from "./workspace-tabs.module.css";
import {requestedWalkInSetup} from "./walk-in-setup";
import {WalkInGapPreview} from "./walk-in-gap-preview";

type FinalReservationAction="cancel"|"no_show";
type ReservationReview={scope:string;booking:Booking;action:FinalReservationAction;trigger:HTMLButtonElement};
const reservationActions=(status:Booking["status"])=>status==="confirmed"?["check_in","no_show","cancel"]:
  status==="checked_in"?["start","cancel"]:status==="serving"?["extend","complete"]:[];

function ReservationStatusReview({review,available,pending,current,onRetry,onClose,onConfirm,onReveal}:{
  review:ReservationReview;available:boolean;pending:boolean;current:boolean;
  onRetry:()=>void;onClose:()=>void;onConfirm:()=>void;onReveal?:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return ()=>element?.close();
  },[]);
  const cancellation=review.action==="cancel";
  return <dialog ref={dialog} className="sq-sheet wf-booking-sheet wf-premium-sheet"
    aria-labelledby="reservation-status-review-title" onCancel={event=>{event.preventDefault();onClose();}}>
    <section className="sq-section">
      <h2 id="reservation-status-review-title">{cancellation?"Cancel reservation":"Mark reservation as no-show"}</h2>
      <p>{tokenLabel(review.booking.token_number)} · {review.booking.slot.service} · {formatTime(review.booking.slot.starts_at,review.booking.slot.timezone)}</p>
      <p>{cancellation?"This cancels only the selected reservation.":"This marks only the selected reservation as a no-show."}</p>
      {!available&&<p role="status">{pending?"Refreshing reservations. Confirmation is paused.":"Reservations are unavailable. Refresh before confirming."}</p>}
      {available&&!current&&<p role="alert">This reservation changed. Review its latest status before taking another action.</p>}
      <div className="sq-actions">
        <button type="button" className="sq-outline" autoFocus onClick={onClose}>Keep reservation</button>
        <button type="button" className="sq-outline" aria-disabled={pending} onClick={()=>{if(!pending)onRetry();}}>
          Refresh reservation board
        </button>
        {available&&!current&&onReveal&&<button type="button" className="sq-outline" style={{minHeight:44}}
          onClick={onReveal}>See updated reservation</button>}
        <button type="button" className={"sq-primary "+styles.reviewConfirm} aria-disabled={!available||!current}
          onClick={()=>{if(available&&current)onConfirm();}}>
          {cancellation?"Confirm cancellation":"Confirm no-show"}
        </button>
      </div>
    </section>
  </dialog>;
}

async function submitForm(event:FormEvent<HTMLFormElement>, handler:(data:FormData)=>Promise<boolean>){
  event.preventDefault();
  const form=event.currentTarget;
  if(await handler(new FormData(form)))form.reset();
}

const roles=new Set(["owner","manager","receptionist"]);
const tabs=[
  {id:"overview",label:"Overview",icon:LayoutDashboard,access:"all"},
  {id:"calendar",label:"Calendar",icon:CalendarDays,access:"staff"},
  {id:"reception",label:"Reception",icon:Users,access:"staff"},
  {id:"reservations",label:"Reservations",icon:ClipboardList,access:"staff"},
  {id:"waitlist",label:"Waitlist",icon:ClipboardList,access:"staff"},
  {id:"configuration",label:"Configuration",icon:Settings2,access:"staff"},
  {id:"rolling-schedules",label:"Rolling schedules",icon:Clock3,access:"manager"},
  {id:"business-profile",label:"Business profile",icon:Settings2,access:"manager"},
  {id:"locations",label:"Locations",icon:MapPin,access:"manager"},
  {id:"service-counters",label:"Service counters",icon:Users,access:"manager"},
  {id:"staff-access",label:"Staff access",icon:UserRoundCog,access:"owner"},
] as const;
type Tab=(typeof tabs)[number]["id"];
const dailyTabs=new Set<Tab>(["overview","calendar","reception","reservations"]);
const dailyActions=[
  {tab:"calendar",title:"See today’s bookings",hint:"Find out who is coming and when.",Icon:CalendarDays},
  {tab:"reception",title:"Check in a customer",hint:"Scan an appointment QR or book for someone at the desk.",Icon:Users},
  {tab:"reservations",title:"Start or finish a visit",hint:"Find a checked-in customer, begin service, or mark it complete.",Icon:ClipboardList},
] as const;
const legacyTabs:Readonly<Partial<Record<string,Tab>>>={
  "#wf-main":"overview","#ops-calendar":"calendar","#reception-form":"reception",
  "#ops-bookings":"reservations","#ops-configuration":"configuration","#publish-schedule":"configuration",
  "#recurring-schedule":"rolling-schedules","#business-profile":"business-profile","#service-counters":"service-counters",
  "#staff-access":"staff-access","#locations-inventory":"locations",
};
const tabChange="winterfell:operations-tab";
function subscribeTab(notify:()=>void){
  window.addEventListener("popstate",notify);
  window.addEventListener("hashchange",notify);
  window.addEventListener(tabChange,notify);
  return ()=>{
    window.removeEventListener("popstate",notify);
    window.removeEventListener("hashchange",notify);
    window.removeEventListener(tabChange,notify);
  };
}
function currentTab(){
  const query=new URLSearchParams(window.location.search).get("tab");
  return query ?? legacyTabs[window.location.hash] ?? "overview";
}
function serverTab(){return "overview";}
function locationSearch(){return window.location.search;}
function serverSearch(){return "";}
function clearWalkInSetup(){
  const url=new URL(window.location.href);
  if(!url.searchParams.has("reserve_business")&&!url.searchParams.has("reserve_service"))return;
  url.searchParams.delete("reserve_business");
  url.searchParams.delete("reserve_service");
  window.history.replaceState(null,"",url);
  window.dispatchEvent(new Event(tabChange));
}
function tabHref(tab:Tab){return "/operations?tab="+tab;}
function openTab(tab:Tab, focusId?:string){
  const url=new URL(window.location.href);
  url.searchParams.set("tab",tab);
  url.hash="";
  if(url.href!==window.location.href){
    window.history.pushState(null,"",url);
    window.dispatchEvent(new Event(tabChange));
  }
  window.requestAnimationFrame(()=>{
    ((focusId && document.getElementById(focusId)) || document.getElementById("operations-active-panel"))?.focus();
  });
}
function tabClick(event:MouseEvent<HTMLAnchorElement>,tab:Tab){
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  openTab(tab);
}
export default function Operations(){
  const {session,epoch,expireSession}=useSession();
  const [recoveredAt,setRecoveredAt]=useState<number|null>(null);
  function onRecovered(reference:string){
    if(session?.session_id!==reference)return;
    setRecoveredAt(epoch);
    expireSession(reference);
  }
  return <WorkspaceGate kind="operations" signedOutNotice={!session&&recoveredAt===epoch-1
    ?"Test authenticator replaced. Sign in again to continue.":undefined}>
    <OperationsWorkspace key={session?epoch:"signed-out"} onRecovered={onRecovered}/>
  </WorkspaceGate>;
}
function BookingProposalActions({booking,bookings,tenant,session,disabled,onExpired,asOf}:{
  booking:Booking;bookings:Booking[];tenant:Tenant;session:Session;disabled:boolean;onExpired:()=>void;asOf:number;
}){
  const [recovery,setRecovery]=useState<RecoveryProposalSelection|null>(null);
  // The wrapper is keyed by authorized business/session/booking/version in the workspace.
  // A refreshed booking list or role change must not keep a stale shortcut open.
  const active=recovery&&currentRecoveryBooking(recovery,{tenant,session,bookings},Math.max(recovery.receivedAt,asOf))?.id===booking.id
    ?recovery:null;
  return <>
    <RescheduleProposalAction booking={booking} tenant={tenant.id} session={session} disabled={disabled}
      onExpired={onExpired} recovery={active} onRecoveryClose={()=>setRecovery(null)}/>
    <RecoveryOptionsAction booking={booking} tenant={tenant.id} timezone={tenant.timezone} session={session}
      disabled={disabled||Boolean(active)} onExpired={onExpired} onReview={selection=>{
        if(disabled||currentRecoveryBooking(selection,{tenant,session,bookings},Date.now())?.id!==booking.id)return false;
        setRecovery(selection);return true;
      }}/>
  </>;
}
function OperationsWorkspace({onRecovered}:{onRecovered:(reference:string)=>void}){
  const [sidebarCompact,setSidebarCompact]=useState(false);
  const [moreTools,setMoreTools]=useState<boolean|null>(null);
  const [calendarDay,setCalendarDay]=useState("");const [initialDate]=useState(()=>new Date().toISOString());const [calendarOffset,setCalendarOffset]=useState(0);
  const [boardPendingScope,setBoardPendingScope]=useState("");
  const [reservationReview,setReservationReview]=useState<ReservationReview|null>(null);
  const reservationsHeading=useRef<HTMLHeadingElement>(null);
  const reservationLookup=useRef<ReservationLookupHandle>(null);
  const [arrivalReference,setArrivalReference]=useState<{tenant:string;session:string;number:number}|null>(null);
  const [overviewRead,setOverviewRead]=useState<{scope:string;status:"loading"|"available"|"unavailable"}|null>(null);
  const [slotsLoaded,setSlotsLoaded]=useState(false);const viewVersion=useRef(0);const requestVersion=useRef(0);
  const [theme,setTheme]=useState("dark");const {session,setSession,expireSession,signOut}=useSession();const [tenants,setTenants]=useState<Tenant[]>([]);const [tenant,setTenant]=useState("");const [services,setServices]=useState<Service[]>([]);const [professionals,setProfessionals]=useState<Professional[]>([]);const [slots,setSlots]=useState<Slot[]>([]);const [bookings,setBookings]=useState<Booking[]>([]);const [bookingsAsOf,setBookingsAsOf]=useState(0);const [error,setError]=useState("");const [message,setMessage]=useState("");const [busy,setBusy]=useState(false);const [slotId,setSlotId]=useState("");const [deadline,setDeadline]=useState("");const [acceptRisk,setAcceptRisk]=useState(false);const retry=useRef<{signature:string;key:string}|null>(null);
  const activeTenant=tenants.find(t=>t.id===tenant);const selectedDay=calendarDay||(activeTenant?localDate(initialDate,activeTenant.timezone):"");const manager=activeTenant?.role==="owner"||activeTenant?.role==="manager";
  const overviewScope=JSON.stringify([session?.session_id,tenant,selectedDay,calendarOffset]);
  const overviewStatus=overviewRead?.scope===overviewScope?overviewRead.status:"loading";
  const boardPending=boardPendingScope===overviewScope||overviewStatus==="loading";
  const boardAvailable=overviewStatus==="available"&&!boardPending;
  const requestedTab=useSyncExternalStore(subscribeTab,currentTab,serverTab);
  const setupSearch=useSyncExternalStore(subscribeTab,locationSearch,serverSearch);
  const setup=requestedWalkInSetup(setupSearch);
  const setupService=setup?.tenant===activeTenant?.id&&slotsLoaded
    ?services.find(s=>s.id===setup?.service&&s.active&&s.mode!=="appointment_only"):undefined;
  const setupServiceId=setupService?.id;
  useEffect(()=>{
    if(setupServiceId)document.getElementById("manual-reserve-heading")?.focus();
  },[setupServiceId]);
  const canSeeTabs=Boolean(session&&activeTenant);
  const links=tabs.filter(({access})=>access==="all"||canSeeTabs&&(access==="staff"||access==="manager"&&manager||access==="owner"&&activeTenant?.role==="owner"));
  const tab=links.find(item=>item.id===requestedTab)?.id??"overview";
  useEffect(()=>{
    if(tab!=="reservations"||!arrivalReference)return;
    // The lookup reads the handoff on mount. Clear only that consumed value.
    queueMicrotask(()=>setArrivalReference(current=>current===arrivalReference?null:current));
  },[tab,arrivalReference]);
  const [lostReceptionScope,setLostReceptionScope]=useState<string|null>(null);
  const receptionReady=slotsLoaded&&boardAvailable;
  // Preserve focus during a refresh of loaded intervals without enabling stale selections.
  const receptionChecking=slotsLoaded&&overviewStatus==="available"&&boardPending&&!busy;
  const receptionSlots=slots.filter(slot=>slot.available);
  const receptionSelection=receptionSlots.find(slot=>slot.id===slotId);
  const receptionDate=receptionSelection?new Intl.DateTimeFormat("en-GB",{dateStyle:"long",timeZone:receptionSelection.timezone}).format(new Date(receptionSelection.starts_at)):null;
  const receptionSelectionGone=Boolean(slotId&&!receptionSelection&&receptionReady);
  // Discard the stale choice in this render so later refreshes cannot restore it.
  if(tab==="reception"&&receptionSelectionGone){
    setLostReceptionScope(overviewScope);
    setSlotId("");setAcceptRisk(false);
  }

  const extraLinks=links.filter(item=>!dailyTabs.has(item.id));
  const toolsExpanded=moreTools??!dailyTabs.has(tab);
  function sectionLink({id,label,icon:Icon}:(typeof tabs)[number]){
    return <a key={id} href={tabHref(id)} aria-current={tab===id?"page":undefined}
      title={label} onClick={event=>{if(dailyTabs.has(id))setMoreTools(null);tabClick(event,id);}}>
      <Icon aria-hidden="true" size={19}/><span>{label}</span>
    </a>;
  }
  const onCounterSessionExpired=useCallback(()=>{if(session)expireSession(session.session_id);},[session,expireSession]);
  useEffect(()=>{if(!session)return;const c=new AbortController();request<{items:Tenant[]}>(apiBase,"/tenants",{sessionRef:session.session_id,signal:c.signal}).then(r=>{if(!c.signal.aborted){const allowed=r.items.filter(t=>roles.has(t.role)&&t.status==="active");setTenants(allowed);setTenant(t=>{
      const requested=requestedWalkInSetup(window.location.search);
      const preferred=allowed.find(x=>x.id===requested?.tenant);
      return allowed.some(x=>x.id===t)?t:preferred?.id??allowed[0]?.id??"";
    });}}).catch(e=>{if(!c.signal.aborted){setError(e instanceof Error?e.message:"Could not load businesses.");if(e instanceof ApiFailure&&e.status===401)expireSession(session.session_id);}});return()=>c.abort();},[session,expireSession]);
  const refresh=useCallback(async(signal?:AbortSignal, explicit=false)=>{
    if(!session||!tenant||!selectedDay)return;
    const refreshScope=JSON.stringify([session.session_id,tenant,selectedDay,calendarOffset]);
    const revision=viewVersion.current;
    const sequence=++requestVersion.current;
    const opts={sessionRef:session.session_id,tenant,signal};
    setBoardPendingScope(refreshScope);
    if(explicit)setOverviewRead({scope:refreshScope,status:"loading"});
    try{
      const [sv,pr,sl,bk]=await Promise.all([
        request<{items:Service[]}>(apiBase,"/services",opts),
        request<Professional[]>(apiBase,"/schedule/professionals",opts),
        request<Slot[]>(apiBase,`/schedule/slots?day=${encodeURIComponent(selectedDay)}&offset=${calendarOffset}`,opts),
        request<Booking[]>(apiBase,"/schedule/reception-bookings",opts),
      ]);
      if(signal?.aborted||revision!==viewVersion.current||sequence!==requestVersion.current)return;
      setSlotsLoaded(true);setServices(sv.items);setProfessionals(pr);setSlots(sl);setBookings(bk);
      setBookingsAsOf(Date.now());setError("");
      setOverviewRead({scope:refreshScope,status:"available"});setBoardPendingScope("");
    }catch(e){
      if(signal?.aborted||revision!==viewVersion.current||sequence!==requestVersion.current)return;
      setSlotsLoaded(false);setError(e instanceof Error?e.message:"Could not load appointments.");
      setOverviewRead({scope:refreshScope,status:"unavailable"});setBoardPendingScope("");
      if(e instanceof ApiFailure&&[401,403,404].includes(e.status)){
        if(e.status===401)expireSession(session.session_id);
        setBookings([]);setSlots([]);setServices([]);setProfessionals([]);setTenant("");
      }
    }
  },[session,tenant,expireSession,selectedDay,calendarOffset]);
  useEffect(() => {
    const c = new AbortController();
    const initial = setTimeout(() => void refresh(c.signal), 0);
    const timer = setInterval(() => void refresh(c.signal), 20000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      c.abort();
    };
  }, [refresh]);
  async function mutate(path:string,body:unknown,method="POST",key?:string,includeTenant=true){if(!session||busy)return false;const revision=viewVersion.current;setBusy(true);setError("");setMessage("");try{await request(apiBase,path,{method,body,key,sessionRef:session.session_id,tenant:includeTenant?tenant:undefined});if(revision===viewVersion.current){setMessage("Saved successfully.");await refresh();}return true;}catch(e){setError(e instanceof Error?e.message:"Request failed.");if(e instanceof ApiFailure&&e.status===401)expireSession(session.session_id);return false;}finally{setBusy(false);}}
  function currentReservation(b:Booking,a:string){
    return bookings.some(current=>current.id===b.id&&current.version===b.version&&
      current.slot.tenant_id===tenant&&reservationActions(current.status).includes(a));
  }
  function closeReservationReview(){
    const trigger=reservationReview?.trigger;
    setReservationReview(null);
    requestAnimationFrame(()=>{
      if(trigger?.isConnected&&!trigger.disabled) trigger.focus({preventScroll:true});
      else reservationsHeading.current?.focus({preventScroll:true});
    });
  }
  function writeReservation(b:Booking,a:string,remaining?:number){
    if(!boardAvailable||busy||!currentReservation(b,a))return;
    void mutate(`/schedule/reception-bookings/${b.id}`,{action:a,expected_version:b.version,
      ...(remaining===undefined?{}:{remaining_min:remaining})},"PATCH");
  }
  function action(b:Booking,a:string,trigger:HTMLButtonElement){
    if(!boardAvailable||busy||!currentReservation(b,a))return;
    if(a==="cancel"||a==="no_show"){setReservationReview({scope:overviewScope,booking:b,action:a,trigger});return;}
    let remaining:number|undefined;
    if(a==="extend"){
      const value=window.prompt("New remaining service duration, in minutes","15");
      if(value===null)return;
      remaining=Number(value);
      if(!Number.isInteger(remaining)||remaining<1||remaining>1440){setError("Enter 1–1440 minutes.");return;}
    }
    writeReservation(b,a,remaining);
  }
  const review=tab==="reservations"&&reservationReview?.scope===overviewScope?reservationReview:null;
  const updatedReviewRow=review&&boardAvailable&&!busy?bookings.find(row=>
    row.id===review.booking.id&&row.token_number===review.booking.token_number&&
    row.slot.tenant_id===tenant&&row.version>review.booking.version):undefined;
  const upcoming=bookings.filter(b=>["confirmed","checked_in","serving"].includes(b.status));
  return <div className={`sq-shell wf-operations wf-editorial-workspace${sidebarCompact?" wf-sidebar-compact "+styles.sidebarCompact:""}`} data-theme={theme}><aside className="wf-ops-sidebar"><div className="wf-ops-logo"><Link className="wf-command-brand" href="/book"><svg aria-hidden="true" width="30" height="28" viewBox="0 0 120 110"><path fill="currentColor" d="M6 22 L32 89 L60 46 L88 89 L114 22 L91 22 L81 55 L60 15 L39 55 L29 22 Z"/></svg><span>WINTERFELL<small>BUSINESS WORKSPACE</small></span></Link><button type="button" className={"sq-icon wf-collapse "+styles.collapseToggle} aria-controls="operations-navigation" aria-label={sidebarCompact?"Expand sidebar":"Collapse sidebar"} aria-expanded={!sidebarCompact} onClick={()=>setSidebarCompact(v=>!v)}>{sidebarCompact?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}</button><details className={styles.mobileAccount}><summary aria-label="Workspace account"><UserRoundCog size={19} aria-hidden="true"/></summary><div className={styles.mobileAccountMenu}><Link href="/book">Customer view</Link><button type="button" onClick={()=>setTheme(t=>t==="dark"?"light":"dark")}>{theme==="dark"?"Light theme":"Dark theme"}</button>{session&&<button type="button" disabled={busy} onClick={()=>signOut(session.session_id)}>Sign out</button>}</div></details></div><nav id="operations-navigation" aria-label="Operations sections" className={styles.navigation}>
    <div className={styles.dailyLinks}>
      {links.filter(item=>dailyTabs.has(item.id)).map(sectionLink)}
      {session?.can_use_queue&&<Link href="/queue"><Clock3 aria-hidden="true" size={19}/><span>Live queue</span></Link>}
    </div>
    {extraLinks.length>0&&<>
      <button type="button" className={"sq-outline "+styles.moreToggle} aria-expanded={toolsExpanded}
        aria-controls="operations-more-tools" onClick={()=>setMoreTools(!toolsExpanded)}>
        More tools <ChevronDown aria-hidden="true" size={16}/>
      </button>
      <div id="operations-more-tools" className={styles.extraLinks} data-expanded={toolsExpanded}>
        <p className={styles.groupLabel}>Waitlist &amp; setup</p>
        {extraLinks.map(sectionLink)}
      </div>
    </>}
  </nav><div className="wf-ops-side-note"><small>OPERATIONS</small><p>Every minute matters.</p></div></aside><div className={"wf-ops-content"+(tab==="configuration"?" "+closureStyles.configuration:"")}><header className={"sq-nav "+styles.desktopHeader}><Link className="sq-brand" href="/book"><span><svg aria-hidden="true" width="22" height="22" viewBox="0 0 120 110"><path fill="currentColor" d="M6 22 L32 89 L60 46 L88 89 L114 22 L91 22 L81 55 L60 15 L39 55 L29 22 Z"/></svg></span>WINTERFELL<span className="sq-ai">BOOKING</span></Link><nav><Link href="/book">Customer view</Link></nav><button className="sq-icon" aria-label="Toggle theme" onClick={()=>setTheme(t=>t==="dark"?"light":"dark")}>{theme==="dark"?<Sun size={18}/>:<Moon size={18}/>}</button>{session&&<button className="sq-outline" disabled={busy} onClick={()=>{signOut(session.session_id);}}>Sign out</button>}</header><main id="wf-main" tabIndex={-1} className="sq-main">{tab==="overview"&&<section className="sq-ops-intro"><p className="sq-kicker">Business workspace</p><h1>What would you like to do?</h1><p>Choose a task to get started. Calendar is for planning; Reception is for arrivals.</p></section>}{error&&<p className="sq-error" role="alert">{error}</p>}{message&&<p role="status" className="sq-positive">{message}</p>}{!session?<section className="sq-section"><div className="sq-auth"><SignIn onSession={setSession}/></div></section>:<><section className="sq-section wf-ops-business"><div className={"sq-section-head "+styles.businessHeading}><h2>Business workspace</h2><button className="sq-outline" onClick={()=>void refresh(undefined,true)}><RefreshCw size={16}/> Refresh</button></div><div className="sq-form"><label>Active business<select value={tenant} disabled={busy} onChange={e=>{clearWalkInSetup();setReservationReview(null);viewVersion.current++;setOverviewRead(null);setCalendarDay("");setCalendarOffset(0);setSlotsLoaded(false);setTenant(e.target.value);setServices([]);setProfessionals([]);setSlots([]);setBookings([]);setSlotId("");setError("");}}><option value="">Choose business</option>{tenants.map(t=><option key={t.id} value={t.id}>{t.name} · {t.role}</option>)}</select></label></div>{!tenant&&<div className="sq-panel"><form className="sq-form" onSubmit={event=>void submitForm(event,async d=>{const ok=await mutate("/tenants",{name:d.get("name"),slug:d.get("slug"),category:d.get("category"),timezone:d.get("timezone")},"POST",undefined,false);if(ok){const r=await request<{items:Tenant[]}>(apiBase,"/tenants",{sessionRef:session.session_id});setTenants(r.items.filter(t=>roles.has(t.role)&&t.status==="active"));setTenant(r.items[0]?.id??"");}return ok;})}><h3>Create a business</h3><label>Name<input name="name" required maxLength={160}/></label><label>Unique slug<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={100}/></label><label>Category<input name="category" required maxLength={80} placeholder="salon, healthcare…"/></label><label>Timezone<input name="timezone" defaultValue="Asia/Kolkata" required/></label><button className="sq-primary" disabled={busy}>Create business</button></form></div>}</section><div id="operations-active-panel" data-operations-tab={tab} tabIndex={-1} className={styles.panel}>{tenant&&<>{tab==="overview"&&<><section className={styles.quickActions} aria-label="Daily reception tasks">
    {dailyActions.map(({tab:target,title,hint,Icon})=><a key={target} className={"sq-panel "+styles.quickCard}
      href={tabHref(target)} onClick={event=>tabClick(event,target)}>
      <Icon size={23} aria-hidden="true"/><div><strong>{title}</strong><p>{hint}</p></div>
    </a>)}
    {session?.can_use_queue&&<Link href="/queue" className={"sq-panel "+styles.quickCard}><Clock3 size={23} aria-hidden="true"/>
      <div><strong>Call the next person</strong><p>Manage people who are waiting right now.</p></div></Link>}
  </section><section aria-label="Overview counts">
    <p role="status">{overviewStatus==="loading"?"Loading overview counts.":overviewStatus==="unavailable"
      ?"Overview counts are unavailable. Use Refresh to try again.":""}</p>
    <div className="wf-ops-stats">{[["Available intervals",slots.filter(s=>s.available).length],
      ["Walk-in reserves",slots.filter(s=>s.available&&s.allocation==="walk_in").length],
      ["Active bookings",upcoming.length],["Serving",bookings.filter(b=>b.status==="serving").length]]
      .map(([label,value])=><div className="sq-panel" key={label}>
        <small>{label}{overviewStatus==="available"?" · loaded view":""}</small>
        <strong>{overviewStatus==="available"?value:overviewStatus==="unavailable"?"Unavailable":"Loading…"}</strong>
      </div>)}</div>
  </section></>}{tab==="calendar"&&<div id="ops-calendar">{activeTenant&&session&&<OperationsCalendar selectedDate={selectedDay} key={activeTenant.id+":"+session.session_id} slots={slots} bookings={bookings} asOf={bookingsAsOf} tenant={activeTenant} session={session} onExpired={onCounterSessionExpired} timezone={activeTenant.timezone} busy={busy||!slotsLoaded||overviewStatus!=="available"} loaded={slotsLoaded&&overviewStatus==="available"} loadStatus={overviewStatus} onRetry={()=>void refresh(undefined,true)} offset={calendarOffset} onDayChange={day=>{viewVersion.current++;setOverviewRead(null);setCalendarDay(day);setCalendarOffset(0);setSlots([]);setSlotsLoaded(false);setSlotId("");}} onPageChange={offset=>{viewVersion.current++;setOverviewRead(null);setCalendarOffset(offset);setSlots([]);setSlotsLoaded(false);setSlotId("");}} onReserve={slot=>{setSlotId(slot.id);setDeadline("");setAcceptRisk(false);setLostReceptionScope(null);openTab("reception");}}/>}</div>}{tab==="reception"&&<section className="sq-section" id="reception-form"><h2>Reception booking</h2>{session&&activeTenant&&<AppointmentCheckIn key={session.session_id+":"+tenant} tenant={tenant} sessionRef={session.session_id} onExpired={onCounterSessionExpired} onCheckedIn={()=>void refresh()} onOpenReservations={number=>{
    if(number!==undefined)setArrivalReference({tenant,session:session.session_id,number});
    openTab("reservations",number!==undefined?reservationReferenceInputId:undefined);
  }}/>}<div className={`sq-panel ${receptionStyles.card}`}><form className={`sq-form ${receptionStyles.form}`} onSubmit={async e=>{
    e.preventDefault();
    if(!receptionReady||!receptionSelection||busy)return;
    const body={slot_id:receptionSelection.id,deadline:deadline?new Date(deadline).toISOString():null,accept_risk:acceptRisk};
    const signature=JSON.stringify([tenant,body]);
    if(retry.current?.signature!==signature)retry.current={signature,key:crypto.randomUUID()};
    if(await mutate("/schedule/reception-bookings",body,"POST",retry.current.key)){
      setSlotId("");setDeadline("");setAcceptRisk(false);retry.current=null;
    }
  }}><label>Reserved interval<select aria-describedby={receptionReady&&receptionSelection?"reception-selected-interval":undefined} value={receptionSelection?.id??""}
    disabled={(!receptionReady&&!receptionChecking)||busy} aria-disabled={receptionChecking}
    onPointerDown={e=>{if(receptionChecking)e.preventDefault();}}
    onKeyDown={e=>{if(receptionChecking&&e.key!=="Tab"&&e.key!=="Escape")e.preventDefault();}}
    onChange={e=>{if(!receptionReady||busy)return;setSlotId(e.target.value);setAcceptRisk(false);setLostReceptionScope(null);}} required>
    <option value="">Select an available slot</option>{receptionSlots.map(s=><option key={s.id} value={s.id}>
      {s.service} · {s.professional} · {timeBand(s.starts_at,s.timezone)} · {s.allocation}{s.branch_name&&` · ${s.branch_name}`}
    </option>)}</select></label>
    {overviewStatus==="unavailable"?<p role="status">Reception times could not be checked. Use Refresh in Business workspace before confirming a reservation.</p>:
      !receptionReady?<p role="status">Checking available reception times.</p>:
      (receptionSelectionGone||lostReceptionScope===overviewScope)?<p role="status">The selected interval is no longer available. Choose an available time to continue.</p>:
      !receptionSlots.length?<p role="status">No intervals are available on this loaded page. Check another date or page in Calendar.</p>:null}
    {receptionReady&&receptionSelection&&<div id="reception-selected-interval" className={receptionStyles.summary}>
      <strong>Selected interval</strong>
      <p>{receptionSelection.service} · {receptionSelection.professional}</p>
      <p>{receptionDate} · {timeBand(receptionSelection.starts_at,receptionSelection.timezone)} · {receptionSelection.timezone}</p>
      {receptionSelection.branch_name&&<p>{receptionSelection.branch_name}</p>}
      <p>{intervalState(receptionSelection)}</p>
    </div>}
    <label>Finish by (optional, device local time)<input type="datetime-local" value={deadline}
      onChange={e=>{setDeadline(e.target.value);setAcceptRisk(false);}}/></label>
    <label className="sq-check"><input type="checkbox" checked={acceptRisk} disabled={!receptionReady||!receptionSelection||busy}
      onChange={e=>setAcceptRisk(e.target.checked)}/> Customer accepts deadline risk if applicable</label>
    <button className="sq-primary" disabled={busy||!receptionReady||!receptionSelection}>Confirm reception reservation</button>
    <small>Staff-created anonymous reservation; give the customer their booking reference. No smartphone required.</small></form></div></section>}{tab==="reservations"&&<section className={"sq-section "+reservationLookupStyles.reservations} id="ops-bookings"><div className="sq-section-head"><h2 ref={reservationsHeading} tabIndex={-1}>Bookings & service progress</h2><span className="sq-kicker">{boardAvailable?`${upcoming.length} active`:"Read-only"}</span></div>{!boardAvailable&&<p role="status">{boardPending?
      "Refreshing reservations. You can look up a reference, but service actions are paused.":
      "Reservations are unavailable. You can look up a reference, but service actions are paused until you refresh."}</p>}
    {review&&<ReservationStatusReview review={review} available={boardAvailable&&!busy} pending={boardPending||busy}
      current={currentReservation(review.booking,review.action)} onClose={closeReservationReview}
      onReveal={updatedReviewRow?()=>{
        const lookup=reservationLookup.current;
        if(!lookup)return;
        setReservationReview(null);
        lookup.revealVerifiedRow(updatedReviewRow);
      }:undefined}
      onRetry={()=>void refresh(undefined,true)} onConfirm={()=>{
        if(!boardAvailable||busy||!currentReservation(review.booking,review.action))return;
        closeReservationReview();writeReservation(review.booking,review.action);
      }}/>}
    {session&&activeTenant&&<DisruptionTracker key={"disruptions:"+session.session_id+":"+activeTenant.id} tenant={activeTenant.id} session={session} timezone={activeTenant.timezone} canManage={manager} professionals={professionals} bookings={bookings} onExpired={onCounterSessionExpired}/>}<ReservationLookup ref={reservationLookup} key={session?.session_id+":"+tenant} sessionRef={session?.session_id} tenant={tenant} bookings={bookings} boardAvailable={boardAvailable}
      initialReference={arrivalReference?.tenant===tenant&&arrivalReference.session===session?.session_id?arrivalReference.number:undefined} renderBooking={(b,readOnly)=><article key={b.id} id={"reservation-"+b.id}><div><strong>{tokenLabel(b.token_number)} · {b.slot.professional}</strong><p>{b.slot.service} · {b.source} · {b.status.replaceAll("_"," ")}</p><p>Booked {formatTime(b.slot.starts_at,b.slot.timezone)}</p><p>Estimated finish {formatTime(b.slot.estimated_finish,b.slot.timezone)}</p>{["confirmed","checked_in","serving"].includes(b.status)&&b.deadline&&<p className={b.risk==="at_risk"||b.risk==="tight"?"sq-error":"sq-positive"}>Deadline: {formatTime(b.deadline,b.slot.timezone)} · {b.risk.replaceAll("_"," ")}</p>}</div>{!readOnly&&<div className="sq-actions">{reservationActions(b.status).map(a=><button className="sq-outline" disabled={busy||!boardAvailable} key={a} onClick={event=>action(b,a,event.currentTarget)}>{a.replaceAll("_"," ")}</button>)}{session?.can_use_operations&&activeTenant&&roles.has(activeTenant.role)&&activeTenant.status==="active"&&b.slot.tenant_id===tenant&&b.status==="confirmed"&&b.source==="self"&&b.slot.allocation==="appointment"&&Date.parse(b.slot.starts_at)>bookingsAsOf&&<><BookingProposalActions key={session.session_id+":"+tenant+":"+b.id+":"+b.version} booking={b} bookings={bookings} asOf={bookingsAsOf} tenant={activeTenant} session={session} disabled={busy||!boardAvailable||Boolean(error)} onExpired={onCounterSessionExpired}/></>}</div>}</article>}/></section>}{tab==="configuration"&&<><section className="sq-section" id="ops-configuration"><div className="sq-section-head"><div><p className="sq-kicker">Availability</p><h2>Configure the schedule</h2></div><span className="sq-kicker">{activeTenant?.timezone}</span></div><div className="sq-ops-grid">{manager&&session&&activeTenant&&<WalkInRejoinPolicy tenant={tenant} sessionRef={session.session_id} onExpired={onCounterSessionExpired}/>}{manager&&session&&activeTenant&&<AppointmentQueuePolicy key={"policy:"+activeTenant.id+":"+session.session_id} tenant={tenant} sessionRef={session.session_id} onExpired={onCounterSessionExpired}/>}{manager&&session&&activeTenant&&<AppointmentClosures key={activeTenant.id+":"+session.session_id} tenant={tenant} session={session} onChanged={()=>void refresh()} onExpired={onCounterSessionExpired}/>}{manager&&<><details className="sq-panel wf-config-card"><summary>New service</summary><form className="sq-form" onSubmit={event=>void submitForm(event,d=>mutate("/services",{name:d.get("name"),duration_min:Number(d.get("duration")),capacity:1}))}><label>Service name<input name="name" required maxLength={160}/></label><label>Duration (minutes)<input type="number" name="duration" min={1} max={1440} defaultValue={30} required/></label><button className="sq-primary" disabled={busy}>Add service</button></form></details><details className="sq-panel wf-config-card"><summary>New professional</summary><form className="sq-form" onSubmit={event=>void submitForm(event,d=>mutate("/schedule/professionals",{name:d.get("name"),specialty:d.get("specialty")}))}><label>Display name<input name="name" required maxLength={120}/></label><label>Specialty<input name="specialty" required maxLength={120}/></label><button className="sq-primary" disabled={busy}>Add professional</button></form></details></>}<details key={tenant+":"+(setupServiceId??"general")} className="sq-panel wf-config-card" open={setupServiceId?true:undefined}><summary id="manual-reserve-heading">Reserve a time interval</summary>{setupService&&<p>Walk-in reserve for <strong>{activeTenant?.name} / {setupService.name}</strong>. Choose a free time and professional. No appointment will be moved.</p>}<form className="sq-form" onSubmit={event=>void submitForm(event,d=>{const allocation=setupService?"walk_in":String(d.get("allocation"));return mutate("/schedule/slots",{...slotAssignment(d),professional_id:d.get("professional"),service_id:setupService?.id??d.get("service"),starts_at:new Date(String(d.get("start"))).toISOString(),buffer_min:Number(d.get("buffer")),allocation,published:allocation==="appointment"&&d.get("published")==="on"});})}><label>Professional<select name="professional" required><option value="">Select professional</option>{professionals.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>{!setupService&&<label>Service<select name="service" required><option value="">Select service</option>{services.filter(s=>s.active).map(s=><option value={s.id} key={s.id}>{s.name} · {s.duration_min} min</option>)}</select></label>}{manager&&<SlotAssignmentFields key={session.session_id+":"+tenant} sessionRef={session.session_id} tenant={tenant}/>}<label>Start (device local time)<input type="datetime-local" name="start" required/></label><label>Buffer minutes<input type="number" name="buffer" min={0} max={120} defaultValue={10} required/></label>{setupService&&activeTenant&&<WalkInGapPreview service={setupService.id} tenant={tenant} sessionRef={session.session_id} timezone={activeTenant.timezone} disabled={busy} canReserve={manager} onExpired={onCounterSessionExpired} onReserved={()=>void refresh()}/>}{!setupService&&<><label>Capacity allocation<select name="allocation"><option value="appointment">Appointment</option><option value="walk_in">Walk-in reserve</option><option value="recovery">Recovery reserve</option></select></label><label className="sq-check"><input type="checkbox" name="published"/> Publish appointment to customer discovery</label></>}<button className="sq-primary" disabled={busy||!services.length||!professionals.length}>{setupService?"Create walk-in reserve":"Create slot"}</button></form></details></div></section>{manager&&<section className="sq-section" id="publish-schedule"><div className="sq-section-head"><div><p className="sq-kicker">Schedule studio</p><h2>Publish working hours</h2></div><span className="sq-kicker">{activeTenant?.timezone}</span></div><div className="sq-panel wf-schedule-studio"><form className="sq-form" onSubmit={event=>void submitForm(event,async d=>{if(!session||busy)return false;const revision=viewVersion.current;setBusy(true);setError("");setMessage("");try{const result=await request<{created:number;existing:number;skipped_past:number}>(apiBase,"/schedule/slots/generate",{method:"POST",sessionRef:session.session_id,tenant,body:{...slotAssignment(d),professional_id:d.get("professional"),service_id:d.get("service"),first_date:d.get("first"),last_date:d.get("last"),opens:d.get("opens"),closes:d.get("closes"),weekdays:d.getAll("weekday").map(Number),break_start:d.get("break_start")||null,break_end:d.get("break_end")||null,buffer_min:Number(d.get("buffer")),walk_in_every:Number(d.get("walk_in"))}});if(revision===viewVersion.current){setMessage(`Published ${result.created} intervals · ${result.existing} already existed · ${result.skipped_past} past intervals skipped.`);await refresh();}return true;}catch(e){setError(e instanceof Error?e.message:"Schedule could not be published.");return false;}finally{setBusy(false);}})}><p>Generate up to 31 days for one professional and service. Existing reservations are protected; conflicting intervals reject the entire request.</p><div className="wf-form-grid"><label>Professional<select name="professional" required><option value="">Choose</option>{professionals.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Service<select name="service" required><option value="">Choose</option>{services.filter(s=>s.active).map(s=><option key={s.id} value={s.id}>{s.name} · {s.duration_min} min</option>)}</select></label><SlotAssignmentFields key={session.session_id+":"+tenant} sessionRef={session.session_id} tenant={tenant}/><label>First date<input type="date" name="first" required/></label><label>Last date<input type="date" name="last" required/></label><label>Opens<input type="time" name="opens" defaultValue="09:00" required/></label><label>Closes<input type="time" name="closes" defaultValue="17:00" required/></label><label>Break starts (optional)<input type="time" name="break_start" defaultValue="13:00"/></label><label>Break ends (optional)<input type="time" name="break_end" defaultValue="14:00"/></label><label>Buffer minutes<input type="number" min={0} max={120} name="buffer" defaultValue={10} required/></label><label>Reserve every Nth interval for walk-ins (0 = none)<input type="number" name="walk_in" min={0} max={30} defaultValue={4} required/></label></div><fieldset><legend>Working days</legend><div className="wf-weekdays">{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((d,i)=><label key={d} className="sq-check"><input type="checkbox" name="weekday" value={i} defaultChecked={i<5}/>{d}</label>)}</div></fieldset><button className="sq-primary" disabled={busy||!services.length||!professionals.length}>Generate and publish availability</button></form></div></section>}{manager&&activeTenant&&session&&<ServicePrices key={"prices:"+session.session_id+":"+activeTenant.id}
      session={session} tenant={activeTenant.id} services={services} onChanged={()=>void refresh()} onExpired={onCounterSessionExpired}/>}{activeTenant?.role==="owner"&&session&&<ServiceModeControls key={session.session_id+":"+activeTenant.id}
      session={session} tenant={activeTenant} services={services} onChanged={()=>void refresh()}/>}</>}
    {tab==="business-profile"&&manager&&activeTenant&&session&&<><BusinessProfileStudio key={"profile:"+session.session_id+":"+activeTenant.id} tenant={activeTenant} session={session}/><RatingDisputes key={"rating-disputes:"+session.session_id+":"+activeTenant.id} tenant={activeTenant.id} sessionRef={session.session_id} onExpired={onCounterSessionExpired}/>{activeTenant.role==="owner"&&<BusinessVerificationRequest key={"verification:"+session.session_id+":"+activeTenant.id} tenant={activeTenant.id} sessionRef={session.session_id} onExpired={onCounterSessionExpired}/>}{activeTenant.role==="owner"&&<ProfessionalVerificationPanel key={"professional-verification:"+session.session_id+":"+activeTenant.id} tenant={activeTenant.id} sessionRef={session.session_id} professionals={professionals} onExpired={onCounterSessionExpired}/>}<PrivateBusinessMedia tenant={activeTenant.id} sessionRef={session.session_id} role={activeTenant.role} onExpired={onCounterSessionExpired}/></>}
    {tab==="service-counters"&&manager&&activeTenant&&session&&<CounterStudio key={session.session_id+":"+activeTenant.id}
      session={session} tenant={activeTenant} services={services} onExpired={onCounterSessionExpired}/>}
    {tab==="locations"&&manager&&activeTenant&&session&&<><LocationsStudio key={session.session_id+":"+activeTenant.id} tenant={activeTenant} session={session} onExpired={onCounterSessionExpired}/><BranchTravelSettings tenant={activeTenant} session={session} onExpired={onCounterSessionExpired}/></>}
    {tab==="waitlist"&&activeTenant&&session&&<div className={styles.waitlist} key={session.session_id+":"+activeTenant.id}>
      <AppointmentWaitlistStaff tenant={activeTenant} session={session} services={services} onExpired={onCounterSessionExpired}/>
      <AppointmentOffersStaff tenant={activeTenant} session={session} onExpired={onCounterSessionExpired}/>
    </div>}
    {tab==="staff-access"&&activeTenant?.role==="owner"&&session&&<><StaffStudio key={session.session_id+":"+activeTenant.id} session={session} tenant={activeTenant}/><PrivilegedMfaPanel key={"mfa:"+session.session_id+":"+activeTenant.id} tenant={activeTenant.id} sessionRef={session.session_id} onRecovered={onRecovered}/></>}
    {tab==="rolling-schedules"&&manager&&activeTenant&&<RecurringStudio key={session.session_id+":"+tenant}
      session={session} tenant={activeTenant} services={services} professionals={professionals} onChanged={()=>void refresh()}/>}
    </>}</div></>}</main></div></div>;
}
