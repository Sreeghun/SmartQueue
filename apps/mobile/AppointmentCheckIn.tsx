import {useTheme} from "@react-navigation/native";
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {AppState,Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {ApiFailure,request} from "../../packages/schedule-client/index";
import {qrRuns,readCheckInCredential,watchAndroidQrFocus} from "./lib/appointment-check-in";
import type {AppointmentQrCredential,AppointmentQrMode} from "../../packages/schedule-client/appointment-qr";
import {safeAppointmentTime} from "../../packages/schedule-client/appointment-history";

const issueTimeoutMs=12_000;
const retryPauseMs=30_000;
const unconfirmed="Could not confirm a check-in code. Try again or check in at reception.";
type PendingIssue={controller:AbortController;timer:ReturnType<typeof setTimeout>};

export function AppointmentCheckIn({bookingId,base,token,onExpired,onRefreshStatus,mode,startsAt,timezone,referenceLabelId}:{
  bookingId:string;base:string;token:string;onExpired:()=>void;onRefreshStatus:()=>void;mode:AppointmentQrMode;startsAt:string;timezone:string;referenceLabelId?:string;
}){
  const {colors}=useTheme();
  const [contentWidth,setContentWidth]=useState(0);
  const [credential,setCredential]=useState<AppointmentQrCredential|null>(null);
  const [notice,setNotice]=useState("");
  const [refreshRecommended,setRefreshRecommended]=useState(false);
  const [busy,setBusy]=useState(false);
  const [retryUntil,setRetryUntil]=useState(0);
  const retryBlocked=retryUntil>Date.now();
  const pageHidden=useRef(false);
  const androidBlurred=useRef(false);
  const pending=useRef<PendingIssue|null>(null);
  const issueControl=useRef<View>(null);
  const codeView=useRef<View>(null);
  const revealFrom=useRef<Element|null>(null);
  const returnRetryFocus=useRef(false);
  const fresh=credential&&Date.parse(credential.expires_at)>Date.now()?credential:null;
  const qr=useMemo(()=>fresh?qrRuns(fresh.code):null,[fresh]);
  // Keep whole modules (including the quiet zone) within the measured card, not the device viewport.
  const cell=qr?Math.floor(Math.min(246,contentWidth)/qr.size):0;
  const displayable=qr!==null&&cell>=1;
  useLayoutEffect(()=>{
    if(Platform.OS!=="web"||!displayable||!revealFrom.current)return;
    const origin=revealFrom.current;
    revealFrom.current=null;
    // The image appears above the issuing button. Reveal it without changing
    // focus, but never move the screen after the user has chosen another control.
    if(document.activeElement===origin)
      (codeView.current as unknown as HTMLElement|null)?.scrollIntoView({block:"nearest",behavior:"instant"});
  },[displayable]);
  useEffect(()=>{
    function stopPending(){
      const issue=pending.current;
      pending.current=null;
      if(issue){clearTimeout(issue.timer);issue.controller.abort();}
    }
    function clearPrivateCode(){
      stopPending();
      revealFrom.current=null;
      setCredential(null);
      setNotice("");
      setRefreshRecommended(false);
      setBusy(false);
    }
    const sub=AppState.addEventListener("change",state=>{if(state!=="active")clearPrivateCode();});
    // Android can open its notification shade without changing AppState.
    // Keep the credential unavailable while the Activity cannot receive input.
    const removeAndroidFocus=Platform.OS==="android"?watchAndroidQrFocus(
      (event,listener)=>AppState.addEventListener(event,listener),androidBlurred,clearPrivateCode,
    ):undefined;
    // Do not preserve a private credential or pending request in the browser's history cache.
    const pageLeave=()=>{pageHidden.current=true;clearPrivateCode();};
    const pageReturn=()=>{pageHidden.current=false;};
    if(Platform.OS==="web"){
      window.addEventListener("pagehide",pageLeave);
      window.addEventListener("pageshow",pageReturn);
    }
    return ()=>{
      sub.remove();
      removeAndroidFocus?.();
      stopPending();
      if(Platform.OS==="web"){
        window.removeEventListener("pagehide",pageLeave);
        window.removeEventListener("pageshow",pageReturn);
      }
    };
  },[]);
  useEffect(()=>{
    if(!credential)return;
    let timer:ReturnType<typeof setTimeout>;
    const expire=()=>{
      const remaining=Date.parse(credential.expires_at)-Date.now();
      if(remaining>0){timer=setTimeout(expire,Math.min(remaining,2_147_483_647));return;}
      setCredential(null);
      setNotice("This code expired. Generate a new one if the visit is still eligible.");
    };
    expire();
    return ()=>clearTimeout(timer);
  },[credential]);
  useEffect(()=>{
    if(!retryUntil)return;
    let timer:ReturnType<typeof setTimeout>;
    const tick=()=>{
      const remaining=retryUntil-Date.now();
      if(remaining>0)timer=setTimeout(tick,remaining);
      else {
        setRetryUntil(0);
        setNotice("You can try requesting a check-in code again, or ask reception for help.");
      }
    };
    tick();
    return ()=>clearTimeout(timer);
  },[retryUntil]);
  useEffect(()=>{
    if(Platform.OS!=="web"||retryUntil||!returnRetryFocus.current)return;
    returnRetryFocus.current=false;
    if(document.activeElement===document.body)issueControl.current?.focus();
  },[retryUntil]);
  async function issue(){
    if(retryUntil>Date.now()||pending.current||pageHidden.current||androidBlurred.current||AppState.currentState!=="active")return;
    revealFrom.current=Platform.OS==="web"&&document.activeElement===(issueControl.current as unknown as Element)
      ?document.activeElement:null;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      if(pending.current?.controller!==controller)return;
      pending.current=null;
      controller.abort();
      setBusy(false);
      setNotice(unconfirmed);
    },issueTimeoutMs);
    pending.current={controller,timer};
    setNotice("");
    setRefreshRecommended(false);
    setBusy(true);
    try{
      const data=await request<unknown>(base,`/schedule/bookings/${encodeURIComponent(bookingId)}/check-in-code${mode==="appointment-day"?"?appointment_day=true":""}`,
        {method:"POST",token,signal:controller.signal});
      if(controller.signal.aborted)return;
      const result=readCheckInCredential(data,Date.now(),mode,startsAt,timezone);
      if(!result){
        setNotice("Could not verify this check-in code for your appointment. Try again or check in at reception.");
        return;
      }
      setCredential(result);
    }catch(error){
      if(controller.signal.aborted)return;
      if(error instanceof ApiFailure&&error.status===401){onExpired();return;}
      // Never show upstream diagnostics on a customer-facing credential screen.
      setRefreshRecommended(error instanceof ApiFailure&&error.status===409&&error.code==="CHECK_IN_UNAVAILABLE");
      if(error instanceof ApiFailure&&error.status===429){
        returnRetryFocus.current=Platform.OS==="web"&&document.activeElement===(issueControl.current as unknown as Element);
        setRetryUntil(Date.now()+retryPauseMs);
        return;
      }
      setNotice(error instanceof ApiFailure&&([403,404].includes(error.status) ||
          (error.status===409&&error.code==="CHECK_IN_UNAVAILABLE"))
          ?"A check-in code isn’t available. Ask reception for help."
          :unconfirmed);
    }finally{
      clearTimeout(timer);
      if(pending.current?.controller===controller){
        pending.current=null;
        if(!controller.signal.aborted)setBusy(false);
      }
    }
  }
  return <View style={styles.container} onLayout={event=>setContentWidth(event.nativeEvent.layout.width)}>
    {!qr&&<Text style={[styles.guidance,{color:colors.text}]}>
      Reception scans your appointment QR. You don’t need to scan anything yourself. If you can’t show the code, ask reception for help.
    </Text>}
    {qr&&displayable&&<View ref={codeView} accessibilityRole="image" accessibilityLabel="Appointment check-in QR code"
      style={[styles.code,{width:qr.size*cell,height:qr.size*cell}]}>
      {qr.runs.map(run=><View key={run.row*qr.size+run.column} accessible={false} pointerEvents="none"
        style={[styles.ink,{left:run.column*cell,top:run.row*cell,width:run.length*cell,height:cell}]}/>)}
    </View>}
    {fresh&&qr&&!displayable&&contentWidth>0&&<Text accessibilityLiveRegion="polite" style={[styles.guidance,{color:colors.text}]}>There isn’t enough space to display the code. Enlarge this view or ask reception for help.</Text>}
    {fresh&&qr&&displayable&&<View accessibilityLiveRegion="polite" style={styles.container}>
      <Text style={[styles.guidance,{color:colors.text}]}>{mode==="appointment-day"
        ?"Show this one-time code at reception on your appointment day."
        :"Show this one-time code to reception."} Staff will confirm your arrival.</Text>
      <Text style={[styles.guidance,{color:colors.text}]}>{mode==="appointment-day"
        ?`Valid from ${safeAppointmentTime(fresh.valid_from,timezone)} until ${safeAppointmentTime(fresh.expires_at,timezone)} (${timezone}). A new code replaces this one.`
        :`Expires at ${safeAppointmentTime(fresh.expires_at,timezone)} (${timezone}).`}</Text>
    </View>}
    <Pressable ref={issueControl} disabled={retryBlocked} accessibilityRole="button" accessibilityState={{disabled:busy||retryBlocked,busy}} aria-busy={busy} aria-disabled={busy||retryBlocked}
      {...(Platform.OS==="web"&&referenceLabelId?{"aria-describedby":referenceLabelId}:{})}
      onPress={()=>{if(!busy&&!retryBlocked){if(qr)setCredential(null);else void issue();}}} style={[styles.button,{borderColor:colors.border,opacity:busy||retryBlocked?.55:1}]}>
      <Text style={{color:colors.text,fontWeight:"600",textAlign:"center"}}>{qr?"Hide check-in QR":busy?"Generating code…":mode==="appointment-day"?"Get QR for appointment day":"Show check-in QR"}</Text>
    </Pressable>
    {(retryBlocked||notice!=="")&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>{retryBlocked
      ?"Too many attempts. Wait a moment before trying again, or ask reception for help."
      :notice}</Text>}
    {refreshRecommended&&<Pressable accessibilityRole="button" onPress={()=>{
      if(!pending.current)onRefreshStatus();
    }} style={[styles.button,{borderColor:colors.border}]}>
      <Text style={{color:colors.text,fontWeight:"600",textAlign:"center"}}>Refresh appointment status</Text>
    </Pressable>}
  </View>;
}
const styles=StyleSheet.create({
  container:{gap:10},
  guidance:{fontSize:14,lineHeight:21},
  code:{position:"relative",backgroundColor:"#fff",alignSelf:"center"},
  ink:{position:"absolute",backgroundColor:"#000"},
  button:{borderWidth:1,borderRadius:14,paddingHorizontal:14,paddingVertical:12,alignItems:"center",minHeight:44},
});
