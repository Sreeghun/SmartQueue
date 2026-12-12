"use client";

import Link from "next/link";
import { ArrowLeft, CalendarDays, MapPin, Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { apiBase, ApiFailure, formatTime, request } from "../../../lib/schedule-api";
import { useSession } from "../../session-provider";
import { publicAddressMapsUrl } from "../../../../../packages/schedule-client/public-address-maps";
import { BusinessFavorite } from "../../book/profile";
import { BusinessArt } from "../../book/visuals";
import { parseProfileBookingContext, profileBookingHref, tenantDay } from "../../book/profile-booking-context";
import { branchVisitHref } from "./branch-visit-link";
import { availabilityLifetime, branchPath, branchesPath, professionalComparison, professionalAppointments, professionalPath, profilePaths, publishedAppointments, visibleBranches } from "./profile-data";
import { PublicTestGallery } from "./public-test-gallery";
import { ProfileHeadingArrival } from "./profile-heading-arrival";
import styles from "./public-profile.module.css";

import { OpeningHours } from "../../book/opening-hours";

import { publicBusinessResponse, type Profile } from "./public-business-response";
import { publicAppointmentResponse, publicBranchResponse, type PublicBranch, type PublicTime } from "./public-preview-response";
type Result<T>={phase:"loading"|"missing"|"failed"|"expired"}|{phase:"ready";data:T;receivedAt:number};

function usePublicData<T>(path:string,availability=false,decode?:(payload:unknown)=>T,onAvailabilityExpiry?:()=>void){
  const [attempt,setAttempt]=useState(0);
  const [snapshot,setSnapshot]=useState<{path:string;attempt:number;result:Result<T>}|null>(null);
  const result:Result<T>=snapshot?.path===path&&snapshot.attempt===attempt?snapshot.result:{phase:"loading"};
  useEffect(()=>{
    const setResult=(result:Result<T>)=>setSnapshot({path,attempt,result});
    const controller=new AbortController();
    const {signal}=controller;
    let expiry:ReturnType<typeof setTimeout>|undefined;
    const timeout=setTimeout(()=>{if(!signal.aborted){setResult({phase:"failed"});controller.abort();}},12_000);
    void request<T>(apiBase,path,{signal}).then(payload=>{
      if(signal.aborted)return;
      const data=decode?decode(payload):payload;
      const receivedAt=Date.now();
      setResult({phase:"ready",data,receivedAt});
      if(availability)expiry=setTimeout(()=>{
        if(!signal.aborted){onAvailabilityExpiry?.();setResult({phase:"expired"});}
      },availabilityLifetime(data,receivedAt));
    }).catch(error=>{
      if(!signal.aborted)setResult({phase:error instanceof ApiFailure&&error.status===404?"missing":"failed"});
    }).finally(()=>clearTimeout(timeout));
    return()=>{controller.abort();clearTimeout(timeout);clearTimeout(expiry);};
  },[path,attempt,availability,decode,onAvailabilityExpiry]);
  return {result,retry:()=>setAttempt(value=>value+1)};
}

function useBusinessProfile(businessId:string) {
  const decode=useCallback((payload:unknown)=>publicBusinessResponse(payload,businessId),[businessId]);
  return usePublicData(profilePaths(businessId).profile,false,decode);
}

function useAppointmentPreview(path:string,businessId:string,onExpiry?:()=>void) {
  const decode=useCallback((payload:unknown)=>publicAppointmentResponse(payload,businessId),[businessId]);
  return usePublicData(path,true,decode,onExpiry);
}

function useBranchPreview(businessId:string,branchName?:string,onExpiry?:()=>void) {
  const decode=useCallback((payload:unknown)=>publicBranchResponse(payload,businessId,branchName),[businessId,branchName]);
  return usePublicData(branchesPath(businessId,branchName),true,decode,onExpiry);
}

function RetryProfile({retry,children="Retry profile"}:{retry:()=>void;children?:ReactNode}) {
  return <button className={"sq-outline "+styles.profileRetry} type="button" onClick={event=>{
    const button=event.currentTarget;
    if(document.activeElement===button)
      (button.closest<HTMLElement>("[data-preview-focus]")??button.closest("main"))?.focus({preventScroll:true});
    retry();
  }}>{children}</button>;
}

const explicitlyPublished=(rows:PublicTime[])=>rows.filter((row):row is PublicTime&{published:true}=>row.published===true);

function AppointmentTimes({slots,showBranch=false}:{slots:PublicTime[];showBranch?:boolean}){
  if(!slots.length)return null;
  return <ul className={styles.times}>
    {slots.slice(0,6).map(slot=><li key={slot.id}>
      <CalendarDays size={20} aria-hidden="true"/>
      <div><strong>{slot.service}</strong>
        <p>{slot.professional}{showBranch&&slot.branch_name&&` · ${slot.branch_name}`}</p>
        <time dateTime={slot.starts_at}>{formatTime(slot.starts_at,slot.timezone)}</time>
        <small className={styles.timezone}>{slot.timezone}</small>
      </div>
    </li>)}
  </ul>;
}

function usePreviewExpiryFocus<E extends HTMLElement=HTMLElement>(restoreToMain=false){
  const panel=useRef<E>(null);
  const clearFocus=useCallback(()=>{
    const active=document.activeElement;
    if(active instanceof HTMLElement&&active.matches("a, button, [data-preview-focus]")&&panel.current?.contains(active)){
      const destination=restoreToMain?panel.current.closest("main"):panel.current;
      destination?.focus({preventScroll:true});
    }
  },[restoreToMain]);
  return {panel,clearFocus};
}

function Appointments({businessId,path,timezone}:{businessId:string;path:string;timezone:string}){
  const {panel,clearFocus}=usePreviewExpiryFocus();
  const {result,retry}=useAppointmentPreview(path,businessId,clearFocus);
  const slots=result.phase==="ready"?publishedAppointments(result.data,businessId,result.receivedAt):[];
  const professionals=result.phase==="ready"?professionalComparison(explicitlyPublished(result.data),businessId,result.receivedAt):[];
  const browse="/book#discover";
  const bookingHref=result.phase==="ready"
    ?profileBookingHref(result.data,businessId,timezone,result.receivedAt,{},result.receivedAt)
    :browse;
  return <section className={"sq-panel "+styles.panel} aria-labelledby="profile-appointments" ref={panel} data-preview-focus tabIndex={-1}>
    <p className="sq-kicker">Appointments</p>
    <ProfileHeadingArrival id="profile-appointments">Upcoming published times</ProfileHeadingArrival>
    <p className={styles.muted}>A preview of available appointments. Confirm the date and time in booking.</p>
    {result.phase==="loading"&&<p role="status">Checking appointment availability…</p>}
    {(result.phase==="failed"||result.phase==="missing")&&<>
      <p className="sq-error" role="alert">Appointment availability is temporarily unavailable.</p>
      <RetryProfile retry={retry}>Retry availability</RetryProfile>
    </>}
    {result.phase==="expired"&&<><p role="status">Availability preview expired. Refresh before choosing a time.</p><RetryProfile retry={retry}>Refresh availability</RetryProfile></>}
    {result.phase==="ready"&&slots.length===0&&<>
      <p role="status">No available appointments are currently published.</p>
      <RetryProfile retry={retry}>Check published times again</RetryProfile>
    </>}
    {professionals.length>0&&<nav className={`${styles.directory} ${styles.comparison}`} aria-label="Professionals in these appointments" data-profile-directory>
      <strong>Professionals in these appointments</strong>
      <ul>{professionals.map(professional=><li key={professional.id}>
        <Link href={professionalPath(businessId,professional.id)}>{professional.name}</Link>
        <p>Next shown: {formatTime(professional.next.starts_at,professional.next.timezone)} · {professional.next.timezone}</p>
        <p>Services: {professional.services.join(", ")}</p>
        {professional.branches.length>0&&<p>Listed branches: {professional.branches.join(", ")}</p>}
      </li>)}</ul>
    </nav>}
    {slots.length>0&&<p className={styles.muted}>Showing {Math.min(slots.length,6)} of {slots.length} available {slots.length===1?"time":"times"} in this preview.</p>}
    <AppointmentTimes slots={slots} showBranch/>
    {result.phase!=="loading"&&(bookingHref===browse
      ?<Link className="sq-outline" href={browse}>Browse other appointments</Link>
      :<Link className="sq-primary" href={bookingHref}>Go to appointment booking</Link>)}
  </section>;
}

function ProfileShell({children}:{children:ReactNode}){
  const [theme,setTheme]=useState("dark");
  return <div className={"sq-shell wf-customer "+styles.shell} data-theme={theme}>
    <header className="sq-nav">
      <Link className="sq-brand" href="/book">WINTERFELL<span className="sq-ai">BOOKING</span></Link>
      <button className="sq-icon" type="button" aria-label={theme==="dark"?"Use light mode":"Use dark mode"}
        onClick={()=>setTheme(current=>current==="dark"?"light":"dark")}>
        {theme==="dark"?<Sun size={19}/>:<Moon size={19}/>}
      </button>
    </header>
    <main className={"sq-main "+styles.main} id="wf-main" tabIndex={-1}>{children}</main>
    <footer className="sq-footer">WINTERFELL · Availability may change.</footer>
  </div>;
}

const ratingFreshnessMs=60_000;

function BusinessRatings({profile,receivedAt}:{profile:Profile;receivedAt:number}){
  const [snapshot,setSnapshot]=useState({rating:profile.rating,count:profile.rating_count,receivedAt});
  const [outdated,setOutdated]=useState(false);
  const [state,setState]=useState<"idle"|"loading"|"failed">("idle");
  const requestRef=useRef<AbortController|null>(null);
  const container=useRef<HTMLDivElement>(null);

  useEffect(()=>()=>requestRef.current?.abort(),[]);
  useEffect(()=>{
    const markOutdated=()=>{
      if(Date.now()-snapshot.receivedAt>=ratingFreshnessMs)setOutdated(true);
    };
    const timer=setTimeout(markOutdated,Math.max(0,snapshot.receivedAt+ratingFreshnessMs-Date.now()));
    document.addEventListener("visibilitychange",markOutdated);
    return()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",markOutdated);};
  },[snapshot.receivedAt]);

  async function refresh(){
    if(requestRef.current)return;
    if(container.current?.contains(document.activeElement))
      container.current.focus({preventScroll:true});
    const controller=new AbortController();
    requestRef.current=controller;
    const timeout=setTimeout(()=>{
      setState("failed");
      controller.abort();
    },12_000);
    setState("loading");
    try{
      const raw=await request<unknown>(apiBase,profilePaths(profile.id).profile,{signal:controller.signal});
      if(controller.signal.aborted)return;
      const fresh=publicBusinessResponse(raw,profile.id);
      setSnapshot({rating:fresh.rating,count:fresh.rating_count,receivedAt:Date.now()});
      setOutdated(false);setState("idle");
    }catch{
      if(!controller.signal.aborted)setState("failed");
    }finally{
      clearTimeout(timeout);
      if(requestRef.current===controller)requestRef.current=null;
    }
  }

  return <div className={styles.ratingSummary} tabIndex={-1} ref={container} role="group" aria-label="Business ratings">
    <p className={styles.rating} role="status">{state==="loading"?"Checking ratings…":state==="failed"
      ?"Could not refresh ratings right now.":outdated?"Ratings may have changed. Refresh to see the current summary.":
      snapshot.rating===null?"No verified ratings yet.":
      `${snapshot.rating.toFixed(1)} out of 5 from ${snapshot.count} verified ${snapshot.count===1?"rating":"ratings"}`}</p>
    {state!=="loading"&&(outdated||state==="failed")&&<button className={"sq-outline "+styles.profileRetry}
      type="button" onClick={()=>void refresh()}>Refresh ratings</button>}
  </div>;
}

export function BusinessProfile({businessId}:{businessId:string}){
  const {session,checking,unavailable,logoutPending}=useSession();
  const paths=profilePaths(businessId);
  const {result,retry}=useBusinessProfile(businessId);
  const data=result.phase==="ready"?result.data:null;
  return <ProfileShell>
      <Link className={styles.back} href="/book#discover"><ArrowLeft aria-hidden="true" size={17}/> Back to discovery</Link>
      {result.phase==="loading"&&<section className={"sq-panel "+styles.panel}>
        <h1>Business profile</h1><p role="status">Loading business details…</p>
      </section>}
      {result.phase==="missing"&&<section className={"sq-panel "+styles.panel}>
        <h1>Business not available</h1><p>This business could not be found or is no longer listed.</p>
      </section>}
      {result.phase==="failed"&&<section className={"sq-panel "+styles.panel}>
        <h1>Business profile</h1><p role="alert" className="sq-error">Could not load this business right now.</p>
        <RetryProfile retry={retry}/>
      </section>}
      {data&&<>
        <section className={"sq-panel "+styles.hero}>
          <div className={styles.copy}>
            <p className="sq-kicker">{data.category}</p>
            <h1>{data.name}</h1>
            {data.locality&&<p className={styles.locality}><MapPin size={18} aria-hidden="true"/><span>{data.locality} <small>(business-provided)</small></span></p>}
            {result.phase==="ready"&&<BusinessRatings key={data.id+":"+result.receivedAt}
              profile={data} receivedAt={result.receivedAt}/>}
            {session&&!checking&&!unavailable&&!logoutPending&&<div className="sq-actions">
              <BusinessFavorite key={session.session_id+":"+businessId} business={businessId} session={session}/>
            </div>}
          </div>
          <div className={styles.art}><BusinessArt category={data.category}/></div>
        </section>
        <section className={"sq-panel "+styles.panel} aria-labelledby="profile-about">
          <h2 id="profile-about">About this business</h2>
          <p className={styles.description}>{data.description||"No business description has been provided."}</p>
        </section>
        <OpeningHours hours={data.opening_hours} timezone={data.timezone}/>
        <PublicTestGallery businessId={businessId}/>
        <BranchDirectory businessId={businessId}/>
        <Appointments businessId={businessId} path={paths.appointments} timezone={data.timezone}/>
      </>}
  </ProfileShell>;
}


export function ProfessionalProfile({businessId,professionalId}:{businessId:string;professionalId:string}){
  const paths=profilePaths(businessId);
  const {result,retry}=useBusinessProfile(businessId);
  const business=result.phase==="ready"?result.data:null;
  return <ProfileShell>
    <Link className={styles.back} href={`/business/${businessId}`}><ArrowLeft aria-hidden="true" size={17}/> Back to business profile</Link>
    {result.phase==="loading"&&<section className={"sq-panel "+styles.panel}>
      <h1>Professional profile</h1><p role="status">Loading business details.</p>
    </section>}
    {result.phase==="missing"&&<section className={"sq-panel "+styles.panel}>
      <h1>Business not available</h1>
    </section>}
    {result.phase==="failed"&&<section className={"sq-panel "+styles.panel}>
      <h1>Professional profile</h1><p role="alert" className="sq-error">Could not load this business right now.</p>
      <RetryProfile retry={retry}/>
    </section>}
    {business&&<ProfessionalAvailability business={business} professionalId={professionalId} path={paths.appointments}/>}
  </ProfileShell>;
}

function ProfessionalAvailability({business,professionalId,path}:{business:Profile;professionalId:string;path:string}){
  const {panel,clearFocus}=usePreviewExpiryFocus();
  const {result,retry}=useAppointmentPreview(path,business.id,clearFocus);
  const slots=result.phase==="ready"?professionalAppointments(explicitlyPublished(result.data),business.id,professionalId,result.receivedAt):[];
  const first=slots[0];
  const services=Array.from(new Set(slots.map(slot=>slot.service)));
  const href=result.phase==="ready"&&first
    ?profileBookingHref(result.data,business.id,business.timezone,result.receivedAt,{professional:professionalId},result.receivedAt)
    :"/book#discover";
  return <>
    {first&&<section key="professional-details" className={"sq-panel "+styles.panel}>
      <p className="sq-kicker">Professional · {business.name}</p>
      <h1>{first.professional}</h1>
      {first.specialty&&<p><strong>Business-listed specialty:</strong> {first.specialty}</p>}
      <div className={styles.professionalServices}>
        <h2 id="professional-preview-services">Services in this preview</h2>
        <ul aria-labelledby="professional-preview-services" role="list">
          {services.map(service=><li key={service}>{service}</li>)}
        </ul>
        <p className={styles.muted}>These services come from the published appointment preview, not the professional’s full menu.</p>
      </div>
      <p className={styles.muted}>This listing does not verify professional credentials.</p>
    </section>}
    <section key="professional-preview" className={"sq-panel "+styles.panel} ref={panel} data-preview-focus tabIndex={-1} aria-labelledby="professional-appointment-preview">
      {first?<h2 id="professional-appointment-preview">Upcoming published times</h2>:<h1 id="professional-appointment-preview">
        {result.phase==="ready"?"No times shown for this professional":"Professional profile"}
      </h1>}
      {result.phase==="loading"&&<p role="status">Checking published appointments.</p>}
      {(result.phase==="failed"||result.phase==="missing")&&<>
        <p role="alert" className="sq-error">Could not load appointments right now.</p>
        <RetryProfile retry={retry}>Retry availability</RetryProfile>
      </>}
      {result.phase==="expired"&&<>
        <p role="status">Availability preview expired. Refresh before choosing a time.</p>
        <RetryProfile retry={retry}>Refresh availability</RetryProfile>
      </>}
      {result.phase==="ready"&&!first&&<>
        <p role="status">This business’s current preview has no published times for this professional. It is not a complete schedule.</p>
        <RetryProfile retry={retry}>Check published times again</RetryProfile>
        <Link className="sq-outline" href="/book#discover">Browse other appointments</Link>
      </>}
      {first&&<>
        <p className={styles.muted}>Showing {Math.min(slots.length,6)} of {slots.length} published {slots.length===1?"time":"times"} in this preview. This is not a complete schedule.</p>
        <AppointmentTimes slots={slots} showBranch/>
        {href!=="/book#discover"
          ?<Link className="sq-primary" href={href}>Go to appointment booking</Link>
          :<Link className="sq-outline" href={href}>Browse other appointments</Link>}
      </>}
    </section>
  </>;
}

function publishedAddress(value:unknown):string|null{
  if(typeof value!=="string"||value.length>480||Array.from(value).length>240||/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value))return null;
  return value.trim()||null;
}

function BranchDirectory({businessId}:{businessId:string}){
  const {panel,clearFocus}=usePreviewExpiryFocus();
  const {result,retry}=useBranchPreview(businessId,undefined,clearFocus);
  const branches=result.phase==="ready"?visibleBranches(result.data,result.receivedAt):[];
  return <section className={"sq-panel "+styles.panel} aria-labelledby="profile-branches" ref={panel} data-preview-focus tabIndex={-1}>
    <ProfileHeadingArrival id="profile-branches">Branches with published availability</ProfileHeadingArrival>
    {result.phase==="loading"&&<p role="status">Loading branches.</p>}
    {(result.phase==="missing"||result.phase==="failed")&&<>
      <p className="sq-error" role="alert">Could not load public branches right now.</p>
      <RetryProfile retry={retry}>Retry branches</RetryProfile>
    </>}
    {result.phase==="expired"&&<><p role="status">Branch availability preview expired.</p><RetryProfile retry={retry}>Refresh branches</RetryProfile></>}
    {result.phase==="ready"&&!branches.length&&<p role="status">No branch appointments are currently listed.</p>}
    {branches.length>0&&<nav className={`${styles.directory} ${styles.comparison}`} aria-label="Public business branches" data-profile-directory>
      <ul>{branches.map(branch=><li key={branch.name}>
        <Link href={branchPath(businessId,branch.name)}>{branch.name}</Link>
        <p>Next published appointment</p><time dateTime={branch.next_appointment}>{formatTime(branch.next_appointment,branch.timezone)}</time>
        <small className={styles.timezone}>{branch.timezone}</small>
      </li>)}</ul>
    </nav>}
  </section>;
}

export function BranchProfile({businessId,branchName}:{businessId:string;branchName:string}){
  const {result,retry}=useBusinessProfile(businessId);
  const business=result.phase==="ready"?result.data:null;
  // The fragment target is absent until the scoped branch response is verified.
  const arrived=useRef(false);
  const arriveAtPreview=useCallback((title:HTMLHeadingElement)=>{
    if(arrived.current||window.location.hash!=="#branch-appointment-preview")return;
    arrived.current=true;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement)return;
    title.focus({preventScroll:true});
    const header=title.closest("main")?.previousElementSibling;
    const inset=header?.getBoundingClientRect().height??0;
    window.scrollTo({top:window.scrollY+title.getBoundingClientRect().top-inset-16,behavior:"instant"});
  },[]);
  return <ProfileShell>
    <Link className={styles.back} href={`/business/${businessId}`}><ArrowLeft aria-hidden="true" size={17}/> Back to business profile</Link>
    {result.phase==="loading"&&<section className={"sq-panel "+styles.panel}><h1>Branch profile</h1><p role="status">Loading business details.</p></section>}
    {result.phase==="missing"&&<section className={"sq-panel "+styles.panel}><h1>Business not available</h1></section>}
    {result.phase==="failed"&&<section className={"sq-panel "+styles.panel}>
      <h1>Branch profile</h1><p role="alert" className="sq-error">Could not load this business right now.</p>
      <RetryProfile retry={retry}/>
    </section>}
    {business&&<PublicBranchDetails business={business} branchName={branchName} arriveAtPreview={arriveAtPreview}/>}
  </ProfileShell>;
}

function PublicBranchDetails({business,branchName,arriveAtPreview}:{business:Profile;branchName:string;arriveAtPreview:(title:HTMLHeadingElement)=>void}){
  const {panel,clearFocus}=usePreviewExpiryFocus(true);
  const {result,retry}=useBranchPreview(business.id,branchName,clearFocus);
  const branch=result.phase==="ready"?visibleBranches(result.data,result.receivedAt).find(item=>item.name===branchName):null;
  const panelProps={ref:panel,tabIndex:-1,"aria-labelledby":"public-branch-preview-title","data-preview-focus":true};
  if(!branch||result.phase!=="ready")return <section className={"sq-panel "+styles.panel} {...panelProps}>
    <h1 id="public-branch-preview-title">{result.phase==="ready"?"Branch not currently listed":"Branch profile"}</h1>
    {result.phase==="loading"&&<p role="status">Checking branch availability.</p>}
    {(result.phase==="failed"||result.phase==="missing")&&<>
      <p role="alert" className="sq-error">Could not load branch availability right now.</p>
      <RetryProfile retry={retry}>Retry branch</RetryProfile>
    </>}
    {result.phase==="expired"&&<>
      <p role="status">Branch availability preview expired.</p>
      <RetryProfile retry={retry}>Refresh branch</RetryProfile>
    </>}
    {result.phase==="ready"&&<>
      <p role="status">No eligible published appointments are listed for this branch right now.</p>
      <RetryProfile retry={retry}>Check this branch again</RetryProfile>
      <Link className="sq-outline" href="/book#discover">Browse other appointments</Link>
    </>}
  </section>;
  const publicAddress=publishedAddress(branch.public_address);
  const mapsUrl=publicAddressMapsUrl(publicAddress);
  return <section className={"sq-panel "+styles.panel} {...panelProps}>
    <p className="sq-kicker">Branch · {business.name}</p>
    <h1 id="public-branch-preview-title">{branch.name}</h1>
    <p><strong>Branch timezone:</strong> {branch.timezone}</p>
    <p><strong>Next published appointment: </strong><time dateTime={branch.next_appointment}>{formatTime(branch.next_appointment,branch.timezone)}</time></p>
    {publicAddress?<div className={styles.branchAddress}>
      <dl><dt>Business-provided address</dt><dd>{publicAddress}</dd></dl>
      <p className={styles.muted}>The business published this address. Verify the destination before travelling.</p>
      {mapsUrl&&<div className="sq-actions">
        <button type="button" className="sq-outline" onClick={()=>window.open(mapsUrl,"_blank","noopener,noreferrer")}>
          Search in Google Maps
        </button>
        <small className={styles.muted}>Opens a separate service. WINTERFELL does not share your location.</small>
      </div>}
    </div>:<p className={styles.muted}>Availability can change. No street address or directions have been verified for this branch.</p>}
    <OpeningHours hours={branch.opening_hours} timezone={branch.timezone} branch className={styles.branchHours} nextAction={
      <div className={styles.branchHoursAction}>
        {Boolean(branch.opening_hours?.length)&&<p>Unlisted days have no published hours. These aren’t appointment times.</p>}
        <a className={"sq-outline "+styles.profileRetry} href="#branch-appointment-preview">See appointment times</a>
      </div>
    }/>
    <BranchAppointments business={business} branch={branch} branchReceivedAt={result.receivedAt} arriveAtPreview={arriveAtPreview}/>
  </section>;
}


function BranchAppointments({business,branch,branchReceivedAt,arriveAtPreview}:{business:Profile;branch:PublicBranch;branchReceivedAt:number;arriveAtPreview:(title:HTMLHeadingElement)=>void}){
  const title=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(title.current)arriveAtPreview(title.current);},[arriveAtPreview]);
  const {panel,clearFocus}=usePreviewExpiryFocus<HTMLDivElement>();
  const {result,retry}=useAppointmentPreview(profilePaths(business.id).appointments,business.id,clearFocus);
  const slots=result.phase==="ready"?publishedAppointments(result.data,business.id,result.receivedAt)
    .filter(slot=>slot.branch_name===branch.name):[];
  const projectedLink=result.phase==="ready"&&!slots.length
    ?branchVisitHref(business.id,business.timezone,branch,branchReceivedAt):null;
  const href=projectedLink??(result.phase==="ready"
    ?profileBookingHref(result.data,business.id,business.timezone,result.receivedAt,{branch:branch.name},result.receivedAt)
    :"/book#discover");
  const publishedDay=projectedLink?tenantDay(Date.parse(branch.next_appointment),business.timezone):null;
  const hasBranchContext=href!=="/book#discover";
  const bookingContext=hasBranchContext?parseProfileBookingContext(href.slice("/book?".length,-"#discover".length)):null;
  const bookingDay=bookingContext?.kind==="context"?bookingContext.context.day:null;
  return <div id="branch-appointment-preview" className={styles.branchPreview} data-preview-focus tabIndex={-1} ref={panel}>
    <h2 tabIndex={-1} ref={title}>Professionals and services at this branch</h2>
    <p className={styles.muted}>This limited preview shows times in the branch timezone. Use booking to check more availability.</p>
    {result.phase==="loading"&&<p role="status">Checking published times…</p>}
    {result.phase==="failed"||result.phase==="missing"||result.phase==="expired"?<>
      <p role="status">Branch appointment preview unavailable or expired.</p><RetryProfile retry={retry}>Refresh branch appointments</RetryProfile>
    </>:null}
    {result.phase==="ready"&&!slots.length&&!projectedLink&&<p role="status">No matching branch times in this limited preview. Check booking for more availability.</p>}
    {publishedDay&&<BranchPublishedDay business={business} branch={branch} day={publishedDay}/>}
    <AppointmentTimes slots={slots.map(slot=>({...slot,timezone:branch.timezone}))}/>
    {result.phase!=="loading"&&(hasBranchContext
      ?<>
        {bookingDay&&branch.timezone!==business.timezone&&<p className={styles.muted}>
          Booking opens on {bookingDay} in the business time zone ({business.timezone}). The calendar date may differ from the branch preview. No time is selected.
        </p>}
        <Link className="sq-primary" href={href}>Go to appointment booking</Link>
      </>
      :<Link className="sq-outline" href={href}>Browse other appointments</Link>)}
  </div>;
}


function BranchPublishedDay({business,branch,day}:{business:Profile;branch:PublicBranch;day:string}){
  const {result,retry}=useAppointmentPreview(
    profilePaths(business.id).appointments+"&day="+encodeURIComponent(day),business.id);
  const slots=result.phase==="ready"?publishedAppointments(result.data,business.id,result.receivedAt)
    .filter(slot=>slot.branch_name===branch.name&&slot.published===true&&
      tenantDay(Date.parse(slot.starts_at),business.timezone)===day):[];
  return <section className={styles.branchPreview} data-preview-focus tabIndex={-1} aria-labelledby="branch-published-date-heading">
    <h3 id="branch-published-date-heading">Published date preview</h3>
    <p className={styles.muted}>More times at this branch. Times are shown in the branch’s time zone. This is not a complete schedule.</p>
    {result.phase==="loading"&&<p role="status">Checking the branch’s published date…</p>}
    {result.phase==="ready"&&!slots.length&&<p role="status">No matching branch times in this limited preview. Use booking to check more availability.</p>}
    {result.phase!=="loading"&&result.phase!=="ready"&&<>
      <p role="status">Could not show the branch’s published-date preview right now.</p>
      <RetryProfile retry={retry}>Retry published date</RetryProfile>
    </>}
    <AppointmentTimes slots={slots.map(slot=>({...slot,timezone:branch.timezone}))}/>
  </section>;
}
