import {useIsFocused, useTheme} from "@react-navigation/native";
import {useCallback, useEffect, useRef, useState} from "react";
import {AppState, Platform, Pressable, StyleSheet, Text, View} from "react-native";
import {ApiFailure, request} from "../../packages/schedule-client/index";
import type {Booking} from "../../packages/schedule-client/index";
import {readDeclinedOffer,readOfferAcceptanceReceipt,readOfferList,type Offer,type Status} from "./lib/offer-display";

type Props = {base: string; token: string; expanded: boolean; onOpen: (focusHeading:boolean) => void; headingRef?:React.Ref<Text>; onBooked?: (booking: Booking) => void};
type Review = {id: string; version: number; action: "accept" | "decline"};
type ReviewTarget = "back" | "review" | "decline";
const endpoint = "/appointment-waitlist/offers";
const POLL_MS = 20_000;
const MAX_TIMER = 2_147_483_647;
const limitedMessage = "Appointment offers will be checked again shortly.";
async function readOffers(base:string,token:string,signal:AbortSignal) {
  const reply=await fetch(base.replace(/\/$/,"")+"/api/v1"+endpoint,{
    headers:{Accept:"application/json",Authorization:"Bearer "+token},
    signal,credentials:"omit",cache:"no-store",redirect:"error",
  });
  if(!reply.ok){
    const header=reply.headers.get("Retry-After");
    const seconds=header===null?NaN:/^\d+$/.test(header)?Number(header):Math.ceil((Date.parse(header)-Date.now())/1000);
    throw new ApiFailure(reply.status,"OFFER_LIST_UNAVAILABLE",refreshFailure,Number.isSafeInteger(seconds)&&seconds>=0?seconds:undefined);
  }
  return await reply.json() as unknown;
}
const refreshFailure = "Could not refresh your appointment offers. Try refreshing.";
const signedOut = "Your sign-in ended. Sign in again to view your offers.";
const available = (offer: Offer, now: number) => offer.status === "offered" && Date.parse(offer.expires_at) > now;
const labels: Record<Status, string> = {
  offered: "Available to accept", accepted: "Accepted", declined: "Declined",
  expired: "Expired", revoked: "Withdrawn",
};
const offerPath = (id: string, action: "accept" | "decline") => endpoint + "/" + encodeURIComponent(id) + "/" + action;
const keyFor = (id: string, version: number) => "mobile-offer:" + id + ":" + version + ":" +
  Date.now().toString(36) + ":" + Math.random().toString(36).slice(2);

function exactTime(value: string, timeZone: string) {
  return new Date(value).toLocaleString("en-IN", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZone,
  });
}

function OfferButton({label, accessibleLabel, buttonRef, onPress, disabled = false, primary = false,busy = false}: {
  label: string; accessibleLabel?:string; buttonRef?:React.Ref<View>; onPress: () => void; disabled?: boolean; primary?: boolean;busy?:boolean;
}) {
  const {colors} = useTheme();
  const [pressed, setPressed] = useState(false);
  const unavailable = disabled || busy;
  // Keep the busy control focusable on web and give the native Views static styles.
  return <View aria-disabled={Platform.OS==="web"&&busy?true:undefined}
    style={[styles.buttonFrame, {borderColor: colors.border, backgroundColor: primary ? "#6846c4" : colors.background,
      opacity: unavailable ? 0.5 : pressed ? 0.74 : 1}]}>
    <Pressable ref={buttonRef} accessibilityRole="button" accessibilityLabel={accessibleLabel} accessibilityState={{disabled:unavailable}}
      aria-busy={busy||undefined} disabled={disabled} onPressIn={()=>{if(!unavailable)setPressed(true);}}
      onPressOut={()=>setPressed(false)} onPress={()=>{if(!busy)onPress();}}>
      <View style={styles.buttonTarget}>
        <Text style={{color: primary ? "white" : colors.text, fontWeight: "600",textAlign:"center"}}>{label}</Text>
      </View>
    </Pressable>
  </View>;
}

export function AppointmentOffers({base, token, expanded, onOpen, headingRef, onBooked}: Props) {
  const {colors} = useTheme();
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryAt,setRetryAt]=useState(0);
  const retryAtRef=useRef(0);
  const deferReads=useCallback((seconds?:number)=>{
    const until=Date.now()+Math.max(POLL_MS,Math.min(Number.MAX_SAFE_INTEGER-Date.now(),(seconds??20)*1000));
    retryAtRef.current=until;
    setRetryAt(until);
    setReadError(limitedMessage);
  },[]);
  const [readError, setReadError] = useState("");
  const [compactChecked,setCompactChecked]=useState(false);
  const [compactExpired,setCompactExpired]=useState(false);
  const compactSee=useRef<View>(null);
  const compactRefresh=useRef<View>(null);
  const compactExpiryFocus=useRef<Element|null>(null);
  const [note, setNote] = useState("");
  const [declining,setDeclining]=useState("");
  const [declineNeedsCheck,setDeclineNeedsCheck]=useState(false);
  const refreshButton=useRef<View>(null);
  const declineReviewCard=useRef<View>(null);
  const declineFocus=useRef<Element|null>(null);
  const acceptanceFocus=useRef<Element|null>(null);
  const checkAcceptance=useRef<View>(null);
  const [accepting,setAccepting]=useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [uncertain, setUncertain] = useState<Offer | null>(null);
  const [now, setNow] = useState(0);
  const focused = useIsFocused();
  const pending = useRef<AbortController | null>(null);
  const background = useRef<AbortController | null>(null);
  const followFocus=useRef<{id:string;target:ReviewTarget;from:Element}|null>(null);
  function moveReview(offer:Offer,action:Review["action"],open:boolean){
    const from=Platform.OS==="web"?document.activeElement:null;
    followFocus.current=from?.getAttribute("role")==="button"||from?.tagName==="BUTTON"
      ?{id:offer.id,target:open?"back":action==="accept"?"review":"decline",from}:null;
    setReview(open?{id:offer.id,version:offer.version,action}:null);
  }
  function focusReview(id:string,target:ReviewTarget,node:View|null){
    const next=followFocus.current;
    if(Platform.OS!=="web"||!node||next?.id!==id||next.target!==target)return;
    followFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===next.from)node.focus();
  }

  useEffect(()=>{
    const from=declineFocus.current;
    if(Platform.OS!=="web"||!focused||!expanded||!declineNeedsCheck||!from)return;
    declineFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===from)refreshButton.current?.focus();
  },[declineNeedsCheck,expanded,focused]);

  useEffect(()=>{
    const from=acceptanceFocus.current;
    if(Platform.OS!=="web"||!focused||!uncertain||!from)return;
    acceptanceFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===from)checkAcceptance.current?.focus();
  },[focused,uncertain]);

  useEffect(()=>{
    const from=compactExpiryFocus.current;
    if(!compactExpired||!from||Platform.OS!=="web")return;
    compactExpiryFocus.current=null;
    if(focused&&!expanded&&(document.activeElement===from||(!from.isConnected&&document.activeElement===document.body))){
      const target=compactRefresh.current as unknown as HTMLElement|null;
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[compactExpired,expanded,focused]);

  const replay = useRef<{id: string; version: number; key: string} | null>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    let data:Offer[];
    try {data=readOfferList(await readOffers(base,token,signal));}
    catch(cause) {
      if(!signal.aborted&&cause instanceof ApiFailure&&cause.status===429)deferReads(cause.retryAfter);
      throw cause;
    }
    if (signal.aborted) return;
    const received = Date.now();
    setNow(received);
    setOffers(data);
    setCompactExpired(false);
    retryAtRef.current=0;setRetryAt(0);
    setReadError("");
    setDeclineNeedsCheck(false);
    // An offer snapshot is not proof that a previous booking write did or did not commit.
    setReview(previous => previous && data.some(item => item.id === previous.id &&
      item.version === previous.version && available(item, received)) ? previous : null);
  }, [base, token,deferReads]);

  const run = useCallback(async (job: (signal: AbortSignal) => Promise<void>, onTimeout?:()=>void) => {
    if (pending.current) return;
    background.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setNote("");
    const timer=onTimeout?setTimeout(()=>{
      if(pending.current!==controller||controller.signal.aborted)return;
      pending.current=null;
      controller.abort();
      setBusy(false);
      onTimeout();
    },8000):undefined;
    try {
      await job(controller.signal);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiFailure && cause.status === 401) {
        setOffers(null);
        setReview(null);
        setReadError(signedOut);
      } else {
        setOffers(null);
        setReview(null);
        if(!(cause instanceof ApiFailure&&cause.status===429))setReadError(refreshFailure);
      }
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) {
        pending.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }, []);

  function refreshOffers(){
    if(Date.now()<retryAtRef.current)return;
    if(!expanded)setCompactChecked(true);
    void run(load,()=>{
      setOffers(null);
      setReview(null);
      setReadError(refreshFailure);
    });
  }

  useEffect(() => () => pending.current?.abort(), []);

  const active = offers?.filter(offer => available(offer, now)) ?? [];
  const nearestExpiry = Math.min(...active.map(offer => Date.parse(offer.expires_at)));
  useEffect(() => {
    if (!focused || !Number.isFinite(nearestExpiry)) return;
    const timer = setTimeout(() => {
      const checkedAt=Date.now();
      if(Platform.OS==="web"&&!expanded&&!pending.current&&!offers?.some(item=>available(item,checkedAt))&&
        document.activeElement===(compactSee.current as unknown as Element|null)){
        compactExpiryFocus.current=document.activeElement;
        setCompactChecked(true);
        setCompactExpired(true);
      }
      if(review?.action==="decline"&&offers?.some(item=>item.id===review.id&&
        item.version===review.version&&!available(item,checkedAt))){
        if(Platform.OS==="web"&&expanded&&!pending.current&&
          (declineReviewCard.current as unknown as HTMLElement|null)?.contains(document.activeElement)){
          refreshButton.current?.focus();
        }
        setReview(null);
      }
      setNow(checkedAt);
    }, Math.max(1, nearestExpiry-Date.now()));
    return () => clearTimeout(timer);
  }, [expanded, focused, nearestExpiry, offers, review]);

  useEffect(() => {
    if (!focused) return;
    const isWeb = Platform.OS === "web" && typeof document !== "undefined";
    const visible = () => isWeb ? !document.hidden : AppState.currentState === "active";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    function schedule(delay: number) {
      clearTimeout(timer);
      if (!stopped && visible()) timer = setTimeout(() => void poll(), Math.min(MAX_TIMER,delay));
    }
    async function poll() {
      if (stopped || !visible()) return;
      if (Date.now()<retryAtRef.current) {schedule(retryAtRef.current-Date.now());return;}
      if (pending.current || background.current) {schedule(POLL_MS);return;}
      const controller = new AbortController();
      background.current = controller;
      let timedOut = false;
      const timeout = setTimeout(() => {timedOut = true;controller.abort();}, 8000);
      let delay = POLL_MS;
      try {await load(controller.signal);}
      catch (cause) {
        if (!stopped && background.current===controller && !pending.current && (!controller.signal.aborted||timedOut)) {
          setOffers(null);
          setReview(null);
          if (cause instanceof ApiFailure && cause.status===401) {
            stopped=true;
            setReadError(signedOut);
          } else if (cause instanceof ApiFailure && cause.status===429) {
            delay=Math.max(1,retryAtRef.current-Date.now());
          } else {
            setReadError(refreshFailure);
          }
        }
      } finally {
        clearTimeout(timeout);
        if (background.current===controller) {background.current=null;schedule(delay);}
      }
    }
    function syncVisibility() {
      if (!visible()) {
        clearTimeout(timer);
        background.current?.abort();
        background.current=null;
        setReview(null);
      } else {setNow(Date.now());schedule(Math.max(0,retryAtRef.current-Date.now()));}
    }
    if (isWeb) document.addEventListener("visibilitychange",syncVisibility);
    const listener = isWeb ? undefined : AppState.addEventListener("change",syncVisibility);
    // Defer the initial read just like resuming the existing visible screen.
    schedule(Math.max(0,retryAtRef.current-Date.now()));
    return () => {
      stopped=true;
      clearTimeout(timer);
      if (isWeb) document.removeEventListener("visibilitychange",syncVisibility);
      listener?.remove();
      background.current?.abort();
      background.current=null;
      setOffers(null);
      setReview(null);
      setCompactChecked(false);
    };
  }, [focused, load]);

  function accept(offer: Offer) {
    const reviewing = review?.id === offer.id && review.version === offer.version && review.action === "accept";
    const retrying = uncertain?.id === offer.id && uncertain.version === offer.version;
    if (!focused || pending.current || (retrying ? !replay.current : (!reviewing || uncertain || !available(offer, Date.now())))) return;
    const origin=Platform.OS==="web"?document.activeElement:null;
    setAccepting(offer.id);
    void run(async signal => {
      let attempt = replay.current;
      if (!attempt || attempt.id !== offer.id || attempt.version !== offer.version) {
        attempt = {id: offer.id, version: offer.version, key: keyFor(offer.id, offer.version)};
        replay.current = attempt;
      }
      let booking: Booking;
      try {
        const receipt=await request<unknown>(base,offerPath(offer.id,"accept"),{
          method:"POST",body:{expected_version:attempt.version},key:attempt.key,token,signal,
        });
        if(signal.aborted)return;
        booking=readOfferAcceptanceReceipt(receipt,offer);
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ApiFailure && cause.status >= 400 && cause.status < 500 && cause.status !== 408) {
          if (cause.status === 429) {
            setError("Too many requests. Try again shortly.");
            return;
          }
          setUncertain(null);
          replay.current = null;
          setReview(null);
          setOffers(null);
          if (cause.status === 401) throw cause;
          setError(cause.code === "OFFER_EXPIRED" ? "This offer expired." :
            cause.code === "CUSTOMER_OVERLAP" ? "You already have an overlapping appointment." :
              "The offer could not be accepted. Review the latest status before trying again.");
          try { if(Date.now()>=retryAtRef.current)await load(signal); } catch { /* the definitive acceptance error remains visible */ }
        } else {
          if(Platform.OS==="web"&&origin&&document.activeElement===origin)acceptanceFocus.current=origin;
          setReview(null);
          setUncertain(offer);
          setError("Could not confirm the result. Check this same acceptance before taking another offer.");
        }
        return;
      } finally {
        if(!signal.aborted)setAccepting("");
      }
      if (signal.aborted) return;
      replay.current = null;
      setReview(null);
      setUncertain(null);
      setOffers(rows => rows?.map(row => row.id === offer.id ?
        {...row, status: "accepted", version: offer.version + 1} : row) ?? null);
      setNote("Appointment confirmed. Check My Token for your booking.");
      onBooked?.(booking);
    });
  }

  function decline(offer: Offer) {
    if(review?.action!=="decline"||review.id!==offer.id||review.version!==offer.version||!focused||pending.current||declineNeedsCheck||!available(offer,Date.now())||uncertain)return;
    const origin=Platform.OS==="web"?document.activeElement:null;
    setDeclining(offer.id);
    function requireFreshOfferStatus(){
      if(Platform.OS==="web"&&origin&&document.activeElement===origin)declineFocus.current=origin;
      setOffers(null);
      setReview(null);
      setDeclineNeedsCheck(true);
      setDeclining("");
    }
    void run(async signal => {
      try {
        const response=await request<unknown>(base, offerPath(offer.id, "decline"), {
          method: "PATCH", body: {expected_version: offer.version}, token, signal,
        });
        if(signal.aborted)return;
        const result=readDeclinedOffer(response,offer);
        setOffers(rows => rows?.map(row => row.id === offer.id ? result : row) ?? null);
        setReview(null);
        setNote("Offer declined. No appointment was booked.");
      } catch (cause) {
        if(signal.aborted)return;
        if(cause instanceof ApiFailure&&cause.status===401)throw cause;
        requireFreshOfferStatus();
      } finally {
        if(!signal.aborted)setDeclining("");
      }
    },requireFreshOfferStatus);
  }

  const copy = {color: colors.text};
  const compactRecovery=!expanded&&!uncertain&&(!!readError||compactChecked||compactExpired);
  const compactReady=!readError&&!busy&&active.length>0;
  if (!focused || (!expanded && !active.length && !uncertain && !compactRecovery)) return null;
  return <View style={styles.section}>
    {!expanded&&!uncertain&&(active.length>0||compactRecovery)&&<View style={[styles.card,{borderColor:colors.border}]}>
      {busy?<Text accessibilityLiveRegion="polite" style={copy}>Checking appointment offers…</Text>
        :readError?<Text accessibilityRole={readError===limitedMessage?undefined:"alert"} accessibilityLiveRegion="polite" style={copy}>{readError}</Text>
        :compactReady?<>
          <Text accessibilityLiveRegion="polite" style={[copy,styles.label]}>{active.length===1
            ? "You have an appointment offer." : `You have ${active.length} appointment offers.`}</Text>
          <Text style={copy}>Nothing is booked until you confirm.</Text>
          <OfferButton label="See appointment offers" buttonRef={compactSee} onPress={()=>onOpen(true)}/>
        </>:compactExpired?<Text accessibilityLiveRegion="polite" style={copy}>
          The last active offer expired. Refresh to check for new offers.
        </Text>:compactChecked&&offers!==null?<Text accessibilityLiveRegion="polite" style={copy}>No active appointment offers.</Text>:null}
      {compactRecovery&&readError!==signedOut&&<OfferButton label="Refresh appointment offers" buttonRef={compactRefresh}
        busy={busy||retryAt>Date.now()} onPress={refreshOffers}/>}
    </View>}
    {uncertain&&<View style={[styles.card,{borderColor:colors.border}]}>
      <Text style={copy}>The acceptance for {uncertain.service} still needs verification.</Text>
      <OfferButton label="Check acceptance" primary buttonRef={checkAcceptance} busy={busy} onPress={()=>{onOpen(false);accept(uncertain);}}/>
    </View>}
    {expanded&&<>
    <Text ref={headingRef} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={[copy, styles.heading]}>Appointment slot offers</Text>
    <Text style={copy}>If a slot is offered to you, review the exact time and deadline. No appointment is booked until you confirm acceptance.</Text>
    {readError ? <Text accessibilityRole="alert" style={copy}>{readError}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={copy}>{error}</Text> : null}
    {declineNeedsCheck&&<Text accessibilityRole="alert" style={copy}>Could not confirm the decline. Refresh to check the latest status before deciding again.</Text>}
    {note ? <Text accessibilityLiveRegion="polite" style={copy}>{note}</Text> : null}
    {busy && <Text accessibilityLiveRegion="polite" style={copy}>Checking appointment offers…</Text>}
    <OfferButton label="Refresh appointment offers" buttonRef={refreshButton} busy={busy||retryAt>Date.now()} onPress={refreshOffers}/>
    {offers?.length === 0 && <Text style={copy}>You have no appointment offers yet.</Text>}
    {offers?.map(offer => {
      const isActive = available(offer,now);
      const reviewing = review?.id === offer.id && review.version === offer.version ? review.action : null;
      return <View key={offer.id} ref={reviewing==="decline"?declineReviewCard:undefined} style={[styles.card, {borderColor: colors.border}]}>
        <Text style={[copy, styles.label]}>{offer.business} / {offer.service}</Text>
        {offer.branch_name && <Text style={copy}>{offer.branch_name}</Text>}
        <Text style={copy}>Appointment: {exactTime(offer.starts_at, offer.timezone)}</Text>
        <Text style={copy}>Accept by: {exactTime(offer.expires_at, offer.timezone)} ({offer.timezone})</Text>
        <Text style={copy}>{offer.status==="offered"&&!isActive?"Expired":labels[offer.status]}</Text>
        {isActive && (reviewing==="accept" ? <>
            <Text style={copy}>Confirming reserves this exact appointment and ends your waitlist entry.</Text>
            <OfferButton key="back" disabled={busy} label="Back without booking" onPress={()=>moveReview(offer,"accept",false)}
              buttonRef={node=>focusReview(offer.id,"back",node)}/>
            <OfferButton key="confirm" primary disabled={(busy&&accepting!==offer.id)||!!uncertain} busy={accepting===offer.id} label="Confirm appointment"
              accessibleLabel={"Confirm appointment for "+offer.service} onPress={() => accept(offer)}/>
          </> : reviewing==="decline" ? <>
            <Text style={copy}>Declining releases this offer. No appointment will be booked.</Text>
            <OfferButton key="back" disabled={busy} label="Keep offer" onPress={()=>moveReview(offer,"decline",false)}
              buttonRef={node=>focusReview(offer.id,"back",node)}/>
            <OfferButton key="confirm-decline" disabled={(busy&&declining!==offer.id)||!!uncertain} busy={declining===offer.id}
              label="Confirm decline" accessibleLabel={"Confirm decline for "+offer.service} onPress={()=>decline(offer)}/>
          </> : <>
            <OfferButton key="review" primary disabled={busy || !!uncertain} label="Review offer"
              accessibleLabel={"Review offer for "+offer.service} onPress={()=>moveReview(offer,"accept",true)}
              buttonRef={node=>focusReview(offer.id,"review",node)}/>
            <OfferButton key="decline" disabled={busy||!!uncertain} label="Decline offer"
              accessibleLabel={"Decline offer for "+offer.service} onPress={()=>moveReview(offer,"decline",true)}
              buttonRef={node=>focusReview(offer.id,"decline",node)}/>
          </>)}
      </View>;
    })}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  section: {gap: 12}, heading: {fontSize: 20, fontWeight: "700"}, label: {fontWeight: "600"},
  card: {gap: 8,minWidth:0, borderWidth: 1, borderRadius: 12, padding: 12},
  buttonFrame: {borderWidth: 1, borderRadius: 12},
  buttonTarget: {minHeight: 48, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8},
});
