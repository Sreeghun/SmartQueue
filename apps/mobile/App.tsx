import { ActionButton } from "./ActionButton";
import "./global.css";

import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { DarkTheme, DefaultTheme, NavigationContainer, useIsFocused, useTheme } from "@react-navigation/native";
import { dark, light } from "@smartqueue/design-tokens";
import { StatusBar } from "expo-status-bar";
import { DiscoveryMasthead } from "./DiscoveryMasthead";
import { PremiumHeading } from "./PremiumHeading";
import { sessionVault } from "./lib/native-session";
import { nativeSessionStorage } from "./lib/native-session-storage";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AccessibilityInfo, AppState, findNodeHandle, Image, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {InvalidBudgetAvailability,readMobileCatalog,readSavedBusiness,unreadableAvailability} from "./lib/availability-response";
import {orderDiscovery,type DiscoveryOrder} from "./lib/discovery-order";
import { ApiFailure, formatTime, request, riskFor, groupBusinesses, availableLocations, slotsAtLocation, choices, professionalKey, serviceKey, localDate, tokenLabel, calendarDays, catalogDayPath } from "../../packages/schedule-client/index";
import type { GroupBookingReceipt, Booking, Session, Slot } from "../../packages/schedule-client/index";
import { BrandIntro } from "./BrandIntro";
import { TestBusinessGallery } from "./TestBusinessGallery";
import { BusinessOpeningHours } from "./BusinessOpeningHours";
import { ProfessionalDiscovery } from "./ProfessionalDiscovery";
import { publicProfessionalSummaries } from "./lib/public-professionals";
import { AccountSessions } from "./AccountSessions";
import { AppointmentHistory } from "./AppointmentHistory";
import { VisitRating } from "./VisitRating";
import { readBookingHistory } from "./lib/history-response";
import { readSingleBookingReceipt } from "./lib/booking-receipt";
import { appointmentStatus, deadlineLabel, finishLabel, safeAppointmentTime } from "../../packages/schedule-client/appointment-history";
import {homeAppointment} from "./lib/home-appointment";
import { GroupBooking, GroupReceipts } from "./GroupBooking";
import {mergeCancellationReceiptReads} from "./lib/group-cancellation-lock";
import type {GroupCancellationLocks,GroupCancellationPhase} from "./lib/group-cancellation-lock";
import { AppointmentWaitlist } from "./AppointmentWaitlist";
import { AppointmentOffers } from "./AppointmentOffers";
import { RescheduleBooking } from "./RescheduleBooking";
import { AppointmentCheckIn } from "./AppointmentCheckIn";
import {localDeadline,type DeadlineChoice} from "./lib/local-deadline";
import { appointmentQrMode } from "../../packages/schedule-client/appointment-qr";
import { PushPreference } from "./PushPreference";
import { ProposalUpdate } from "./ProposalUpdate";
import { RescheduleProposals } from "./RescheduleProposals";
import { canReschedule } from "./lib/reschedule";
import { businessProfilePath, firstAvailabilityPath } from "./lib/saved-paths";
import { LOCALITY_SEARCH_MAX_LENGTH, SERVICE_SEARCH_MAX_LENGTH, localityFilterText, serviceFilterText,
  currentDiscoverySearch,discoveryFinishClock, discoveryFinishParam, matchesDiscoveryFinish, withDiscoveryFilters, withServiceFilter } from "./lib/service-discovery";
import { budgetParam, listedPrice, parseRupees } from "../../packages/schedule-client/service-price";
import { isVisitDay, visitDayParam } from "../../packages/schedule-client/visit-day-filter";
import { minimumRatingParam, ratingChoices } from "../../packages/schedule-client/rating-filter";
import { estimatedFinishCutoff, fitsEstimatedFinish, localClockPattern } from "../../packages/schedule-client/finish-filter";
import { appointmentInput, appointmentRiskReview, archiveDependent, createDependent } from "./lib/dependents-api";
import { useDependents } from "./lib/dependents";
import { useSavedBusinesses } from "./lib/saved-discovery";
import type { DiscoveryBusiness, Favorite } from "./lib/saved-discovery";
import { categoryScene, initials } from "../../packages/premium-ui/index";
const categoryArt={care:require("./assets/wf-care-illustration.jpg"),salon:require("./assets/wf-salon-illustration.jpg"),spa:require("./assets/wf-spa-illustration.jpg"),lab:require("./assets/wf-lab-illustration.jpg"),general:require("./assets/wf-general-illustration.jpg")};
function CategoryArtwork({category}:{category:string}){return <View style={styles.art}><Image source={categoryArt[categoryScene(category)]} style={[StyleSheet.absoluteFill,{width:"100%",height:"100%"}]} resizeMode="cover" accessible={false}/><View style={styles.artLabel}><Text style={{color:"#fff",fontSize:11,fontWeight:"600"}}>Illustration · {category}</Text></View></View>;}

type AppTabs = { Home:undefined; Explore:{businessQuery?:string; discoveryRequest?:number; openOffers?:boolean; focusBusinessSearch?:boolean}|undefined; "My Token":{activeBookingTarget?:string;proposalHandoff?:boolean}|undefined; Notifications:undefined; Profile:{focusSignIn?:boolean}|undefined };
const Tab=createBottomTabNavigator<AppTabs>();
const base=process.env.EXPO_PUBLIC_SMARTQUEUE_API_URL ?? (Platform.OS==="web" ? "http://127.0.0.1:8000" : "");
const availabilityNotConnected="Appointment availability is not connected on this device.";
const nativeVault=sessionVault(nativeSessionStorage,base);
const paletteDark=dark; const paletteLight=light;
const availabilityLoading="Loading availability…";
const discoveryFailure=(e:unknown)=>e instanceof InvalidBudgetAvailability?e.message:unreadableAvailability(e)?"Appointments could not be read. Retry to load current availability.":errorText(e);
const errorText=(e:unknown)=>e instanceof Error?e.message:"Service is unavailable.";
const uniqueKey=()=>`${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
type State={session:Session|null;setSession:(s:Session)=>void;signOut:()=>void;restoreState:"checking"|"retry"|"idle";restoreSession:()=>void;sessionNotice:string;slots:Slot[];catalogReady:boolean;catalogFailure:string;bookings:Booking[];historyReady:boolean;historyFailed:boolean;historyRefreshing:boolean;refreshHistory:()=>Promise<void>;refresh:(mode?:"catalog-only")=>Promise<void>;loading:boolean;error:string;setError:(s:string)=>void;reduced:boolean;book:(slot:Slot,deadline:string,acceptRisk:boolean,key:string,dependentId: string|undefined, expectedToken:string)=>Promise<Booking>;cancel:(b:Booking,token:string,signal:AbortSignal)=>Promise<void>;moved:(id:string,next:Booking,token:string)=>void;expire:(token:string)=>void};
const Context=createContext<State|null>(null);
function useApp(){const v=useContext(Context);if(!v)throw new Error("Missing app state");return v;}
function Store({children}:{children:ReactNode}){
  const [session,setSessionState]=useState<Session|null>(null);
  const [slots,setSlots]=useState<Slot[]>([]);
  const [catalogReady,setCatalogReady]=useState(false);
  const [catalogFailure,setCatalogFailure]=useState("");
  const refreshRequest=useRef<AbortController|null>(null);
  const [bookings,setBookings]=useState<Booking[]>([]);
  const [history,setHistory]=useState<{session:Session;ready:boolean;failed:boolean}|null>(null);
  const historyRead=useRef<{session:Session;controller:AbortController;manual:boolean}|null>(null);
  const [manualHistory,setManualHistory]=useState<Session|null>(null);
  const refreshSequence=useRef(0);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [reduced,setReduced]=useState(true);
  const [restoreState,setRestoreState]=useState<"checking"|"retry"|"idle">(nativeVault.enabled?"checking":"idle");
  const [sessionNotice,setSessionNotice]=useState("");
  const current=useRef<Session|null>(null);
  const sessionRevision=useRef(0);
  const restoreAbort=useRef<AbortController|null>(null);
  const applySession=useCallback((s:Session|null)=>{
    const previous=historyRead.current;
    historyRead.current=null;
    previous?.controller.abort();
    setManualHistory(null);
    current.current=s;
    setSessionState(s);
    setBookings([]);
    setHistory(null);
  },[]);
  const expire=useCallback((token:string)=>{
    if(current.current?.access_token!==token)return;
    const revision=++sessionRevision.current;
    applySession(null);
    void nativeVault.forget().then(cleared=>{
      if(!cleared&&revision===sessionRevision.current)setSessionNotice("Secure session storage could not be cleared.");
    });
  },[applySession]);
  const setSession=useCallback((s:Session)=>{
    const revision=++sessionRevision.current;
    restoreAbort.current?.abort();
    setRestoreState("idle");
    setSessionNotice("");
    applySession(s);
    if(!nativeVault.enabled)return;
    void nativeVault.save(s).then(saved=>{
      if(!saved&&revision===sessionRevision.current)setSessionNotice("Secure storage is unavailable. This sign-in is held in memory only.");
    });
  },[applySession]);
  const signOut=useCallback(()=>{
    const token=current.current?.access_token;
    if(!token)return;
    const revision=++sessionRevision.current;
    restoreAbort.current?.abort();
    applySession(null);
    setSessionNotice("");
    const ctrl=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),10000);
    const revoke=request<unknown>(base,"/auth/logout",{method:"POST",token,signal:ctrl.signal})
      .then(receipt=>!ctrl.signal.aborted&&!!receipt&&typeof receipt==="object"&&
        "status" in receipt&&receipt.status==="signed_out",
      e=>!ctrl.signal.aborted&&e instanceof ApiFailure&&e.status===401&&e.code==="INVALID_SESSION")
      .finally(()=>clearTimeout(timer));
    void Promise.all([nativeVault.forget(),revoke]).then(([cleared,revoked])=>{
      if(revision!==sessionRevision.current)return;
      if(!cleared&&!revoked)setSessionNotice("Signed out on this screen, but secure storage and server revocation could not be confirmed. Reconnect and revoke this session from your account.");
      else if(!revoked)setSessionNotice("Signed out locally; server session revocation could not be confirmed.");
      else if(!cleared)setSessionNotice("Signed out on the server, but secure session storage could not be cleared.");
    });
  },[applySession]);
  const restoreSession=useCallback(()=>{
    if(!nativeVault.enabled||current.current||restoreAbort.current)return;
    setRestoreState("checking");
    const revision=sessionRevision.current;
    const ctrl=new AbortController();
    restoreAbort.current=ctrl;
    const timer=setTimeout(()=>ctrl.abort(),10000);
    void nativeVault.restore(async(token)=>{
      try{
        await request<Booking[]>(base,"/schedule/bookings",{token,signal:ctrl.signal});
        return "valid";
      }catch(e){
        if(e instanceof ApiFailure&&e.status===401)return "revoked";
        throw e;
      }
    }).then(result=>{
      if(revision!==sessionRevision.current||restoreAbort.current!==ctrl)return;
      if(result.status==="restored"){applySession(result.session);setRestoreState("idle");}
      else if(result.status==="retry"){setRestoreState("retry");}
      else{
        setRestoreState("idle");
        if(result.status==="unavailable")setSessionNotice("Secure session storage is unavailable. Sign in again.");
      }
    }).finally(()=>{
      clearTimeout(timer);
      if(restoreAbort.current===ctrl)restoreAbort.current=null;
    });
  },[applySession]);
  useEffect(()=>{
    restoreSession();
    return ()=>{const pending=restoreAbort.current;restoreAbort.current=null;pending?.abort();};
  },[restoreSession]);
  useEffect(()=>{
    if(!session)return;
    const check=()=>{if(Date.parse(session.expires_at)<=Date.now())expire(session.access_token);};
    const timer=setTimeout(check,Math.max(0,Date.parse(session.expires_at)-Date.now()));
    const sub=AppState.addEventListener("change",state=>{if(state==="active")check();});
    return ()=>{clearTimeout(timer);sub.remove();};
  },[session,expire]);
  useEffect(()=>{let mounted=true;AccessibilityInfo.isReduceMotionEnabled().then(v=>{if(mounted)setReduced(v);}).catch(()=>{});const sub=AccessibilityInfo.addEventListener("reduceMotionChanged",setReduced);return()=>{mounted=false;sub.remove();};},[]);
  const loadHistory=useCallback(async(mode:"poll"|"user"|"reconcile"="poll")=>{
    const active=current.current;
    if(!base||!active)return;
    if(Date.parse(active.expires_at)<=Date.now()){expire(active.access_token);return;}
    const old=historyRead.current;
    if(old?.session===active&&(mode==="poll"||mode==="user"&&old.manual))return;
    const controller=new AbortController();
    const manual=mode==="user"||Boolean(old?.session===active&&old.manual);
    const pending={session:active,controller,manual};
    historyRead.current=pending;
    old?.controller.abort();
    if(manual)setManualHistory(active);
    const currentRead=()=>historyRead.current===pending&&current.current===active;
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const payload=await request<unknown>(base,"/schedule/bookings",{token:active.access_token,signal:controller.signal});
      if(!currentRead()||controller.signal.aborted)return;
      const rows=readBookingHistory(payload);
      if(!rows)throw new Error("Appointment history could not be read.");
      setBookings(rows);
      setHistory({session:active,ready:true,failed:false});
    }catch(error){
      if(!currentRead())return;
      if(error instanceof ApiFailure&&error.status===401)expire(active.access_token);
      else setHistory(previous=>({session:active,ready:!!previous&&previous.session===active&&previous.ready,failed:true}));
    }finally{
      clearTimeout(timer);
      if(currentRead()){
        historyRead.current=null;
        if(manual)setManualHistory(null);
      }
    }
  },[expire]);
  const refreshHistory=useCallback(()=>loadHistory("user"),[loadHistory]);
  const refresh=useCallback(async(mode:"poll"|"reconcile"|"catalog-only"="poll")=>{
    if(!base){setError(availabilityNotConnected);setCatalogFailure(availabilityNotConnected);return;}
    refreshRequest.current?.abort();
    const revision=++refreshSequence.current;
    const active=current.current;
    const fresh=()=>revision===refreshSequence.current&&current.current===active;
    setLoading(true);
    if(active&&Date.parse(active.expires_at)<=Date.now())expire(active.access_token);
    const controller=new AbortController();
    refreshRequest.current=controller;
    const timer=setTimeout(()=>controller.abort(),12000);
    const {signal}=controller;
    try{
      const catalog=request<unknown>(base,"/schedule/catalog?limit=100&one_per_business=true",{signal})
        .then(payload=>{
          const rows=readMobileCatalog(payload);
          if(fresh()){setSlots(rows);setCatalogReady(true);setCatalogFailure("");}
          return "";
        }).catch(e=>{
          const message=discoveryFailure(e);
          if(fresh()){setSlots([]);setCatalogReady(false);setCatalogFailure(message);}
          return message;
        });
      if(mode!=="catalog-only")void loadHistory(mode);
      const catalogError=await catalog;
      if(fresh())setError(catalogError);
    }finally{
      clearTimeout(timer);
      if(refreshRequest.current===controller)refreshRequest.current=null;
      if(revision===refreshSequence.current)setLoading(false);
    }
  },[expire,loadHistory]);
  const invalidateRefresh=useCallback(()=>{
    refreshSequence.current++;
    refreshRequest.current?.abort();
    const previous=historyRead.current;
    historyRead.current=null;
    previous?.controller.abort();
  },[]);
  useEffect(()=>{
    void refresh();
    const timer=setInterval(()=>void refresh(),20000);
    return()=>{invalidateRefresh();clearInterval(timer);};
  },[session,refresh,invalidateRefresh]);
  const book=async(slot:Slot,deadline:string,acceptRisk:boolean,key:string,dependentId:string|undefined,expectedToken:string)=>{
    const active=current.current;
    if(!active||active.access_token!==expectedToken)throw new Error("Sign in before booking.");
    const input=appointmentInput(slot.id,deadline,acceptRisk,dependentId);
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const raw=await request<unknown>(base,"/schedule/bookings",{
        method:"POST",token:active.access_token,key,body:input,signal:controller.signal,
      });
      if(controller.signal.aborted)throw new Error("Booking receipt could not be verified.");
      if(active!==current.current)throw new Error("The signed-in account changed.");
      const b=readSingleBookingReceipt(raw,slot,input.deadline,dependentId);
      setBookings(old=>[b,...old.filter(x=>x.id!==b.id)]);
      void refresh("reconcile");
      return b;
    }finally{clearTimeout(timer);}
  };
  const cancel=async(b:Booking,token:string,signal:AbortSignal)=>{
    const active=current.current;
    if(!active||active.access_token!==token)throw new ApiFailure(401,"SESSION_CHANGED","Sign in again to manage this visit.");
    const next=await request<Booking>(base,`/schedule/bookings/${encodeURIComponent(b.id)}`,
      {method:"PATCH",token,signal,body:{action:"cancel",expected_version:b.version}});
    if(signal.aborted||active!==current.current)return;
    if(next?.id!==b.id||next.status!=="cancelled"||!Number.isSafeInteger(next.version)||next.version<=b.version)
      throw new Error("Cancellation could not be verified.");
    // Reconcile without accepting any earlier in-flight history response.
    setBookings(rows=>rows.map(row=>row.id===b.id&&row.version<next.version?next:row));
    void refresh("reconcile");
  };
  const moved=(id:string,next:Booking,token:string)=>{if(current.current?.access_token!==token)return;setBookings(old=>[next,...old.filter(item=>item.id!==id&&item.id!==next.id)]);void refresh("reconcile");};
  return <Context.Provider value={{session,setSession,signOut,restoreState,restoreSession,sessionNotice,slots,catalogReady,catalogFailure,bookings,historyReady:!!history&&history.session===session&&history.ready,historyFailed:!!history&&history.session===session&&history.failed,historyRefreshing:!!session&&manualHistory===session,refreshHistory,refresh,loading,error,setError,reduced,book,cancel,moved,expire}}>{children}</Context.Provider>;
}
function Copy({children,muted=false,size=15,weight="400"}:{children:ReactNode;muted?:boolean;size?:number;weight?:"400"|"600"|"700"}){const {colors}=useTheme();return <Text style={{color:muted?colors.border===paletteDark.border?paletteDark.muted:paletteLight.muted:colors.text,fontSize:size,fontWeight:weight,lineHeight:size*1.38}}>{children}</Text>}
const Button = ActionButton;
function Field({label,value,onChange,placeholder,keyboardType="default",maxLength,onSubmit,inputRef}:{label:string;value:string;onChange:(s:string)=>void;placeholder?:string;keyboardType?:"default"|"email-address"|"number-pad"|"decimal-pad";maxLength?:number;onSubmit?:()=>void;inputRef?:React.Ref<TextInput>}){const {colors}=useTheme();return <View style={styles.stack}><Copy muted size={13}>{label}</Copy><TextInput ref={inputRef} accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} keyboardType={keyboardType} maxLength={maxLength} onSubmitEditing={onSubmit} returnKeyType={onSubmit?"search":undefined} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#88839a" style={[styles.input,{color:colors.text,backgroundColor:colors.background,borderColor:colors.border}]}/></View>}
function Panel({children}:{children:ReactNode}){const {colors}=useTheme();return <View style={[styles.panel,{backgroundColor:colors.card,borderColor:colors.border}]}>{children}</View>}
function Screen({heading,kicker,detail,children,refreshExtra,masthead,scrollRef,privateHistory=false,showConnectionNotice=true}:{scrollRef?:React.Ref<ScrollView>;privateHistory?:boolean;heading?:string;kicker?:string;detail?:string;children:ReactNode;refreshExtra?:()=>void;masthead?:ReactNode;showConnectionNotice?:boolean}){const {colors}=useTheme();const a=useApp();return <SafeAreaView edges={["top"]} style={{flex:1,backgroundColor:colors.background}}><ScrollView ref={scrollRef} refreshControl={<RefreshControl refreshing={privateHistory?a.historyRefreshing:a.loading} onRefresh={()=>{if(privateHistory)void a.refreshHistory();else void a.refresh();refreshExtra?.();}}/>} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.screen}>{masthead??(heading&&kicker?<PremiumHeading eyebrow={kicker} title={heading} detail={detail}/>:null)}{showConnectionNotice&&!privateHistory&&a.error!==""&&<Copy muted>{base?"Could not refresh appointment availability. Try again when connected.":availabilityNotConnected}</Copy>}{children}</ScrollView></SafeAreaView>}
function Home({navigation}:BottomTabScreenProps<AppTabs,"Home">){
  const a=useApp();const {colors}=useTheme();
  const token=a.session?.access_token;
  const [retryFocus,setRetryFocus]=useState<string|null>(null);
  const [emptyFocus,setEmptyFocus]=useState<string|null>(null);
  const focused=useIsFocused();
  const emptyStatus=useRef<Text>(null);
  const bookingFocus=useRef<string|null>(null);
  const previewHeading=useRef<Text>(null);
  const previewRetry=useRef<View>(null);
  const [previewRetryFocused,setPreviewRetryFocused]=useState(false);
  const retryButton=useRef<View>(null);
  const checked=!!token&&a.historyReady&&!a.historyFailed&&!a.historyRefreshing;
  const active=checked?homeAppointment(a.bookings):undefined;
  const homeChecking=!!token&&(a.historyRefreshing||!a.historyReady&&!a.historyFailed);
  const homeFailed=!!token&&a.historyFailed&&!homeChecking;
  const retryHeld=!!token&&retryFocus===token;
  const verifiedEmpty=checked&&!active;
  const recoverEmptyFocus=Platform.OS==="web"&&focused&&verifiedEmpty&&!!token&&bookingFocus.current===token;
  const emptyHeld=focused&&verifiedEmpty&&!!token&&emptyFocus===token;
  useEffect(()=>{if(!focused)setEmptyFocus(null);},[focused]);
  useEffect(()=>{
    if((!homeFailed&&!verifiedEmpty)||!token||bookingFocus.current!==token)return;
    bookingFocus.current=null;
    if(Platform.OS==="web"&&focused&&document.activeElement===document.body){
      if(homeFailed)retryButton.current?.focus();
      else emptyStatus.current?.focus();
    }
  },[homeFailed,verifiedEmpty,focused,token]);
  const groups=groupBusinesses(a.slots.filter(s=>s.available)).slice(0,6);
  const previewRecovered=a.catalogReady&&!a.catalogFailure&&!a.loading;
  useEffect(()=>{
    if(!focused){setPreviewRetryFocused(false);return;}
    if(!previewRecovered||!previewRetryFocused||Platform.OS!=="web")return;
    const retry=previewRetry.current as unknown as HTMLElement|null;
    if(retry&&document.activeElement===retry){
      const heading=previewHeading.current as unknown as HTMLElement|null;
      heading?.focus({preventScroll:true});
      heading?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
    setPreviewRetryFocused(false);
  },[focused,previewRecovered,previewRetryFocused]);
  return <Screen showConnectionNotice={false} masthead={<DiscoveryMasthead reduced={a.reduced} onExplore={()=>navigation.navigate("Explore",{businessQuery:"",discoveryRequest:Date.now()})}/>}>
    {token&&(active||homeChecking||homeFailed||retryHeld||recoverEmptyFocus||emptyHeld)&&<Panel>
      <View style={styles.tokenHeader}>
        <Text accessibilityRole="header" style={{color:colors.text,fontSize:16,fontWeight:"700"}}>Active appointment</Text>
        {active&&<View style={styles.tokenBadge}><Text style={styles.tokenBadgeText}>{tokenLabel(active.token_number)}</Text></View>}
      </View>
      {homeChecking?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking your active appointment.</Text>
        :homeFailed?<Text accessibilityRole="alert" style={{color:colors.text}}>Could not confirm your active appointment. Check again for the latest status.</Text>
        :active?<>
          <Copy weight="700" size={22}>{active.slot.service}</Copy>
          <Text accessibilityLiveRegion="polite" style={{color:colors.text,fontSize:15,fontWeight:"600"}}>
            Status: {appointmentStatus(active.status)}
          </Text>
          <Copy>{active.slot.business} · {active.slot.professional}</Copy>
          {active.slot.branch_name&&<Copy>{active.slot.branch_name}</Copy>}
          <Copy>Scheduled time: {safeAppointmentTime(active.slot.starts_at,active.slot.timezone)??"Time unavailable"}</Copy>
          <Copy muted>{finishLabel(active)}</Copy>
          <Button secondary onFocus={()=>{bookingFocus.current=token??null;}} onBlur={()=>{bookingFocus.current=null;}}
            onPress={()=>navigation.navigate("My Token",{activeBookingTarget:active.id})}>View booking</Button>
        </>:<Text ref={emptyStatus} accessibilityLiveRegion="polite"
          {...(Platform.OS==="web"?{
            tabIndex:-1 as const,onFocus:()=>setEmptyFocus(token??null),onBlur:()=>setEmptyFocus(null),
          }:{})}
          style={{color:colors.text}}>No active appointment right now.</Text>}
      {(a.historyFailed||retryHeld)&&<Pressable ref={retryButton} accessibilityRole="button" accessibilityState={{busy:homeChecking,disabled:homeChecking}}
        aria-busy={homeChecking} aria-disabled={homeChecking}
        onFocus={()=>setRetryFocus(token)} onBlur={()=>setRetryFocus(null)}
        onPress={()=>{if(!homeChecking)void a.refreshHistory();}}
        style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}>
        <Text style={{color:colors.text,fontWeight:"600",textAlign:"center"}}>Check active appointment</Text>
      </Pressable>}
    </Panel>}
    <View style={{gap:12}}>
      <Text ref={previewHeading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
        style={{color:colors.text,fontSize:22,fontWeight:"700"}}>Discover your next visit</Text>
      {groups.length===0&&(a.loading||!a.catalogReady&&!a.catalogFailure
        ?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking appointment availability.</Text>
        :a.catalogFailure?<Text accessibilityRole="alert" style={{color:colors.text}}>{base?"Could not check appointment availability.":availabilityNotConnected}</Text>
        :<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>No appointments to preview right now.</Text>)}
      {base&&(a.catalogFailure||previewRetryFocused)&&<Pressable ref={previewRetry}
        accessibilityRole="button" accessibilityState={{busy:a.loading,disabled:a.loading}}
        aria-busy={a.loading} aria-disabled={a.loading}
        onFocus={()=>{if(Platform.OS==="web")setPreviewRetryFocused(true);}}
        onBlur={()=>setPreviewRetryFocused(false)}
        onPress={()=>{if(!a.loading&&!previewRecovered)void a.refresh("catalog-only");}}
        style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}>
        <Text style={{color:colors.text,fontWeight:"600",textAlign:"center"}}>Check appointment availability</Text>
      </Pressable>}
      {groups.length>0&&<View style={{flexDirection:"row",flexWrap:"wrap",gap:12}}>
        {groups.map(g=>{const s=g[0];return <Pressable key={s.tenant_id} accessibilityRole="button"
          accessibilityLabel={`Explore appointments for ${s.business}`}
          onPress={event=>{
            const origin=event.currentTarget as unknown as HTMLElement|null;
            const focusBusinessSearch=Platform.OS==="web"&&!!origin&&document.activeElement===origin;
            if(focusBusinessSearch)origin.blur();
            navigation.navigate("Explore",{businessQuery:s.business,discoveryRequest:Date.now(),focusBusinessSearch});
          }}
          style={({pressed})=>[styles.discoverCard,{backgroundColor:colors.card,borderColor:colors.border,opacity:pressed?.82:1}]}>
          <CategoryArtwork category={s.category}/><Copy weight="700" size={17}>{s.business}</Copy>
          <Copy muted size={12}>Next {formatTime(s.starts_at,s.timezone)}</Copy>
        </Pressable>;})}
      </View>}
    </View></Screen>;
}
function SignIn({focusEmailAfterExpiry=false,focusEmailOnEntry=false,onEmailEntryHandled,focusVerifiedSignIn=false}:{
  focusEmailAfterExpiry?:boolean;focusEmailOnEntry?:boolean;onEmailEntryHandled?:()=>void;focusVerifiedSignIn?:boolean;
}){
  const a=useApp();
  const {colors}=useTheme();
  const focused=useIsFocused();
  const [email,setEmail]=useState("");
  const [code,setCode]=useState("");
  const [challenge,setChallenge]=useState("");
  const [register,setRegister]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const operation=useRef<AbortController|null>(null);
  const emailField=useRef<TextInput>(null);
  const codeField=useRef<TextInput>(null);
  const submitButton=useRef<View>(null);
  const signedInStatus=useRef<Text>(null);
  const verifyFocus=useRef<Element|null>(null);
  const focusNextField=useRef(false);
  useEffect(()=>{
    if(!focused||a.restoreState==="checking")return;
    if(Platform.OS==="web"&&document.activeElement===document.body){
      if(a.session&&focusEmailOnEntry){
        // Proposal recovery can need a fresh sign-in while Profile still holds the old session.
        const status=signedInStatus.current as unknown as HTMLElement|null;
        status?.focus({preventScroll:true});
        status?.scrollIntoView({block:"nearest",behavior:"instant"});
      }else if(!a.session&&(focusEmailAfterExpiry||focusEmailOnEntry)){
        emailField.current?.focus();
      }
    }
    if(focusEmailOnEntry)onEmailEntryHandled?.();
  },[a.restoreState,a.session,focusEmailAfterExpiry,focusEmailOnEntry,focused,onEmailEntryHandled]);
  useEffect(()=>{
    if(!focused){
      operation.current?.abort();operation.current=null;
      focusNextField.current=false;
      verifyFocus.current=null;
      setBusy(false);setCode("");setChallenge("");setMessage("");
    }
    return ()=>{operation.current?.abort();operation.current=null;};
  },[focused]);
  useEffect(()=>{
    if(!focusNextField.current||!focused||a.session)return;
    focusNextField.current=false;
    (challenge?codeField:emailField).current?.focus();
  },[challenge,focused,a.session]);
  useEffect(()=>{
    const from=verifyFocus.current;
    if(!a.session||!from||!focused||Platform.OS!=="web")return;
    verifyFocus.current=null;
    if(document.activeElement===from||(!from.isConnected&&document.activeElement===document.body)){
      const status=signedInStatus.current as unknown as HTMLElement|null;
      status?.focus({preventScroll:true});
      status?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[a.session,focused]);
  if(a.restoreState==="checking")return <Panel><Copy>Checking your saved session…</Copy></Panel>;
  if(a.session)return <Panel>
    {focusVerifiedSignIn?<Text ref={signedInStatus} accessibilityRole="header"
      {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
      style={{color:colors.text,fontSize:15,lineHeight:20.7,fontWeight:"700"}}>Signed in</Text>:<Copy weight="700">Signed in</Copy>}
    <Button secondary onPress={a.signOut}>Sign out</Button>{a.sessionNotice&&<Copy muted>{a.sessionNotice}</Copy>}
  </Panel>;

  async function submit(){
    if(!focused||operation.current||(!challenge?!email.trim():code.length!==6))return;
    const controller=new AbortController();
    const {signal}=controller;
    operation.current=controller;
    setBusy(true);setMessage("");
    const timer=setTimeout(()=>controller.abort(),10000);
    try{
      if(!base)throw new Error("Configure an approved API endpoint.");
      if(challenge){
        const session=await request<Session|null>(base,"/auth/verify-otp",{method:"POST",body:{challenge_id:challenge,code},signal});
        if(operation.current!==controller||signal.aborted)return;
        if(!session||typeof session.access_token!=="string"||!/^\S+$/.test(session.access_token)||
          typeof session.user_id!=="string"||!/^\S+$/.test(session.user_id)||
          typeof session.expires_at!=="string"||!(Date.parse(session.expires_at)>Date.now())){
          throw new Error("Unverified session response.");
        }
        if(focusVerifiedSignIn&&Platform.OS==="web"&&(
          document.activeElement===(submitButton.current as unknown as Element|null)||
          document.activeElement===(codeField.current as unknown as Element|null)
        ))verifyFocus.current=document.activeElement;
        a.setSession(session);setChallenge("");setCode("");
      }else{
        const result=await request<{challenge_id:string}>(base,`/auth/${register?"register":"login"}`,{method:"POST",body:{channel:"email",identifier:email.trim()},signal});
        if(operation.current!==controller||signal.aborted)return;
        if(typeof result?.challenge_id!=="string"||!result.challenge_id.trim())throw new Error("A code request could not be confirmed. Request a new code.");
        focusNextField.current=Platform.OS==="web"&&(document.activeElement===(submitButton.current as unknown as HTMLElement)||document.activeElement===(emailField.current as unknown as HTMLElement));
        setChallenge(result.challenge_id);
      }
    }catch(e){
      if(operation.current!==controller)return;
      if(challenge&&!(e instanceof ApiFailure&&((e.status===401&&e.code==="INVALID_OTP")||
        (e.status===429&&e.code==="OTP_RATE_LIMIT")))){
        focusNextField.current=Platform.OS==="web"&&(document.activeElement===(submitButton.current as unknown as HTMLElement)||document.activeElement===(codeField.current as unknown as HTMLElement));
        setChallenge("");setCode("");
        setMessage("Sign-in was not confirmed. Request a new code before trying again.");
      }else if(signal.aborted){
        setMessage("The code request timed out. Request a new code when you’re ready.");
      }else setMessage(errorText(e));
    }finally{
      clearTimeout(timer);
      if(operation.current===controller){operation.current=null;setBusy(false);}
    }
  }
  return <Panel>
    <Copy weight="700" size={20}>{challenge?"Verify code":register?"Create an account":"Sign in"}</Copy>
    {challenge?<Field key="code" inputRef={codeField} label="Six-digit verification code" value={code} onChange={setCode} maxLength={6} keyboardType="number-pad"/>
      :<Field key="email" inputRef={emailField} label="Email" value={email} onChange={setEmail} keyboardType="email-address"/>}
    <Button buttonRef={submitButton} busy={busy} disabled={!challenge?!email.trim():code.length!==6} onPress={()=>void submit()}>
      {busy?(challenge?"Verifying code…":"Requesting code…"):challenge?"Verify":"Request code"}
    </Button>
    <Button secondary disabled={busy} onPress={()=>{
      if(challenge){focusNextField.current=true;setChallenge("");setCode("");}
      else setRegister(value=>!value);
      setMessage("");
    }}>{challenge?"Use another email":register?"Use existing account":"Create account"}</Button>
    {a.restoreState==="retry"&&<><Copy muted>Connect to verify your saved sign-in, or sign in again.</Copy><Button secondary disabled={busy} onPress={a.restoreSession}>Retry saved sign-in</Button></>}
    {a.sessionNotice&&<Copy muted>{a.sessionNotice}</Copy>}
    {message&&<Text accessibilityRole="alert" style={{color:colors.text}}>{message}</Text>}
    <Copy muted size={12}>Configured synthetic OTP in local development only. Real delivery is pending.</Copy>
  </Panel>;
}
function Explore({route,navigation}:BottomTabScreenProps<AppTabs,"Explore">){
  const a=useApp();const {colors}=useTheme();
  const searchField=useRef<TextInput>(null);
  const serviceField=useRef<TextInput>(null),areaField=useRef<TextInput>(null),budgetField=useRef<TextInput>(null);
  const dateField=useRef<TextInput>(null),finishField=useRef<TextInput>(null);
  const [retryFocused,setRetryFocused]=useState(false);
  const [waitlistOpen,setWaitlistOpen]=useState(false);
  const [waitlistFocus,setWaitlistFocus]=useState<"offers"|"entries"|null>(null);
  const offersHeading=useRef<Text>(null);
  const waitlistHeading=useRef<Text>(null);
  const exploreFocused=useIsFocused();
  const requestedOffers=route.params?.openOffers;
  const signedIn=!!a.session;
  useEffect(()=>{
    if(!requestedOffers)return;
    navigation.setParams({openOffers:false});
    if(signedIn){setWaitlistOpen(true);setWaitlistFocus("offers");}
  },[navigation,requestedOffers,signedIn]);
  const [offerBookingRevision,setOfferBookingRevision]=useState(0);
  const [serviceDraft,setServiceDraft]=useState("");
  const [serviceQuery,setServiceQuery]=useState("");
  const [localityDraft,setLocalityDraft]=useState("");
  const [localityQuery,setLocalityQuery]=useState("");
  const [budgetDraft,setBudgetDraft]=useState("");
  const [budget,setBudget]=useState<number|null>(null);
  const [budgetError,setBudgetError]=useState("");
  const [detailBudget,setDetailBudget]=useState<number|null>(null);
  const [minimumRating,setMinimumRating]=useState(0);
  const [discoveryOrder,setDiscoveryOrder]=useState<DiscoveryOrder>("soonest");
  const [visitDayDraft,setVisitDayDraft]=useState("");
  const [visitDay,setVisitDay]=useState("");
  const [visitDayError,setVisitDayError]=useState("");
  const [visitFinishDraft,setVisitFinishDraft]=useState("");
  const [visitFinish,setVisitFinish]=useState("");
  const [visitFinishError,setVisitFinishError]=useState("");
  const clearVisitFinish=useCallback(()=>{setVisitFinishDraft("");setVisitFinish("");setVisitFinishError("");},[]);
  const applyVisitDay=()=>{
    const value=visitDayDraft.trim();
    if(value&&!isVisitDay(value)){setVisitDayError("Enter a valid date in YYYY-MM-DD format.");return;}
    if(value!==visitDay)clearVisitFinish();
    setVisitDayError("");setVisitDay(value);setRefreshSequence(n=>n+1);
  };
  const applyVisitFinish=()=>{
    const {clock,error}=discoveryFinishClock(visitDay,visitFinishDraft);
    setVisitFinishError(error);
    if(!error){setVisitFinish(clock);setRefreshSequence(n=>n+1);}
  };
  const filtered=serviceQuery!==""||localityQuery!==""||budget!==null||minimumRating!==0||visitDay!=="";
  const searchPath=withDiscoveryFilters("/schedule/catalog?limit=100&one_per_business=true",serviceQuery,localityQuery)+budgetParam(budget)+minimumRatingParam(minimumRating)+visitDayParam(visitDay)+discoveryFinishParam(visitDay,visitFinish);
  const [detailQuery,setDetailQuery]=useState("");
  const [refreshSequence,setRefreshSequence]=useState(0);
  const [searchResult,setSearchResult]=useState<{query:string;sequence:number;rows:Slot[];error:string}|null>(null);
  const timedOutSearch=useRef<{query:string;sequence:number}|null>(null);
  useEffect(()=>{
    if(!exploreFocused||!filtered||!base||
      timedOutSearch.current?.query===searchPath&&timedOutSearch.current.sequence===refreshSequence)return;
    let active:AbortController|undefined;
    let timeout:ReturnType<typeof setTimeout>|undefined;
    let pausedAfterTimeout=false;
    const update=()=>{
      if(pausedAfterTimeout)return;
      active?.abort();clearTimeout(timeout);
      const controller=new AbortController();
      active=controller;
      timeout=setTimeout(()=>{
        if(active!==controller||controller.signal.aborted)return;
        pausedAfterTimeout=true;
        timedOutSearch.current={query:searchPath,sequence:refreshSequence};
        controller.abort();
        setSearchResult({query:searchPath,sequence:refreshSequence,rows:[],error:"Search took too long. Retry with the same filters."});
      },12000);
      void request<unknown>(base,searchPath,{signal:controller.signal}).then(payload=>{
        const rows=readMobileCatalog(payload,{budget});
        if(!controller.signal.aborted)setSearchResult({query:searchPath,sequence:refreshSequence,rows:visitFinish?rows.filter(slot=>matchesDiscoveryFinish(slot,visitDay,visitFinish)):rows,error:""});
      }).catch(e=>{
        if(!controller.signal.aborted)setSearchResult({query:searchPath,sequence:refreshSequence,rows:[],error:e instanceof ApiFailure&&e.code==="CATALOG_FINISH_LIMIT"?"Too many appointments to estimate safely. Try a more specific area or service.":discoveryFailure(e)});
      }).finally(()=>{if(active===controller)clearTimeout(timeout);});
    };
    setSearchResult(null);
    update();const timer=setInterval(update,visitFinish?60000:20000);
    return()=>{active?.abort();clearTimeout(timeout);clearInterval(timer);};
  },[budget,exploreFocused,filtered,refreshSequence,searchPath,visitDay,visitFinish]);
  const applyService=()=>{setServiceQuery(serviceFilterText(serviceDraft));setRefreshSequence(n=>n+1);};
  const applyLocality=()=>{setLocalityQuery(localityFilterText(localityDraft));setRefreshSequence(n=>n+1);};
  const clearBudget=()=>{setBudgetDraft("");setBudget(null);setBudgetError("");setRefreshSequence(n=>n+1);budgetField.current?.focus();};
  const applyBudget=()=>{
    const parsed=parseRupees(budgetDraft);
    if(parsed===undefined){setBudgetError("Enter a budget up to ₹10,00,000 with at most two decimal places.");return;}
    setBudgetError("");setBudget(parsed);setRefreshSequence(n=>n+1);
  };
  const [query,setQuery]=useState(route.params?.businessQuery??"");const [category,setCategory]=useState("All");
  const allCategories=useRef<View>(null);
  const clearFilters=useCallback(()=>{
    setServiceDraft("");setServiceQuery("");setLocalityDraft("");setLocalityQuery("");
    setBudgetDraft("");setBudget(null);setBudgetError("");setMinimumRating(0);
    setVisitDayDraft("");setVisitDay("");setVisitDayError("");clearVisitFinish();setRefreshSequence(n=>n+1);
  },[clearVisitFinish]);
  const incomingQuery=route.params?.businessQuery;const incomingRequest=route.params?.discoveryRequest;
  useEffect(()=>{if(incomingQuery===undefined)return;const timer=setTimeout(()=>{setQuery(incomingQuery);setCategory("All");clearFilters();},0);return()=>clearTimeout(timer);},[incomingQuery,incomingRequest,clearFilters]);
  const focusBusinessSearch=route.params?.focusBusinessSearch;
  useEffect(()=>{
    if(!focusBusinessSearch||!exploreFocused)return;
    if(Platform.OS==="web"&&document.activeElement===document.body){
      const target=searchField.current as unknown as HTMLElement|null;
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
    navigation.setParams({focusBusinessSearch:undefined});
  },[exploreFocused,focusBusinessSearch,navigation]);
  const sheetScroll=useRef<ScrollView>(null);
  const exploreScroll=useRef<ScrollView>(null);
  const businessResultsHeading=useRef<Text>(null);
  function showBusinessResults(){
    const heading=businessResultsHeading.current;
    if(!heading||!exploreFocused)return;
    if(Platform.OS==="web"){
      const node=heading as unknown as HTMLElement;
      node.focus({preventScroll:true});
      node.scrollIntoView({block:"start",behavior:"instant"});
    }else{
      const scroll=exploreScroll.current;
      const content=scroll?.getInnerViewNode();
      if(content)heading.measureLayout(content,(_x,y)=>scroll?.scrollTo({y:Math.max(0,y-12),animated:!a.reduced}));
      const handle=findNodeHandle(heading);
      if(handle!=null)AccessibilityInfo.setAccessibilityFocus(handle);
    }
  }
  useEffect(()=>{
    if(!waitlistFocus||!waitlistOpen||!exploreFocused)return;
    const target=(waitlistFocus==="offers"?offersHeading:waitlistHeading).current;
    if(!target){setWaitlistFocus(null);return;}
    if(Platform.OS==="web"){
      const element=target as unknown as HTMLElement;
      element.focus({preventScroll:true});element.scrollIntoView({block:"start"});
    }else{
      const scroll=exploreScroll.current;
      const inner=scroll?.getInnerViewNode();
      if(inner)target.measureLayout(inner,(_x,y)=>scroll?.scrollTo({y:Math.max(0,y-12),animated:!a.reduced}));
      const handle=findNodeHandle(target);
      if(handle!=null)AccessibilityInfo.setAccessibilityFocus(handle);
    }
    setWaitlistFocus(null);
  },[a.reduced,exploreFocused,waitlistFocus,waitlistOpen]);
  const bookingNotice=useRef<Text>(null);
  const dateChoicesHeading=useRef<Text>(null);
  const dateChoicesOffset=useRef<number|null>(null);
  const showDateChoices=()=>{
    const heading=dateChoicesHeading.current;
    if(!heading)return;
    if(Platform.OS==="web"){
      const element=heading as unknown as HTMLElement;
      element.focus({preventScroll:true});element.scrollIntoView({block:"start",behavior:"instant"});
    }else if(dateChoicesOffset.current!==null){
      sheetScroll.current?.scrollTo({y:Math.max(0,dateChoicesOffset.current-12),animated:!a.reduced});
      const handle=findNodeHandle(heading);
      if(handle!=null)AccessibilityInfo.setAccessibilityFocus(handle);
    }
  };
  const timesHeading=useRef<Text>(null);
  const selectedTimeButton=useRef<View>(null);
  const withdrawalFocus=useRef<HTMLElement|null>(null);
  const timesOffset=useRef<number|null>(null);
  const showAvailableTimes=()=>{
    const heading=timesHeading.current;
    if(!heading)return;
    if(Platform.OS==="web"){
      const element=heading as unknown as HTMLElement;
      element.focus({preventScroll:true});
      element.scrollIntoView({block:"start"});
    }else if(timesOffset.current!==null){
      sheetScroll.current?.scrollTo({y:Math.max(0,timesOffset.current-12),animated:!a.reduced});
      const handle=findNodeHandle(heading);
      if(handle!=null)AccessibilityInfo.setAccessibilityFocus(handle);
    }
  };
  const [business,setBusiness]=useState<string|null>(null);const [businessInfo,setBusinessInfo]=useState<DiscoveryBusiness|null>(null);const [browseDay,setBrowseDay]=useState("");const [browseDays,setBrowseDays]=useState<string[]>([]);const [detail,setDetail]=useState<Slot[]>([]);const [detailError,setDetailError]=useState("");
  const [service,setService]=useState("");const [professional,setProfessional]=useState("");const [location,setLocation]=useState("");
  const [selectedId,setSelectedId]=useState<string|null>(null);const [timeWithdrawn,setTimeWithdrawn]=useState(false);const [deadlineChoice,setDeadlineChoice]=useState<DeadlineChoice>(null);const [acceptedReview,setAcceptedReview]=useState<string|null>(null);const bookingWrite=useRef(false);const [bookingBusy,setBusy]=useState(false);const [message,setMessage]=useState("");
  const customDeadlineButton=useRef<View>(null);
  const customDeadlineField=useRef<TextInput>(null);
  const focusCustomDeadline=useRef<Element|null>(null);
  useEffect(()=>{
    const from=focusCustomDeadline.current;
    if(!from||Platform.OS!=="web")return;
    focusCustomDeadline.current=null;
    if(!exploreFocused||deadlineChoice?.kind!=="custom"||document.activeElement!==from)return;
    const field=customDeadlineField.current as unknown as HTMLElement|null;
    field?.focus({preventScroll:true});
    field?.scrollIntoView({block:"nearest",behavior:"instant"});
  },[deadlineChoice?.kind,exploreFocused]);
  type Attempt={token:string;slot:Slot;deadline:string;riskAccepted:boolean;key:string;dependentId?:string};
  const [unverified,setUnverified]=useState<Attempt|null>(null);
  const [confirmed,setConfirmed]=useState<{token:string}|null>(null);
  const token=a.session?.access_token;
  const recovery=token&&unverified?.token===token?unverified:null;
  const bookingConfirmed=!!token&&confirmed?.token===token&&!business;
  if(unverified&&unverified.token!==token)setUnverified(null);
  if(confirmed&&confirmed.token!==token)setConfirmed(null);
  const [groupOwner,setGroupOwner]=useState<string|null>(null);
  const [groupWorking,setGroupWorking]=useState<string|null>(null);
  const groupOpen=!!business&&!!token&&groupOwner===token;
  const startGroupButton=useRef<View>(null);
  const groupEntryHeading=useRef<Text>(null);
  const startGroupOrigin=useRef<Element|null>(null);
  useEffect(()=>{
    const origin=startGroupOrigin.current;
    if(!groupOpen||!origin||Platform.OS!=="web")return;
    startGroupOrigin.current=null;
    if(exploreFocused&&!origin.isConnected&&document.activeElement===document.body){
      const heading=groupEntryHeading.current as unknown as HTMLElement|null;
      heading?.focus({preventScroll:true});
      heading?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[exploreFocused,groupOpen]);
  const busy=bookingBusy||(groupOpen&&groupWorking===token);
  const dependents=useDependents(base,business?token:undefined);
  const [attendee,setAttendee]=useState<{token:string;id:string}|null>(null);
  const attendeeRadioNodes=useRef(new Map<string,View>());
  const [attendeeRetryFocused,setAttendeeRetryFocused]=useState<string|null>(null);
  const attendeeRetryScope=JSON.stringify([token,business,selectedId]);
  const attendeeLoading=!dependents.profiles&&!dependents.error;
  const dependentId=token&&attendee?.token===token?attendee.id:undefined;
  const dependentValid=!dependentId||!!dependents.profiles?.some(profile=>profile.id===dependentId);
  const attendeeOptions=[{id:"",name:"Myself"},...(dependents.profiles??[])];
  const attendeeTabStop=dependentValid?dependentId??"":"";
  function moveAttendee(event:{key:string;altKey?:boolean;ctrlKey?:boolean;metaKey?:boolean;
    preventDefault:()=>void},index:number){
    if(!token||busy||event.altKey||event.ctrlKey||event.metaKey)return;
    const direction=event.key==="ArrowRight"||event.key==="ArrowDown"?1:
      event.key==="ArrowLeft"||event.key==="ArrowUp"?-1:0;
    if(!direction)return;
    event.preventDefault();
    const next=attendeeOptions[(index+direction+attendeeOptions.length)%attendeeOptions.length];
    setAttendee({token,id:next.id});
    attendeeRadioNodes.current.get(next.id)?.focus();
  }
  const account=a.session?JSON.stringify([a.session.user_id,a.session.expires_at]):undefined;
  const saved=useSavedBusinesses(base,account,a.session?.access_token);
  const savedHeading=useRef<Text>(null);
  const savedRemoveButtons=useRef(new Map<string,View>());
  const savedRemoveOrigin=useRef<{scope:string;node:HTMLElement}|null>(null);
  useEffect(()=>{
    const origin=savedRemoveOrigin.current;
    if(!origin)return;
    if(!exploreFocused||origin.scope!==account){savedRemoveOrigin.current=null;return;}
    if(saved.rows!==null)return;
    savedRemoveOrigin.current=null;
    if(!origin.node.isConnected&&document.activeElement===document.body){
      const heading=savedHeading.current as unknown as HTMLElement|null;
      heading?.focus({preventScroll:true});
      heading?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[account,exploreFocused,saved.rows]);
  const [savedRetryFocused,setSavedRetryFocused]=useState<string|undefined>();
  const [openingSaved,setOpeningSaved]=useState<string|null>(null);const [savedError,setSavedError]=useState<{account:string|undefined;id:string;timedOut:boolean}|null>(null);
  const savedLookup=useRef<{id:string;controller:AbortController}|null>(null);
  useEffect(()=>{
    setOpeningSaved(null);setSavedError(null);
    return ()=>{
      const pending=savedLookup.current;
      savedLookup.current=null;
      pending?.controller.abort();
    };
  },[account,exploreFocused]);
  const matchingSearch=currentDiscoverySearch(searchResult,searchPath,refreshSequence);
  const visibleCatalog=filtered?(matchingSearch?.rows??[]):a.slots;
  // A narrower catalog can reveal new categories or hide the selected one.
  // Keep the current choice visible until the customer explicitly changes it.
  const categories=Array.from(new Set(["All",...a.slots.map(s=>s.category),
    ...visibleCatalog.map(s=>s.category),category]));
  const categoryCatalog=visibleCatalog.filter(s=>s.available&&(category==="All"||s.category===category));
  const searchQuery=query.toLowerCase();
  const matchesBusiness=(s:Slot)=>`${s.business} ${s.category}`.toLowerCase().includes(searchQuery);
  const groups=orderDiscovery(groupBusinesses(categoryCatalog.filter(matchesBusiness)),discoveryOrder);
  const searchLoading=filtered?Boolean(base&&!matchingSearch):a.loading&&!a.catalogReady;
  const searchFailure=filtered?matchingSearch?.error:a.catalogFailure;
  const noMatch=Boolean((filtered?matchingSearch:a.catalogReady)&&!searchFailure&&!groups.length);
  const rechecking=filtered?searchLoading:a.loading;
  const hiddenByBusinessSearch=noMatch&&!rechecking&&query!==""&&categoryCatalog.length>0;
  const hiddenByCategory=noMatch&&!rechecking&&category!=="All"&&
    visibleCatalog.some(slot=>slot.available&&slot.category!==category&&matchesBusiness(slot));
  const showSearchStatus=(filtered&&!base)||searchLoading||Boolean(searchFailure)||(!filtered&&!a.catalogReady)||noMatch||retryFocused;
  const retryName=filtered?"Retry search":"Retry appointments";
  function clearDiscoveryFinish(){
    clearVisitFinish();setRefreshSequence(n=>n+1);finishField.current?.focus();
  }
  function retryCatalog(){
    if(rechecking)return;
    if(filtered)setRefreshSequence(n=>n+1);
    else void a.refresh();
  }
  const detailPath=business&&browseDay?withServiceFilter(catalogDayPath(business,browseDay),detailQuery)+budgetParam(detailBudget):null;
  const [detailFreshness,setDetailFreshness]=useState<{path:string;rows:Slot[];receivedAt:number}|null>(null);
  const [detailAttempt,setDetailAttempt]=useState(0);
  useEffect(()=>{
    if(!detailPath||!base||!business)return;
    let active:AbortController|undefined;
    let timeout:ReturnType<typeof setTimeout>|undefined;
    const load=()=>{
      active?.abort();
      clearTimeout(timeout);
      const c=new AbortController();
      active=c;
      timeout=setTimeout(()=>c.abort(),12000);
      request<unknown>(base,detailPath,{signal:c.signal}).then(payload=>{
        const rows=readMobileCatalog(payload,{business,day:browseDay,budget:detailBudget});
        if(active===c&&!c.signal.aborted){
          const selectedButton=selectedTimeButton.current as unknown as HTMLElement|null;
          withdrawalFocus.current=Platform.OS==="web"&&selectedButton&&selectedButton===document.activeElement
            ?selectedButton:null;
          setDetail(rows);setDetailError("");
          setDetailFreshness({path:detailPath,rows,receivedAt:Date.now()});
        }
      }).catch(e=>{
        if(active===c){
          setDetail([]);setSelectedId(null);setDeadlineChoice(null);setAcceptedReview(null);setDetailFreshness(null);
          setDetailError(e instanceof InvalidBudgetAvailability?e.message:unreadableAvailability(e)?"Availability could not be read. Try checking this date again.":
            c.signal.aborted?"Availability took too long. Try checking this date again.":errorText(e));
        }
      }).finally(()=>{if(active===c)clearTimeout(timeout);});
    };
    load();
    const timer=setInterval(load,15000);
    return()=>{const previous=active;active=undefined;previous?.abort();clearTimeout(timeout);clearInterval(timer);};
  },[detailPath,business,browseDay,detailAttempt,detailBudget]);
  const [finishDraft,setFinishDraft]=useState("");
  const [finishFilter,setFinishFilter]=useState<{business:string;day:string;clock:string}|null>(null);
  const [finishError,setFinishError]=useState("");
  const finishClock=finishFilter?.business===business&&finishFilter?.day===browseDay?finishFilter?.clock??"":"";
  const finishCutoff=finishClock&&businessInfo?estimatedFinishCutoff(browseDay,finishClock,businessInfo.timezone):null;
  const safeDetail=!detailError&&detailFreshness?.path===detailPath?detail:[];
  const matchingDetail=finishClock?safeDetail.filter(slot=>finishCutoff!==null&&fitsEstimatedFinish(slot,finishCutoff)):safeDetail;
  const locations=availableLocations(safeDetail);const hoursLocation=(location?locations.find(item=>item.value===location):locations.length===1?locations[0]:null);const hoursBranch=hoursLocation&&hoursLocation.value!=="null"?hoursLocation.label:null;const localSlots=slotsAtLocation(safeDetail,location);const services=[...new Map(localSlots.map(s=>[serviceKey(s),s])).entries()];const eligible=choices(localSlots,service,"","");
  const professionalSlots=finishClock?eligible.filter(s=>finishCutoff!==null&&fitsEstimatedFinish(s,finishCutoff)):eligible;
  const professionals=[...new Map(professionalSlots.map(s=>[professionalKey(s),s])).entries()];
  const visible=choices(professionalSlots,"",professional,"");
  const availabilityReady=!!detailFreshness&&detailFreshness.path===detailPath&&!detailError;
  const emptyDate=availabilityReady&&!safeDetail.some(slot=>slot.available);
  const locationUnavailable=availabilityReady&&!emptyDate&&!!location&&!locations.some(option=>option.value===location);
  const serviceUnavailable=availabilityReady&&!locationUnavailable&&!!service&&!services.some(([id])=>id===service);
  const professionalUnavailable=availabilityReady&&!locationUnavailable&&!!professional&&!professionals.some(([id])=>id===professional);

  const selected=visible.find(s=>s.id===selectedId)??null;
  const deadlineResult=selected?localDeadline(selected.starts_at,selected.timezone,deadlineChoice):null;
  const valid=deadlineResult?.ok===true;
  const deadline=deadlineResult?.ok?deadlineResult.value:"";
  const selectedRisk=selected&&valid?riskFor(selected,deadline):"none";
  const needsRiskReview=selectedRisk==="tight"||selectedRisk==="at_risk";
  const riskReview=selected&&valid?appointmentRiskReview(selected,deadline,account,dependentId):null;
  const riskAccepted=riskReview!==null&&riskReview===acceptedReview;
  if(acceptedReview!==null&&!riskAccepted)setAcceptedReview(null);
  useEffect(()=>{
    if(!availabilityReady||!selectedId||selected)return;
    const origin=withdrawalFocus.current;
    withdrawalFocus.current=null;
    if(Platform.OS==="web"&&exploreFocused&&origin&&!origin.isConnected&&document.activeElement===document.body){
      const heading=timesHeading.current as unknown as HTMLElement|null;
      heading?.focus({preventScroll:true});
      heading?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
    setSelectedId(null);setAttendee(null);setAttendeeRetryFocused(null);
    setDeadlineChoice(null);setAcceptedReview(null);setTimeWithdrawn(true);
  },[availabilityReady,exploreFocused,selectedId,selected]);
  const clearChoice=()=>{setTimeWithdrawn(false);setAttendee(null);setAttendeeRetryFocused(null);setSelectedId(null);setDeadlineChoice(null);setAcceptedReview(null);};
  const chooseDeadline=(value:DeadlineChoice)=>{setDeadlineChoice(value);setAcceptedReview(null);};
  const resetSlotForWiderFilter=()=>{
    // A wider search changes the loaded times, not the customer's location, service or professional.
    setDetail([]);setDetailFreshness(null);setDetailError(availabilityLoading);clearChoice();
  };
  const resetFinish=()=>{setFinishDraft("");setFinishFilter(null);setFinishError("");};
  const selectBrowseDay=(day:string)=>{
    if(busy||!day||day===browseDay)return;
    resetFinish();setBrowseDay(day);setDetail([]);setDetailFreshness(null);
    setDetailError(availabilityLoading);clearChoice();
  };
  const closeBusiness=()=>{resetFinish();setBusiness(null);setGroupOwner(null);setGroupWorking(null);};
  function openBusiness(info:DiscoveryBusiness, first?:Slot, filter="", maxPrice:number|null=null, estimateClock=""){
    resetFinish();
    if(first&&estimateClock){
      setFinishDraft(estimateClock);
      setFinishFilter({business:info.id,day:localDate(first.starts_at,info.timezone),clock:estimateClock});
    }
    const today=localDate(new Date().toISOString(),info.timezone);
    setBusiness(info.id);setBusinessInfo(info);setDetailQuery(filter);setDetailBudget(maxPrice);setBrowseDay(first?localDate(first.starts_at,info.timezone):today);
    setBrowseDays(calendarDays(today,366));setDetail([]);setDetailError(availabilityLoading);
    setLocation("");setService("");setProfessional("");clearChoice();setMessage("");setConfirmed(null);
    setGroupOwner(null);setGroupWorking(null);
  }
  async function openSaved(favorite:Favorite){
    if(!exploreFocused||!base||savedLookup.current||!saved.rows?.some(row=>row.id===favorite.id&&row.category!=="unavailable"))return;
    const controller=new AbortController();const lookup={id:favorite.id,controller};savedLookup.current=lookup;setOpeningSaved(favorite.id);setSavedError(null);
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},12000);
    try{
      const [profilePayload,catalogPayload]=await Promise.all([
        request<unknown>(base,businessProfilePath(favorite.id),{signal:controller.signal}),
        request<unknown>(base,firstAvailabilityPath(favorite.id),{signal:controller.signal})
      ]);
      if(!controller.signal.aborted&&savedLookup.current===lookup){
        const profile=readSavedBusiness(profilePayload,favorite.id);
        const rows=readMobileCatalog(catalogPayload,{business:favorite.id,limit:1});
        openBusiness(profile,rows.find(slot=>slot.available));
      }
    }catch{
      if(savedLookup.current===lookup&&(timedOut||!controller.signal.aborted)){
        // A failed profile or catalog request must cancel its companion before a retry.
        controller.abort();
        setSavedError({account,id:favorite.id,timedOut});
      }
    }finally{
      clearTimeout(timer);
      if(savedLookup.current===lookup){savedLookup.current=null;setOpeningSaved(null);}
    }
  }
  function removeSaved(favorite:Favorite){
    if(Platform.OS==="web"&&account){
      const origin=savedRemoveButtons.current.get(favorite.id) as unknown as HTMLElement|null;
      if(origin&&document.activeElement===origin)savedRemoveOrigin.current={scope:account,node:origin};
    }
    if(savedLookup.current?.id===favorite.id){
      savedLookup.current.controller.abort();savedLookup.current=null;setOpeningSaved(null);
    }
    setSavedError(prior=>prior?.id===favorite.id?null:prior);
    void saved.toggle(favorite);
  }
  const pill=(label:string,active:boolean,onPress:()=>void,id:string,visitChoice=false,categoryChoice=false,buttonRef?:React.Ref<View>)=>
    <Pressable key={id} ref={buttonRef} disabled={busy} accessibilityRole="button" accessibilityState={{selected:active,disabled:busy}}
      aria-pressed={visitChoice||categoryChoice?active:undefined} onPress={onPress}
      style={[styles.pill,(visitChoice||categoryChoice)&&styles.visitChoice,{backgroundColor:active?"#6846c4":colors.card,borderColor:active?"#a78bfa":colors.border}]}>
      <Text style={{color:active?"white":colors.text,...((visitChoice||categoryChoice)&&Platform.OS==="web"?{overflowWrap:"anywhere" as const}:{})}}>{label}</Text>
    </Pressable>;
  async function submitBooking(attempt:Attempt,rechecking:boolean){
    if(bookingWrite.current||attempt.token!==token)return;
    bookingWrite.current=true;setBusy(true);setMessage("");
    try{
      await a.book(attempt.slot,attempt.deadline,attempt.riskAccepted,attempt.key,attempt.dependentId,attempt.token);
      setUnverified(null);setConfirmed({token:attempt.token});setRefreshSequence(n=>n+1);
      closeBusiness();clearChoice();
    }catch(e){
      const definitive=e instanceof ApiFailure&&[400,401,403,404,409,422,429].includes(e.status);
      if(rechecking||!definitive){
        setUnverified(attempt);
      }else{
        setMessage(errorText(e));
        if(e.status===404&&attempt.dependentId){setAcceptedReview(null);void dependents.load();}
        if(e.code==="SLOT_UNAVAILABLE")setDetail(old=>old.filter(s=>s.id!==attempt.slot.id));
      }
    }finally{bookingWrite.current=false;setBusy(false);}
  }
  function confirm(){
    if(!selected||!token||!valid||busy||detailError||!dependentValid||recovery||(needsRiskReview&&!riskAccepted))return;
    void submitBooking({token,slot:selected,deadline,riskAccepted,key:uniqueKey(),dependentId},false);
  }
  const revealBookingNotice=()=>{
    const currentNotice=bookingNotice.current;
    if(!currentNotice)return;
    if(Platform.OS==="web"){
      const element=currentNotice as unknown as HTMLElement;
      element.focus({preventScroll:true});
      element.scrollIntoView({block:"nearest",behavior:"instant"});
    }else{
      exploreScroll.current?.scrollTo({y:0,animated:false});
      const handle=findNodeHandle(currentNotice);
      if(handle!=null)AccessibilityInfo.setAccessibilityFocus(handle);
    }
  };
  const recoveryPanel=recovery&&<Panel>
    <Text ref={!business?bookingNotice:undefined} onLayout={!business?revealBookingNotice:undefined} accessibilityRole="alert" {...(!business&&Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={{color:colors.text}}>Booking not confirmed. Retry only the same request, or view My Token first.</Text>
    <Copy muted>{recovery.slot.service} · {recovery.slot.business} · {formatTime(recovery.slot.starts_at,recovery.slot.timezone)}</Copy>
    <Button disabled={bookingBusy} onPress={()=>void submitBooking(recovery,true)}>{bookingBusy?"Checking booking…":"Retry same booking request"}</Button>
    {!business&&<>
      <Copy muted>Checking My Token does not repeat the booking. If the appointment is not listed, the original request may still need checking.</Copy>
      <Button secondary disabled={bookingBusy} onPress={()=>{
        if(bookingWrite.current)return;
        void a.refreshHistory();
        navigation.navigate("My Token");
      }}>Check My Token</Button>
    </>}
  </Panel>;
  return <Screen scrollRef={exploreScroll} masthead={<DiscoveryMasthead reduced={a.reduced}/>} refreshExtra={()=>setRefreshSequence(n=>n+1)}>{bookingConfirmed&&<Panel>
    <Text ref={bookingNotice} onLayout={revealBookingNotice} {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} accessibilityLiveRegion="polite" style={{color:colors.text}}>Appointment confirmed. See My Token for details.</Text>
    <Button onPress={()=>{setConfirmed(null);navigation.navigate("My Token");}}>View My Token</Button>
  </Panel>}{!business&&recoveryPanel}<Field inputRef={searchField} label="Search" value={query} onChange={setQuery} placeholder="Businesses and categories"/><Panel>
      <Text accessibilityRole="header" style={{color:colors.text,fontSize:18,fontWeight:"700"}}>Sort appointments</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Sort appointments" style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
        {([["soonest","Soonest available"],["price","Lowest listed service price"]] as const).map(([value,label])=>{
          const checked=discoveryOrder===value;
          // Pressable on web does not activate a radio's onPress from the keyboard.
          const webKeys=Platform.OS==="web"?{tabIndex:checked?0 as const:-1 as const,
            onKeyDown:(event:{key:string;preventDefault:()=>void;currentTarget:HTMLElement})=>{
              if(event.key===" "||event.key==="Enter"){
                event.preventDefault();setDiscoveryOrder(value);return;
              }
              const next=event.key==="Home"?"soonest":event.key==="End"?"price":
                ["ArrowDown","ArrowUp","ArrowLeft","ArrowRight"].includes(event.key)?(value==="soonest"?"price":"soonest"):null;
              if(!next)return;
              event.preventDefault();
              event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[next==="soonest"?0:1]?.focus();
              setDiscoveryOrder(next);
            }}:{};
          return <Pressable key={value} {...webKeys} accessibilityRole="radio" accessibilityState={{checked}} aria-checked={checked}
            onPress={()=>setDiscoveryOrder(value)}
            style={[styles.pill,{minHeight:44,maxWidth:"100%",justifyContent:"center",backgroundColor:checked?"#6846c4":colors.card,
              borderColor:checked?"#a78bfa":colors.border}]}>
            <Text style={{color:checked?"#fff":colors.text,flexShrink:1}}>{label}</Text>
          </Pressable>;
        })}
      </View>
      <Copy muted>Sorts these results by the service shown on each card. Unlisted prices go last.</Copy>
    </Panel><Panel>{token&&base&&<AppointmentOffers key={token} base={base} token={token} expanded={waitlistOpen}
      headingRef={offersHeading} onOpen={focusHeading=>{setWaitlistOpen(true);if(focusHeading)setWaitlistFocus("offers");}}
      onBooked={()=>{setOfferBookingRevision(n=>n+1);void a.refresh();}}/>}
      <Button secondary expanded={waitlistOpen} onPress={()=>{setWaitlistOpen(!waitlistOpen);setWaitlistFocus(waitlistOpen?null:"entries");}}>{waitlistOpen?"Hide appointment waitlist":"Open appointment waitlist"}</Button>
      {waitlistOpen&&(a.session&&base?<AppointmentWaitlist key={account+":"+offerBookingRevision} base={base} token={a.session.access_token} headingRef={waitlistHeading}/>:
        <><Text ref={waitlistHeading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={{color:colors.text,fontSize:20,fontWeight:"700"}}>Appointment waitlist</Text>
          <Copy muted>Sign in to join or manage the appointment waitlist.</Copy><SignIn/></>)}</Panel><Panel><Copy size={20} weight="700">Search filters</Copy><Field inputRef={serviceField} label="Search by service" value={serviceDraft} onChange={setServiceDraft} placeholder="e.g. haircut" maxLength={SERVICE_SEARCH_MAX_LENGTH} onSubmit={applyService}/><Button onPress={applyService}>Find service</Button>{serviceQuery!==""&&<Button secondary onPress={()=>{setServiceDraft("");setServiceQuery("");setRefreshSequence(n=>n+1);serviceField.current?.focus();}}>Clear service filter</Button>}
    <Field inputRef={areaField} label="Search by area or city" value={localityDraft} onChange={setLocalityDraft}
      placeholder="e.g. Hanamkonda" maxLength={LOCALITY_SEARCH_MAX_LENGTH} onSubmit={applyLocality}/>
    <Button onPress={applyLocality}>Find area</Button>{localityQuery!==""&&<Button secondary onPress={()=>{
      setLocalityDraft("");setLocalityQuery("");setRefreshSequence(n=>n+1);areaField.current?.focus();
    }}>Clear area filter</Button>}
    <Field inputRef={budgetField} label="Maximum service price (₹)" value={budgetDraft} keyboardType="decimal-pad"
      onChange={value=>{setBudgetDraft(value);setBudgetError("");}} placeholder="e.g. 400.25"
      maxLength={10} onSubmit={applyBudget}/>
    <Button onPress={applyBudget}>Apply budget</Button>
    {budget!==null&&<Button secondary onPress={clearBudget}>Clear budget filter</Button>}
    {budgetError&&<Text accessibilityRole="alert" style={{color:colors.text}}>{budgetError}</Text>}
    <Copy muted>Budget filters include only published rupee prices. An unlisted price doesn’t mean free.</Copy>
    <Copy weight="700">Minimum business rating</Copy>
    <View accessibilityRole="radiogroup" accessibilityLabel="Minimum business rating" style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
      {ratingChoices.map((option,index)=>{
        const checked=minimumRating===option.value;
        const webKeys=Platform.OS==="web"?{tabIndex:checked?0 as const:-1 as const,
          onKeyDown:(event:{key:string;preventDefault:()=>void;currentTarget:HTMLElement})=>{
            if(event.key===" "||event.key==="Enter"){
              event.preventDefault();setMinimumRating(option.value);return;
            }
            const count=ratingChoices.length;
            const next=event.key==="Home"?0:event.key==="End"?count-1:
              ["ArrowLeft","ArrowUp"].includes(event.key)?(index+count-1)%count:
              ["ArrowRight","ArrowDown"].includes(event.key)?(index+1)%count:-1;
            if(next<0)return;
            event.preventDefault();
            event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
            setMinimumRating(ratingChoices[next].value);
          }}:{};
        return <Pressable key={option.value} {...webKeys} accessibilityRole="radio" accessibilityState={{checked}} aria-checked={checked}
          onPress={()=>setMinimumRating(option.value)}
          style={[styles.pill,{minHeight:44,maxWidth:"100%",justifyContent:"center",backgroundColor:checked?"#6846c4":colors.card,
            borderColor:checked?"#a78bfa":colors.border}]}>
          <Text style={{color:checked?"#fff":colors.text}}>{option.label}</Text>
        </Pressable>;
      })}
    </View>
    <Copy muted>Uses the average of visible ratings from completed visits.</Copy>
    <Field inputRef={dateField} label="Visit date (YYYY-MM-DD)" value={visitDayDraft} maxLength={10} placeholder="YYYY-MM-DD"
      onChange={v=>{setVisitDayDraft(v);setVisitDayError("");}} onSubmit={applyVisitDay}/>
    <Button onPress={applyVisitDay}>Apply visit date</Button>
    {visitDay&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Applied visit date: {visitDay}</Text>}
    {visitDayDraft.trim()!==visitDay&&<Copy muted>Apply the edited date to update these results.</Copy>}
    {visitDay&&<Button secondary onPress={()=>{setVisitDay("");setVisitDayDraft("");setVisitDayError("");clearVisitFinish();setRefreshSequence(n=>n+1);dateField.current?.focus();}}>Clear visit date</Button>}
    {visitDayError&&<Text accessibilityRole="alert" style={{color:colors.text}}>{visitDayError}</Text>}
    <Copy muted>Search the date in each business’s timezone.</Copy>
    {visitDay&&<>
      <Field inputRef={finishField} label="Estimated finish by across businesses (HH:MM)" value={visitFinishDraft} maxLength={5}
        placeholder="e.g. 14:30" onChange={value=>{setVisitFinishDraft(value);setVisitFinishError("");}} onSubmit={applyVisitFinish}/>
      <Copy muted>Matches the later end of the estimate on {visitDay}, in each business’s timezone. Not a guarantee or a booking deadline.</Copy>
      <Button secondary onPress={applyVisitFinish}>Apply discovery finish-by filter</Button>
      {visitFinish&&<>
        <Copy muted>Looking for appointments estimated to finish by {visitFinish}.</Copy>
        <Button secondary onPress={clearDiscoveryFinish}>Clear discovery finish-by filter</Button>
      </>}
      {visitFinishError&&<Text accessibilityRole="alert" style={{color:colors.text}}>{visitFinishError}</Text>}
    </>}
    </Panel><View accessibilityLabel="Business categories" style={styles.visitChoices}>{categories.map(c=>pill(c,category===c,()=>setCategory(c),c,false,true,c==="All"?allCategories:undefined))}</View>{message&&!business&&<Copy muted>{message}</Copy>}{a.session&&<Panel key={account}><Text ref={savedHeading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
      style={{color:colors.text,fontSize:20,lineHeight:27.6,fontWeight:"700"}}>Saved businesses</Text>{!!saved.error&&<Text accessibilityRole="alert" style={{color:colors.text}}>{saved.error}</Text>}{(!!saved.error||saved.rows?.some(item=>item.category==="unavailable")||savedRetryFocused===token)&&<Pressable accessibilityRole="button" aria-busy={saved.busy}
      onFocus={()=>setSavedRetryFocused(token)} onBlur={()=>setSavedRetryFocused(undefined)} onPress={()=>{if(!saved.busy)void saved.load();}}
      style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}>
      <Copy weight="700">Reload saved businesses</Copy>
    </Pressable>}{saved.rows===null&&!saved.error&&<Copy muted>Loading saved businesses.</Copy>}{saved.rows?.length===0&&<><Copy muted>Save a business from its availability screen.</Copy>
      {groups.length>0&&<Button secondary onPress={showBusinessResults}>Browse business results</Button>}</>}{saved.rows?.map(item=><View key={item.id} style={styles.stack}><Text style={{color:colors.text,fontWeight:"600",...(Platform.OS==="web"?{overflowWrap:"anywhere" as const}:{})}}>{item.name}</Text>{item.category==="unavailable"?<Copy muted>Availability is not listed for this saved business.</Copy>:
      <Button secondary wrapLabel busy={openingSaved===item.id} disabled={openingSaved!==null&&openingSaved!==item.id||saved.busy} onPress={()=>void openSaved(item)}>View availability for {item.name}</Button>}<Button secondary wrapLabel disabled={saved.busy} buttonRef={node=>{
        if(node)savedRemoveButtons.current.set(item.id,node);else savedRemoveButtons.current.delete(item.id);
      }} onPress={()=>removeSaved(item)}>Remove {item.name} from saved</Button>{openingSaved===item.id&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking available appointments.</Text>}{savedError?.account===account&&savedError?.id===item.id&&!saved.error&&<Text accessibilityRole="alert" style={{color:colors.text}}>{savedError.timedOut
      ?"Availability check timed out. Use View availability to try again."
      :"Could not open this business. Try again."}</Text>}</View>)}</Panel>}
    {groups.length>0&&<Text ref={businessResultsHeading} accessibilityRole="header"
      {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
      style={{color:colors.text,fontSize:22,lineHeight:30.36,fontWeight:"700"}}>Business results</Text>}
    {showSearchStatus&&<Panel>
      {filtered&&!base?<Copy muted>{availabilityNotConnected}</Copy>
        :rechecking?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>{filtered?"Finding matching appointments.":"Loading appointments."}</Text>
        :searchFailure?<Text accessibilityRole="alert" style={{color:colors.text}}>{searchFailure}</Text>
        :noMatch?<><Copy>No available appointments found.</Copy><Copy muted>{hiddenByBusinessSearch
          ?"There are results for your filters outside this business search."
          :"Check again or adjust your search filters."}</Copy></>:null}
      {base&&(searchFailure||noMatch||retryFocused)&&<Pressable accessibilityRole="button" aria-busy={rechecking}
        accessibilityState={{disabled:rechecking}} onFocus={()=>setRetryFocused(true)} onBlur={()=>setRetryFocused(false)}
        onPress={retryCatalog} style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}>
        <Copy weight="700">{retryName}</Copy>
      </Pressable>}
      {hiddenByBusinessSearch&&<Button secondary onPress={()=>{
        setQuery("");searchField.current?.focus();
      }}>Clear business search</Button>}
      {hiddenByCategory&&<Button secondary onPress={()=>{setCategory("All");allCategories.current?.focus();}}>Show all categories</Button>}
      {noMatch&&visitFinish&&matchingSearch?.rows.length===0&&<Button secondary onPress={clearDiscoveryFinish}>Clear only finish-by filter</Button>}
      {noMatch&&filtered&&<Button secondary onPress={()=>{clearFilters();serviceField.current?.focus();}}>Clear advanced filters</Button>}
    </Panel>}{groups.map(group=>{const s=group[0];const price=s.price_currency==="INR"?listedPrice(s.price_minor):null;return <Panel key={s.tenant_id}><CategoryArtwork category={s.category}/><Copy size={22} weight="700">{s.business}</Copy><Copy muted>{serviceQuery?"Next available service: "+s.service:"Explore services, specialists and dates"}</Copy><Copy>{s.service} · {price?"Listed price "+price:"Price not listed"}</Copy><Copy>{visitFinish?"Matching start: ":"Next: "}{formatTime(s.starts_at,s.timezone)}</Copy>{visitFinish&&<Copy muted>With buffer: {formatTime(s.upper_finish,s.timezone)}</Copy>}<Button disabled={openingSaved!==null} onPress={()=>openBusiness({id:s.tenant_id,name:s.business,category:s.category,timezone:s.timezone},s,serviceQuery,budget,visitFinish)}>Explore availability</Button></Panel>;})}
  <Modal visible={business!==null} transparent
    {...(Platform.OS==="web"?{"aria-label":businessInfo?.name?"Appointment availability for "+businessInfo.name:"Appointment availability"}:{})}
    animationType={a.reduced?"none":"slide"} onRequestClose={()=>{if(!busy)closeBusiness();}}><View style={styles.backdrop}><SafeAreaView edges={["bottom"]} style={[styles.sheet,{backgroundColor:colors.card}]}><ScrollView ref={sheetScroll} contentContainerStyle={{gap:14,padding:20}} keyboardShouldPersistTaps="handled"><View style={styles.handle}/><Button secondary disabled={busy} onPress={closeBusiness}>Close</Button><PremiumHeading compact eyebrow="Your visit / availability" title={businessInfo?.name??"Choose a time"}/>{businessInfo&&<CategoryArtwork category={businessInfo.category}/>}{business&&<TestBusinessGallery key={business} base={base} businessId={business}/>}{business&&<BusinessOpeningHours key={business} base={base} businessId={business}/>}
  {a.session&&businessInfo&&<>{saved.rows&&<Button secondary disabled={busy} onPress={()=>void saved.toggle(businessInfo)}>{saved.rows.some(row=>row.id===businessInfo.id)?"Remove from saved businesses":"Save business"}</Button>}{saved.error&&<Copy muted>{saved.error} Close this view to reload from Explore.</Copy>}</>}<Copy muted>Up to 100 intervals per selected date · {businessInfo?.timezone??"Business timezone"}</Copy>{detailQuery!==""&&<><Copy muted>Showing services matching {detailQuery}</Copy><Button secondary disabled={busy} onPress={()=>{setDetailQuery("");resetSlotForWiderFilter();}}>Show all services here</Button></>}{detailBudget!==null&&<><Copy muted>Maximum listed price: {listedPrice(detailBudget)}</Copy>
    <Button secondary disabled={busy} onPress={()=>{setDetailBudget(null);resetSlotForWiderFilter();}}>Clear budget here</Button>
  </>}<View style={{gap:4}} onLayout={event=>{dateChoicesOffset.current=event.nativeEvent.layout.y;}}>
    <Text ref={dateChoicesHeading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
      style={{color:colors.text,fontSize:15,fontWeight:"700"}}>Select your visit date</Text>
    <Text accessibilityLiveRegion="polite" style={{color:colors.text}}>{browseDay}</Text></View><View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}><Button secondary disabled={busy||browseDays.indexOf(browseDay)<=0} onPress={()=>selectBrowseDay(browseDays[browseDays.indexOf(browseDay)-1])}>Previous</Button><Button secondary disabled={busy||browseDays.indexOf(browseDay)>=browseDays.length-1} onPress={()=>selectBrowseDay(browseDays[browseDays.indexOf(browseDay)+1])}>Next</Button></View><ScrollView horizontal contentContainerStyle={{gap:8}}>{browseDays.slice(Math.max(0,browseDays.indexOf(browseDay)-2),Math.max(0,browseDays.indexOf(browseDay)-2)+14).map(d=>pill(new Date(d+"T12:00:00Z").toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"}),browseDay===d,()=>selectBrowseDay(d),`date-${d}`,true))}</ScrollView>{detailError===availabilityLoading?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>{detailError}</Text>:
    detailError?<Text accessibilityRole="alert" style={{color:colors.text}}>{detailError}</Text>:null}
  <Button secondary disabled={busy} busy={detailError===availabilityLoading} onPress={()=>{
    setDetail([]);setDetailFreshness(null);setSelectedId(null);setDeadlineChoice(null);setAcceptedReview(null);
    setDetailError(availabilityLoading);setDetailAttempt(value=>value+1);
  }}>Check this date again</Button>
  <Field label="Show times estimated to finish by (HH:MM)" value={finishDraft}
    onChange={v=>{setFinishDraft(v);setFinishError("");}} maxLength={5} placeholder="14:30"/>
  <Copy muted>Uses the later end of the estimate in {businessInfo?.timezone}. Not a guarantee or booking deadline.</Copy>
  <Button secondary disabled={busy} onPress={()=>{
    const clock=finishDraft.trim();
    if(!clock){resetFinish();clearChoice();return;}
    if(!business||!businessInfo||!localClockPattern.test(clock)||estimatedFinishCutoff(browseDay,clock,businessInfo.timezone)===null){
      setFinishError("Choose a valid, unambiguous local time in HH:MM.");return;
    }
    setFinishFilter({business,day:browseDay,clock});setFinishError("");clearChoice();
  }}>Apply finish-by filter</Button>
  {finishClock&&<><Copy muted>Finish-by filter: {finishClock}</Copy>
    <Button secondary disabled={busy} onPress={()=>{resetFinish();clearChoice();}}>Clear finish-by filter</Button>
  </>}
  {finishError&&<Text accessibilityRole="alert" style={{color:colors.text}}>{finishError}</Text>}
  {finishClock&&!detailError&&!matchingDetail.length&&<Copy muted>No loaded times meet this finish estimate.</Copy>}
  {(locations.length>1||location)&&<><Copy weight="700">Appointment location</Copy><View style={styles.visitChoices}>{pill("All locations",!location,()=>{if(!location)return;setLocation("");clearChoice();},"all-locations",true)}{locations.map(option=>pill(option.label,location===option.value,()=>{if(location===option.value)return;setLocation(option.value);clearChoice();},option.value,true))}</View></>}
  {locationUnavailable&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>
    Your selected location has no available times on this date. Choose another location or select All locations.
  </Text>}
  {business&&hoursBranch&&<BusinessOpeningHours key={JSON.stringify([business,hoursBranch])} base={base} businessId={business} branchName={hoursBranch}
    onSeeTimes={!busy&&!detailError&&visible.length>0?showAvailableTimes:undefined}/>}
  <Copy weight="700">01 / Choose a service</Copy><View style={styles.visitChoices}>{(services.length>0||!!service)&&
    pill("Any service",!service,()=>{if(!service)return;setService("");clearChoice();},"any-service",true)}{services.map(([id,s])=>{
    const price=s.price_currency==="INR"?listedPrice(s.price_minor):null;
    return pill(`${s.service} · ${s.duration_min} min`+(price?" · Listed price "+price:" · Price not listed"),service===id,()=>{setService(id);setProfessional("");clearChoice();},id,true);
  })}</View>
  {serviceUnavailable&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Your selected service has no available times at this location. Choose another location or select Any service.</Text>}
  {business&&businessInfo&&<ProfessionalDiscovery key={JSON.stringify([business,browseDay,detailPath,location,service,finishClock])}
    rows={professionalSlots}
    tenant={business} timezone={businessInfo.timezone} day={browseDay} disabled={busy||!!detailError||detailFreshness?.path!==detailPath}
    receivedAt={!detailError&&detailFreshness?.path===detailPath&&detailFreshness?.rows===detail?detailFreshness.receivedAt:0}
    onSelect={id=>{
      if(busy||detailError||!detailFreshness||detailFreshness.rows!==detail||detailFreshness.path!==detailPath||
        !publicProfessionalSummaries(professionalSlots,
          business,browseDay,businessInfo.timezone,detailFreshness.receivedAt,Date.now()).some(item=>item.id===id))return false;
      setProfessional(id);clearChoice();showAvailableTimes();return true;
    }}/>}
  <Copy weight="700">02 / Choose a professional</Copy>
  {!serviceUnavailable&&professionalUnavailable&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Your selected professional has no matching times. Choose Any available or another professional to see other times.</Text>}
  <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>{pill("Any available",!professional,()=>{setProfessional("");clearChoice();},"any")}{professionals.map(([id,s])=><Pressable key={id} disabled={busy} accessibilityRole="button" accessibilityState={{selected:professional===id,disabled:busy}} aria-pressed={professional===id} onPress={()=>{setProfessional(id);clearChoice();}} style={[styles.professional,{borderColor:professional===id?colors.primary:colors.border,backgroundColor:colors.card}]}><View style={styles.avatar}><Text style={{color:"#fff",fontWeight:"700"}}>{initials(s.professional)}</Text></View><Copy weight="600">{s.professional}</Copy><Copy muted size={12}>{s.specialty}</Copy></Pressable>)}</View>
  <Text ref={timesHeading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
    onLayout={event=>{timesOffset.current=event.nativeEvent.layout.y;}}
    style={{color:colors.text,fontSize:15,fontWeight:"700",lineHeight:21}}>03 / Choose your time</Text><View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>{visible.map(s=>pill(`${new Date(s.starts_at).toLocaleTimeString("en-IN",{timeZone:s.timezone,hour:"numeric",minute:"2-digit"})} · ${s.professional} · ${s.service}${s.branch_name ? " · " + s.branch_name : ""}${finishClock ? " · Estimated finish by " + formatTime(s.upper_finish,s.timezone) : ""}`,selectedId===s.id,()=>{clearChoice();setSelectedId(s.id);},s.id,true,false,selectedId===s.id?selectedTimeButton:undefined))}</View>{emptyDate?<Panel>
    <Text accessibilityLiveRegion="polite" style={{color:colors.text}}>No available times for this date with the current search.</Text>
    <Button secondary disabled={busy} onPress={showDateChoices}>Back to visit dates</Button>
  </Panel>:availabilityReady&&!visible.length&&!locationUnavailable&&!professionalUnavailable&&!serviceUnavailable&&<Copy muted>No matching available time. Try another selection.</Copy>}
  {availabilityReady&&timeWithdrawn&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Your selected time is no longer available. Select a new time to continue.</Text>}
  {base&&token&&!groupOpen&&!recovery&&<Button secondary disabled={busy} buttonRef={startGroupButton} onPress={()=>{
    startGroupOrigin.current=Platform.OS==="web"&&document.activeElement===(startGroupButton.current as unknown as Element)
      ?document.activeElement:null;
    setGroupOwner(token);
  }}>Start group booking</Button>}
  {!recovery&&selected&&<Panel><Copy weight="700" size={21}>{groupOpen?"Selected appointment":"Your reservation"}</Copy><Copy>{selected.service} · {selected.professional}</Copy>{selected.branch_name&&<Copy>{selected.branch_name}</Copy>}<Copy>Start {formatTime(selected.starts_at,selected.timezone)}</Copy><Copy>Estimated finish {formatTime(selected.estimated_finish,selected.timezone)}</Copy>{token&&<View style={styles.stack}><Copy weight="700">Who is this appointment for?</Copy>
  <View accessibilityRole="radiogroup" accessibilityLabel="Appointment attendee" style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
  {attendeeOptions.map((profile,index)=><Pressable key={profile.id} accessibilityRole="radio"
    {...(Platform.OS==="web"?{
      ref:(node:View|null)=>{if(node)attendeeRadioNodes.current.set(profile.id,node);else attendeeRadioNodes.current.delete(profile.id);},
      tabIndex:!busy&&profile.id===attendeeTabStop?0:-1,
      onKeyDown:(event:Parameters<typeof moveAttendee>[0])=>moveAttendee(event,index),
    }:{})}
    accessibilityLabel={profile.name} aria-checked={(dependentId??"")===profile.id} accessibilityState={{checked:(dependentId??"")===profile.id,disabled:busy}} disabled={busy}
    onPress={()=>setAttendee({token,id:profile.id})}
    style={[styles.button,{maxWidth:"100%",flexShrink:1,borderColor:(dependentId??"")===profile.id?colors.primary:colors.border}]}>
    <Text style={{color:colors.text,fontSize:15,lineHeight:20.7,maxWidth:"100%",
      ...(Platform.OS==="web"?{overflowWrap:"anywhere" as const}:{})}}>{(dependentId??"")===profile.id?"✓ ":""}{profile.name}</Text>
  </Pressable>)}</View>
  {!!dependents.error&&<Text accessibilityRole="alert" style={{color:colors.text}}>{dependents.error}</Text>}
  {attendeeLoading&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking attendee profiles.</Text>}
  {(!!dependents.error||attendeeRetryFocused===attendeeRetryScope)&&<Pressable
    accessibilityRole="button" aria-busy={attendeeLoading}
    onFocus={()=>setAttendeeRetryFocused(attendeeRetryScope)} onBlur={()=>setAttendeeRetryFocused(null)}
    onPress={()=>{if(!busy&&dependents.error)void dependents.load();}}
    style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}>
    <Copy weight="700">Retry profiles</Copy>
  </Pressable>}
  {dependents.profiles&&!dependentValid&&<>
    <Text accessibilityRole="alert" style={{color:colors.text}}>That profile is unavailable. Choose yourself or an active profile.</Text>
    {Platform.OS==="web"&&<Button secondary disabled={busy} onPress={()=>{
      // Return to the radio group without changing the attendee or booking.
      const first=attendeeRadioNodes.current.get("") as unknown as HTMLElement|null;
      first?.focus({preventScroll:true});
      first?.scrollIntoView({block:"nearest",behavior:"instant"});
    }}>Choose another attendee</Button>}
  </>}
  {dependents.profiles?.length===0&&<Copy muted>Add a dependent in Profile if you want to book for someone else.</Copy>}
  </View>}{!groupOpen&&<><Copy weight="700">Need to finish by a certain time?</Copy>
    <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
      {pill("Flexible",deadlineChoice===null,()=>chooseDeadline(null),"deadline-flexible")}
      {([30,60,120] as const).map(minutes=>pill(`+${minutes} min`,deadlineChoice?.kind==="relative"&&deadlineChoice.minutes===minutes,
        ()=>chooseDeadline({kind:"relative",minutes}),`deadline-${minutes}`))}
      {pill("Set a finish-by time",deadlineChoice?.kind==="custom",()=>{
        if(deadlineChoice?.kind==="custom")return;
        if(Platform.OS==="web"&&document.activeElement===(customDeadlineButton.current as unknown as Element|null))
          focusCustomDeadline.current=document.activeElement;
        chooseDeadline({kind:"custom",clock:"",nextDay:false});
      },"deadline-custom",false,false,customDeadlineButton)}
    </View>
    {deadlineChoice?.kind==="custom"&&<>
      <Copy muted>Use the business’s local time ({selected.timezone}).</Copy>
      <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
        {pill("Appointment day",!deadlineChoice.nextDay,()=>chooseDeadline({...deadlineChoice,nextDay:false}),"deadline-same-day")}
        {pill("Next day",deadlineChoice.nextDay,()=>chooseDeadline({...deadlineChoice,nextDay:true}),"deadline-next-day")}
      </View>
      <Field inputRef={customDeadlineField} label="Finish-by time (HH:MM)" value={deadlineChoice.clock} maxLength={5} placeholder="14:30"
        onChange={clock=>chooseDeadline({...deadlineChoice,clock})}/>
    </>}
    {deadlineResult&&!deadlineResult.ok&&(deadlineChoice?.kind!=="custom"||deadlineChoice.clock.trim()!=="")&&
      <Text accessibilityRole="alert" style={{color:colors.text}}>{deadlineResult.message}</Text>}
    {deadline&&<Copy muted>Finish-by preference: {formatTime(deadline,selected.timezone)}. Estimates aren’t guarantees.</Copy>}
    {selectedRisk!=="none"&&<Copy muted>Deadline {selectedRisk.replaceAll("_"," ")} · estimate only</Copy>}{["at_risk","tight"].includes(selectedRisk)&&<Button secondary disabled={busy} onPress={()=>setAcceptedReview(value=>value===riskReview?null:riskReview)}>{riskAccepted?"Risk accepted — undo":"Accept estimated deadline risk"}</Button>}{!a.session?<SignIn/>:<Button disabled={busy||!valid||!dependentValid||!!detailError||(needsRiskReview&&!riskAccepted)} onPress={()=>void confirm()}>{busy?"Confirming…":"Confirm appointment"}</Button>}</>}</Panel>}
  {groupOpen&&token&&<GroupBooking key={token+":"+business} base={base} token={token} dependents={dependents.profiles} entryHeadingRef={groupEntryHeading}
    candidate={selected&&dependentValid&&!detailError?{slot:selected,dependentId}:undefined}
    onWorking={working=>setGroupWorking(working?token:null)} onExpired={()=>a.expire(token)}
    onBooked={()=>{setRefreshSequence(value=>value+1);void a.refresh();}} onDone={closeBusiness}/>}
  {recoveryPanel}{message&&<Text accessibilityRole="alert" style={{color:colors.text}}>{message}</Text>}</ScrollView></SafeAreaView></View></Modal></Screen>;
}
function MyToken({navigation,route}:BottomTabScreenProps<AppTabs,"My Token">){
  const {session}=useApp();
  const clearActiveBookingTarget=useCallback(()=>navigation.setParams({activeBookingTarget:undefined}),[navigation]);
  const clearProposalHandoff=useCallback(()=>navigation.setParams({proposalHandoff:undefined}),[navigation]);
  return <MyTokenContent key={session?.access_token??"signed-out"} activeBookingTarget={route.params?.activeBookingTarget}
    proposalHandoff={route.params?.proposalHandoff} onProposalOpened={clearProposalHandoff}
    onActiveBookingOpened={clearActiveBookingTarget}
    onBrowse={()=>navigation.navigate("Explore",{businessQuery:"",discoveryRequest:Date.now(),openOffers:false})}/>;
}
function MyTokenContent({onBrowse,activeBookingTarget,onActiveBookingOpened,proposalHandoff,onProposalOpened}:{
  onBrowse:()=>void;activeBookingTarget?:string;onActiveBookingOpened:()=>void;
  proposalHandoff?:boolean;onProposalOpened:()=>void;
}){
  const a=useApp();const {colors:appointmentColors}=useTheme();const focused=useIsFocused();const token=a.session?.access_token;
  const [confirm,setConfirm]=useState<{id:string;version:number}|null>(null);
  const referencePrefix=useId();
  const referencePositions=new Map(a.bookings.map((booking,index)=>[booking.id,index]));
  const appointmentScroll=useRef<ScrollView>(null);
  const activeBookingHeading=useRef<Text>(null);
  const handoffMessage=useRef<Text>(null);
  const [activeBookingMissing,setActiveBookingMissing]=useState(false);
  const [cancelling,setCancelling]=useState(false);
  const [cancelIssue,setCancelIssue]=useState<{text:string;at:Booking[]}|null>(null);
  const cancelRequest=useRef<AbortController|null>(null);
  const appointmentRefresh=useRef<View>(null);
  const confirmButton=useRef<View>(null);
  const focusedCancelReview=useRef<{id:string;node:Element}|null>(null);
  const serviceStartedStatus=useRef<Text>(null);
  const cancellationResult=useRef<Text>(null);
  const resultFocus=useRef<Element|null>(null);
  const cancelFocus=useRef<{id:string;target:"keep"|"cancel";from:Element}|null>(null);
  const refreshFocus=useRef<Element|null>(null);
  useEffect(()=>()=>{const request=cancelRequest.current;cancelRequest.current=null;request?.abort();},[]);
  const {expire}=a;
  const expireGroupSession=useCallback(()=>{if(token)expire(token);},[expire,token]);
  const [change,setChange]=useState<{booking:Booking;token:string}|null>(null);
  const [notice,setNotice]=useState<{token:string;text:string}|null>(null);
  const [asOf,setAsOf]=useState(Date.now);
  useEffect(()=>{const timer=setInterval(()=>setAsOf(Date.now()),20000);return()=>clearInterval(timer);},[]);
  const actionsReady=a.historyReady&&!a.historyFailed&&!a.historyRefreshing;
  useEffect(()=>{
    if(!focused||!activeBookingTarget)return;
    if(!token){onActiveBookingOpened();return;}
    if(!actionsReady)return;
    const target=activeBookingHeading.current;
    if(!target){setActiveBookingMissing(true);onActiveBookingOpened();return;}
    setActiveBookingMissing(false);
    if(Platform.OS==="web"){
      const node=target as unknown as HTMLElement;
      node.focus({preventScroll:true});node.scrollIntoView({block:"start"});
    }else{
      const scroll=appointmentScroll.current;
      const scrollContent=scroll?.getInnerViewNode();
      if(scrollContent)target.measureLayout(scrollContent,(_x,y)=>scroll?.scrollTo({y:Math.max(0,y-12),animated:!a.reduced}));
      const handle=findNodeHandle(target);
      if(handle!=null)AccessibilityInfo.setAccessibilityFocus(handle);
    }
    onActiveBookingOpened();
  },[a.reduced,actionsReady,activeBookingTarget,focused,onActiveBookingOpened,token]);
  useEffect(()=>{
    if(activeBookingMissing&&Platform.OS==="web")handoffMessage.current?.focus();
  },[activeBookingMissing]);
  const [cancelLocks,setCancelLocks]=useState<GroupCancellationLocks>({});
  const lockedMembers=new Set(Object.values(cancelLocks).flatMap(lock=>lock.members.map(member=>member.id)));
  const onCancelPhase=useCallback((receipt:GroupBookingReceipt,phase:GroupCancellationPhase|undefined)=>{
    setCancelLocks(previous=>{
      if(phase)return {...previous,[receipt.id]:{phase,members:receipt.items.map(({id,version})=>({id,version}))}};
      if(!previous[receipt.id])return previous;
      const next={...previous};delete next[receipt.id];return next;
    });
  },[]);
  const freshHistory=useRef<Booking[]|null>(null);
  useEffect(()=>{freshHistory.current=actionsReady?a.bookings:null;},[actionsReady,a.bookings]);
  const onReceipts=useCallback((rows:GroupBookingReceipt[])=>{
    const history=freshHistory.current;
    setCancelLocks(previous=>mergeCancellationReceiptReads(previous,rows,history));
  },[]);
  const cancelReady=actionsReady&&(!cancelIssue||cancelIssue.at!==a.bookings);
  const activeCancel=focused&&actionsReady&&confirm&&!lockedMembers.has(confirm.id)&&a.bookings.some(row=>row.id===confirm.id
    &&row.version===confirm.version&&["confirmed","checked_in"].includes(row.status))?confirm:null;
  useEffect(()=>{
    if(!confirm||activeCancel)return;
    const origin=focusedCancelReview.current;
    if(Platform.OS==="web"&&focused&&token&&actionsReady&&!cancelling&&origin?.id===confirm.id&&
      !origin.node.isConnected&&document.activeElement===document.body){
      if(serviceStartedStatus.current)serviceStartedStatus.current.focus();
      else{
        const cancelled=a.bookings.find(row=>row.id===confirm.id&&row.status==="cancelled"&&row.version>confirm.version);
        if(cancelled){
          resultFocus.current=origin.node;
          setNotice({token,text:`Appointment ${tokenLabel(cancelled.token_number)} is now cancelled. Find it in past appointments.`});
        }
      }
    }
    focusedCancelReview.current=null;
    setConfirm(null);
  },[a.bookings,actionsReady,activeCancel,cancelling,confirm,focused,token]);
  useEffect(()=>{
    if(Platform.OS!=="web"||!activeCancel)return;
    const relinquish=(event:Event)=>{
      if((event.type==="pointerdown"||event.target!==document.body)&&
        focusedCancelReview.current?.node&&!focusedCancelReview.current.node.contains(event.target as Node|null)){
        focusedCancelReview.current=null;
      }
    };
    document.addEventListener("focusin",relinquish);
    document.addEventListener("pointerdown",relinquish);
    return ()=>{
      document.removeEventListener("focusin",relinquish);
      document.removeEventListener("pointerdown",relinquish);
    };
  },[activeCancel]);
  function moveCancelReview(booking:Booking,open:boolean){
    if(cancelling||!cancelReady||lockedMembers.has(booking.id))return;
    const from=Platform.OS==="web"?document.activeElement:null;
    cancelFocus.current=from?.getAttribute("role")==="button"||from?.tagName==="BUTTON"
      ?{id:booking.id,target:open?"keep":"cancel",from}:null;
    if(open)setCancelIssue(null);
    setConfirm(open?{id:booking.id,version:booking.version}:null);
  }
  function followCancelFocus(id:string,target:"keep"|"cancel",node:View|null){
    const next=cancelFocus.current;
    if(Platform.OS!=="web"||!node||next?.id!==id||next.target!==target)return;
    cancelFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===next.from){
      node.focus();
      if(target==="keep"&&document.activeElement===(node as unknown as HTMLElement)){
        focusedCancelReview.current={id,node:document.activeElement};
      }
    }
  }
  useEffect(()=>{
    const from=refreshFocus.current;
    if(!focused||!cancelIssue||!from||Platform.OS!=="web")return;
    refreshFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===from)appointmentRefresh.current?.focus();
  },[focused,cancelIssue]);
  useEffect(()=>{
    const from=resultFocus.current;
    if(!notice||!from||Platform.OS!=="web")return;
    resultFocus.current=null;
    if(focused&&(document.activeElement===from||
      document.activeElement===document.body&&!from.isConnected)){
      const result=cancellationResult.current as unknown as HTMLElement|null;
      result?.focus({preventScroll:true});
      result?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[focused,notice]);
  async function confirmCancel(booking:Booking){
    if(!token||!cancelReady||cancelRequest.current||activeCancel?.id!==booking.id||activeCancel.version!==booking.version)return;
    const from=Platform.OS==="web"&&document.activeElement===(confirmButton.current as unknown as Element)
      ?document.activeElement:null;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    cancelRequest.current=controller;
    setCancelling(true);
    setCancelIssue(null);
    setNotice(null);
    try{
      await a.cancel(booking,token,controller.signal);
      if(controller.signal.aborted)throw new Error("Cancellation timed out.");
      if(cancelRequest.current===controller){
        resultFocus.current=from;
        setConfirm(null);
        setNotice({token,text:`Appointment ${tokenLabel(booking.token_number)} cancelled.`});
      }
    }catch(cause){
      if(cancelRequest.current!==controller)return;
      if(cause instanceof ApiFailure&&cause.status===401){a.expire(token);return;}
      if(Platform.OS==="web"&&document.activeElement===(confirmButton.current as unknown as Element))
        refreshFocus.current=document.activeElement;
      setConfirm(null);
      setCancelIssue({at:a.bookings,text:cause instanceof ApiFailure&&cause.status===409
        ?"This appointment changed. Refresh your appointments and review its current status."
        :"Could not verify the cancellation. Refresh your appointments before trying again."});
    }finally{
      clearTimeout(timer);
      if(cancelRequest.current===controller){cancelRequest.current=null;setCancelling(false);}
    }
  }
  const reviewedBooking=change&&actionsReady&&!lockedMembers.has(change.booking.id)?a.bookings.find(b=>b.id===change.booking.id&&b.version===change.booking.version&&canReschedule(b,asOf)):undefined;
  const activeChange=change&&reviewedBooking&&change.token===token?change:null;
  useEffect(()=>{if(change&&!activeChange)setChange(null);},[change,activeChange]);
  const groupRevision=JSON.stringify(a.bookings.map(row=>[row.id,row.version,row.status] as const)
    .sort(([left],[right])=>left<right?-1:left>right?1:0));
  return <Screen privateHistory scrollRef={appointmentScroll} heading="Your appointments" kicker="My bookings" detail="Find your visit details, check in, or manage a booking.">
  <Copy muted>Have a walk-in ticket? Open the status link on your ticket. This tab shows booked appointments.</Copy>
  {activeBookingMissing&&<Text ref={handoffMessage} accessibilityLiveRegion="polite" style={{color:appointmentColors.text}} {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}>That appointment is no longer in your active list. Check your appointments below.</Text>}
  {notice&&notice.token===a.session?.access_token&&<Text ref={cancellationResult} accessibilityLiveRegion="polite"
    {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={{color:appointmentColors.text}}>{notice.text}</Text>}
  {base&&token&&<GroupReceipts key={"group-receipts:"+token} base={base} token={token} focused={focused}
    revision={groupRevision} cancelLocks={cancelLocks} onCancelPhase={onCancelPhase} onReceipts={onReceipts} onExpired={expireGroupSession} onChanged={()=>void a.refresh()}/>}
  {base&&a.session&&<RescheduleProposals key={"reschedule-proposals:"+a.session.access_token} base={base} token={a.session.access_token}
    handoff={proposalHandoff} onHandoffOpened={onProposalOpened} bookings={a.bookings} blockedBookings={lockedMembers} onExpired={()=>a.expire(a.session?.access_token??"")} onChanged={(id,next)=>a.moved(id,next,a.session?.access_token??"")}/>}
  {activeChange&&<RescheduleBooking key={activeChange.booking.id} booking={activeChange.booking} base={base}
    token={activeChange.token} reduced={a.reduced} onClose={()=>setChange(null)} onExpired={()=>a.expire(activeChange.token)}
    onChanged={next=>{a.moved(activeChange.booking.id,next,activeChange.token);setNotice({token:activeChange.token,text:"Appointment changed. Your new reference is "+tokenLabel(next.token_number)+"."});setChange(null);}}/>}{!a.session?<SignIn/>:<>{cancelIssue&&<Panel><Text accessibilityRole="alert"><Copy>{cancelIssue.text}</Copy></Text></Panel>}<AppointmentHistory bookings={a.bookings} now={asOf} ready={a.historyReady} failed={a.historyFailed} loading={a.historyRefreshing} refreshRef={appointmentRefresh} browseAction={<Button onPress={onBrowse}>Find an appointment</Button>} onRefresh={()=>void a.refreshHistory()} renderBooking={b=>{const qrMode=appointmentQrMode(b,asOf);const unlocked=!lockedMembers.has(b.id);
    const referenceLabelId=Platform.OS==="web"?referencePrefix+"-booking-reference-"+referencePositions.get(b.id):undefined;
    return <Panel key={b.id}><View style={styles.tokenHeader}><Copy muted size={12}>{appointmentStatus(b.status).toUpperCase()}</Copy><View style={styles.tokenBadge}><Text nativeID={referenceLabelId} style={styles.tokenBadgeText}>{tokenLabel(b.token_number)}</Text></View></View><Text ref={activeBookingTarget===b.id&&["confirmed","checked_in","serving"].includes(b.status)?activeBookingHeading:undefined}
    accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
    style={{fontSize:23,lineHeight:31,fontWeight:"700",color:appointmentColors.text}}>{b.slot.service}</Text>{b.dependent&&<Copy>Booked for {b.dependent.name}</Copy>}<Copy>{b.slot.business} · {b.slot.professional}</Copy>
  {actionsReady&&focused&&unlocked&&b.status==="confirmed"&&(!base||!qrMode)&&
    <Text style={{color:appointmentColors.text,fontSize:15,lineHeight:20.7,fontWeight:"600",userSelect:"text"}}>
      No check-in QR is available here for this appointment. Show reference {tokenLabel(b.token_number)} to reception for help.
    </Text>}
  {actionsReady&&focused&&(b.status==="checked_in"||b.status==="serving")&&<Text accessibilityLiveRegion="polite"
    ref={b.status==="serving"&&confirm?.id===b.id?serviceStartedStatus:undefined}
    {...(Platform.OS==="web"&&b.status==="serving"?{tabIndex:-1 as const}:{})}>
    <Copy weight="600">{b.status==="checked_in"
      ?"Reception has checked you in. Wait for staff to call you."
      :"Staff have started your appointment."}</Copy>
  </Text>}
  {b.slot.branch_name&&<Copy>{b.slot.branch_name}</Copy>}<Copy>Original appointment {safeAppointmentTime(b.slot.starts_at,b.slot.timezone)??"Time unavailable"} · {b.slot.timezone}</Copy>{b.ahead!=null&&<Copy weight="600">{b.ahead} earlier active reservations</Copy>}{finishLabel(b)!==""&&<Copy>{finishLabel(b)}</Copy>}{deadlineLabel(b)&&<Copy muted>Finish by {safeAppointmentTime(b.deadline,b.slot.timezone)??"Time unavailable"} · {deadlineLabel(b)}</Copy>}{base&&focused&&token&&actionsReady&&unlocked&&qrMode&&<AppointmentCheckIn key={token+":"+b.id+":"+b.version+":"+qrMode} bookingId={b.id} token={token} base={base} mode={qrMode} referenceLabelId={referenceLabelId} startsAt={b.slot.starts_at} timezone={b.slot.timezone} onExpired={()=>a.expire(token)} onRefreshStatus={()=>{
    if(Platform.OS==="web")appointmentRefresh.current?.focus();
    void a.refreshHistory();
  }}/>}{base&&a.session&&actionsReady&&unlocked&&canReschedule(b,asOf)&&<Button secondary onPress={()=>{const token=a.session?.access_token;if(token&&canReschedule(b,Date.now()))setChange({booking:b,token});}}>Change appointment time</Button>}
  {base&&focused&&token&&actionsReady&&b.status==="completed"&&<VisitRating key={b.id+":"+b.version} bookingId={b.id} token={token} base={base}/>}
  {!unlocked&&<Copy muted>Changes paused until the group cancellation is verified.</Copy>}
  {actionsReady&&unlocked&&["confirmed","checked_in"].includes(b.status)&&(activeCancel?.id===b.id
    ?<Panel><Copy size={18} weight="700">Cancel this visit?</Copy>
      <Copy>{b.slot.service} · {tokenLabel(b.token_number)}</Copy>
      <Copy muted>{safeAppointmentTime(b.slot.starts_at,b.slot.timezone)??"Time unavailable"} · {b.slot.timezone}</Copy>
      {b.dependent&&<Copy>Booked for {b.dependent.name}</Copy>}
      <Copy muted>This only cancels this appointment. Other appointments in a group are unchanged.</Copy>
      <Button secondary disabled={cancelling} buttonRef={node=>followCancelFocus(b.id,"keep",node)}
        onFocus={()=>{if(Platform.OS==="web"&&document.activeElement)focusedCancelReview.current={id:b.id,node:document.activeElement};}} onPress={()=>moveCancelReview(b,false)}>Keep appointment</Button>
      <Button secondary busy={cancelling} disabled={!cancelReady} buttonRef={confirmButton}
        onFocus={()=>{if(Platform.OS==="web"&&document.activeElement)focusedCancelReview.current={id:b.id,node:document.activeElement};}} onPress={()=>void confirmCancel(b)}>{cancelling?"Cancelling…":"Confirm cancellation"}</Button>
    </Panel>
    :<Button secondary disabled={cancelling||!cancelReady} buttonRef={node=>followCancelFocus(b.id,"cancel",node)} onPress={()=>moveCancelReview(b,true)}>Cancel booking</Button>)}</Panel>;}}/></>}</Screen>}
function NotificationDeadlineWarnings({openBooking}:{openBooking:(bookingId:string)=>void}){
  const a=useApp();
  const {colors}=useTheme();
  const focused=useIsFocused();
  const warningOrigin=useRef<Element|null>(null);
  const noWarnings=useRef<Text>(null);
  const risky=a.session&&a.historyReady&&!a.historyFailed&&!a.historyRefreshing
    ?a.bookings.filter(b=>["confirmed","checked_in","serving"].includes(b.status)&&["tight","at_risk"].includes(b.risk))
    :[];
  const state=!a.session?"signed-out":a.historyRefreshing?"checking":a.historyFailed?"failed":!a.historyReady?"checking":"ready";
  const verifiedEmpty=state==="ready"&&risky.length===0;
  useEffect(()=>{
    const origin=warningOrigin.current;
    if(!focused||state!=="ready"){warningOrigin.current=null;return;}
    if(Platform.OS==="web"&&origin&&!origin.isConnected){
      warningOrigin.current=null;
      if(verifiedEmpty&&document.activeElement===document.body){
        const status=noWarnings.current as unknown as HTMLElement|null;
        status?.focus({preventScroll:true});
        status?.scrollIntoView({block:"nearest",behavior:"instant"});
      }
    }
  },[a.bookings,focused,state,verifiedEmpty]);
  return <Panel>
    <Text accessibilityRole="header" style={{color:colors.text,fontSize:20,fontWeight:"700"}}>Deadline warnings</Text>
    {state==="signed-out"?<Copy>Sign in to check deadline warnings.</Copy>
      :state==="failed"?<Text accessibilityRole="alert" style={{color:colors.text}}>Could not check deadline warnings.</Text>
      :state==="checking"?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking deadline warnings.</Text>
      :verifiedEmpty?<Text ref={noWarnings} accessibilityLiveRegion="polite"
        {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
        style={{color:colors.text}}>No active deadline warnings.</Text>:risky.map(b=>{
        const finishBy=safeAppointmentTime(b.deadline,b.slot.timezone);
        return <View key={b.id} style={{gap:6}}>
          <Copy weight="700">{b.risk==="tight"?"Deadline is tight":"Deadline may be at risk"}</Copy>
          <Copy>{b.slot.service} · {b.slot.business}</Copy>
          <Copy>{finishBy?"Finish-by preference: "+finishBy+" · "+b.slot.timezone:"Finish-by preference unavailable"}</Copy>
          <Copy muted>{finishLabel(b)}</Copy>
          <Button secondary
            onFocus={()=>{if(Platform.OS==="web")warningOrigin.current=document.activeElement;}}
            onBlur={()=>{if(warningOrigin.current?.isConnected)warningOrigin.current=null;}}
            onPress={()=>openBooking(b.id)}>View appointment {tokenLabel(b.token_number)}</Button>
        </View>;
      })}
    {a.session&&<Pressable accessibilityRole="button" accessibilityLabel="Check deadline warnings"
      accessibilityState={{busy:a.historyRefreshing,disabled:a.historyRefreshing}}
      aria-busy={a.historyRefreshing} aria-disabled={a.historyRefreshing}
      style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}
      onPress={()=>{if(!a.historyRefreshing)void a.refreshHistory();}}>
      <Text style={{color:colors.text,fontWeight:"600",textAlign:"center"}}>Check deadline warnings</Text>
    </Pressable>}
  </Panel>;
}

function Notifications({navigation}:BottomTabScreenProps<AppTabs,"Notifications">){
  const a=useApp();
  const {colors}=useTheme();
  const token=a.session?.access_token;
  const signInButton=useRef<View>(null);
  const proposalButton=useRef<View>(null);
  const openSignIn=()=>{
    const origin=signInButton.current as unknown as HTMLElement|null;
    const focusSignIn=Platform.OS==="web"&&!!origin&&document.activeElement===origin;
    if(focusSignIn)origin?.blur();
    navigation.navigate("Profile",{focusSignIn});
  };
  return <Screen heading="Updates" kicker="Appointment monitoring" detail="Find time changes, waitlist offers, and alerts about upcoming visits.">
    {!token?<Panel>
      <Text accessibilityRole="header" style={{color:colors.text,fontSize:20,fontWeight:"700"}}>Your private updates</Text>
      {a.restoreState==="checking"?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking your sign-in…</Text>
        :a.restoreState==="retry"?<>
          <Copy>We couldn’t check your saved sign-in. Your updates are hidden until it’s verified.</Copy>
          <Button onPress={()=>a.restoreSession()}>Check sign-in again</Button>
        </>:<>
          <Copy>Sign in to check deadline warnings.</Copy>
          <Copy muted>Time changes and waitlist offers are also available after you sign in.</Copy>
          <Button buttonRef={signInButton} onPress={openSignIn}>Go to sign in</Button>
        </>}
    </Panel>:<>
      {base&&<AppointmentOffers key={token} base={base} token={token}
        expanded={false} onOpen={()=>navigation.navigate("Explore",{openOffers:true})}/>}
      {base&&<ProposalUpdate key={"proposal-update:"+token} base={base} token={token}
        onReviewSignIn={focusSignIn=>navigation.navigate("Profile",{focusSignIn})}>{expiresAt=>
        <Panel><Copy weight="700">A business proposed a new time</Copy>
          <Copy>Your current appointment is still booked. Review the proposed time in My Token.</Copy>
          <Copy size={14}>Latest proposal expiry: {new Intl.DateTimeFormat("en-IN",{year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"shortOffset"}).format(expiresAt)}. Other proposals may expire sooner.</Copy>
          <Button buttonRef={proposalButton} onPress={()=>{
            if(Date.now()>=expiresAt)return;
            const origin=proposalButton.current as unknown as HTMLElement|null;
            if(Platform.OS==="web"&&document.activeElement===origin)origin?.blur();
            navigation.navigate("My Token",{proposalHandoff:true});
          }}>Review appointment change</Button>
        </Panel>}</ProposalUpdate>}
      <NotificationDeadlineWarnings openBooking={activeBookingTarget=>navigation.navigate("My Token",{activeBookingTarget})}/>
      {base&&<PushPreference key={"mobile-push:"+token} base={base} token={token}/>}
      <Copy muted>In-app estimates refresh while the app is open.</Copy>
    </>}
  </Screen>;
}
function ProfileDependents({token}:{token:string}){
  const {colors}=useTheme();
  const a=useApp();
  const focused=useIsFocused();
  const {profiles,error,load}=useDependents(base,token);
  const [name,setName]=useState("");
  const [authorizedName,setAuthorizedName]=useState<string|null>(null);
  const cleanName=name.trim();
  const authority=!!cleanName&&authorizedName===cleanName;
  const [archiving,setArchiving]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [retryFocused,setRetryFocused]=useState(false);
  const [manualReload,setManualReload]=useState(false);
  const loadingProfiles=!error&&!profiles;
  const write=useRef<AbortController|null>(null);
  const keepButton=useRef<View>(null);
  const archiveSubmit=useRef<View>(null);
  const archiveResult=useRef<Text>(null);
  const addSubmit=useRef<View>(null);
  const addResult=useRef<Text>(null);
  const addOrigin=useRef<Element|null>(null);
  const archiveOrigin=useRef<Element|null>(null);
  const [archiveOutcome,setArchiveOutcome]=useState<"confirmed"|"unverified"|null>(null);
  const archiveButtons=useRef(new Map<string,View>());
  const returnFocus=useRef("");
  useEffect(()=>{
    if(!focused){
      returnFocus.current="";
      archiveOrigin.current=null;
      addOrigin.current=null;
      setArchiving("");
      return;
    }
    if(Platform.OS!=="web")return;
    if(archiving)keepButton.current?.focus();
    else if(returnFocus.current){
      archiveButtons.current.get(returnFocus.current)?.focus();
      returnFocus.current="";
    }
  },[archiving,focused]);
  useEffect(()=>{
    if(!archiveOutcome||!message||!focused||Platform.OS!=="web")return;
    const from=archiveOrigin.current;
    archiveOrigin.current=null;
    if(from&&(document.activeElement===from||document.activeElement===document.body))
      archiveResult.current?.focus();
  },[archiveOutcome,message,focused]);
  useEffect(()=>{
    const from=addOrigin.current;
    if(!message||!focused||!from||Platform.OS!=="web")return;
    addOrigin.current=null;
    if(document.activeElement===from||(!from.isConnected&&document.activeElement===document.body)){
      const status=addResult.current as unknown as HTMLElement|null;
      status?.focus({preventScroll:true});
      status?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[message,focused]);
  const changeName=(value:string)=>{
    if(busy)return;
    if(value.trim()!==cleanName)setAuthorizedName(null);
    setName(value);
  };
  const toggleAuthority=()=>{
    if(!busy&&cleanName)setAuthorizedName(value=>value===cleanName?null:cleanName);
  };
  // React Native Web Pressable does not activate checkbox roles from the keyboard.
  const authorityKeys=Platform.OS==="web"?{
    onKeyDown:(event:{key:string;repeat?:boolean;preventDefault:()=>void})=>{
      if(event.key!==" ")return;
      event.preventDefault();
      if(!event.repeat)toggleAuthority();
    },
  }:{};
  useEffect(()=>()=>write.current?.abort(),[]);
  function rememberAddFocus(){
    if(Platform.OS==="web"&&document.activeElement===(addSubmit.current as unknown as Element|null))
      addOrigin.current=document.activeElement;
  }
  function clearSubmittedAdd(){
    rememberAddFocus();
    setName("");setAuthorizedName(null);
  }
  async function update(id?:string){
    if(!focused||write.current||!profiles||(id?(archiving!==id||!profiles.some(profile=>profile.id===id)):!authority||!name.trim()))return;
    const controller=new AbortController();
    write.current=controller;
    archiveOrigin.current=id&&Platform.OS==="web"&&document.activeElement===(archiveSubmit.current as unknown as Element)
      ?document.activeElement:null;
    setBusy(true);setMessage("");setArchiveOutcome(null);
    try{
      if(id)await archiveDependent(base,token,id,controller.signal);
      else {
        const created=await createDependent(base,token,name,controller.signal);
        if(profiles.some(profile=>profile.id.toLowerCase()===created.id.toLowerCase())){
          throw new Error("Could not confirm a new profile.");
        }
      }
      if(controller.signal.aborted)return;
      if(!id)clearSubmittedAdd();
      setArchiving("");
      setMessage(id?"Profile archived. Existing appointments stay booked.":"Dependent profile added.");
      if(id)setArchiveOutcome("confirmed");
      await load();
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){a.expire(token);return;}
      if(!(e instanceof ApiFailure)||e.status>=500||e.status===408){
        setArchiving("");
        if(!id)clearSubmittedAdd();
        setMessage("The change was not confirmed. Check the profile list before making it again.");
        if(id)setArchiveOutcome("unverified");
        await load();
      }else{
        // A definite rejection leaves the draft intact. Bring its explanation
        // into view only if the user is still on the Add control.
        if(!id)rememberAddFocus();
        setMessage(errorText(e));
      }
    }finally{
      if(write.current===controller)write.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  const keepProfile=()=>{
    if(!focused||!archiving||busy||write.current)return;
    returnFocus.current=archiving;
    setArchiving("");
  };
  const archiveReviewKey=(event:{key:string;preventDefault:()=>void;stopPropagation:()=>void})=>{
    if(event.key!=="Escape"||!focused||!archiving||busy||write.current)return;
    event.preventDefault();event.stopPropagation();keepProfile();
  };
  const nameWrap=Platform.OS==="web"?{overflowWrap:"anywhere" as const}:{};
  return <Panel>
    <Text accessibilityRole="header" style={{color:colors.text,fontSize:22,lineHeight:30.36,fontWeight:"700"}}>
      Dependent profiles
    </Text>
    <Copy muted>Add someone you have permission to book for. Use a name only, without contact or medical information.</Copy>
    {!!message&&(archiveOutcome?<View style={[styles.stack,{borderWidth:1,borderColor:colors.border,borderRadius:14,padding:12}]}>
      <Text ref={archiveResult} accessibilityRole="header" accessibilityLiveRegion="polite" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
        style={{color:colors.text,fontSize:16,fontWeight:"700"}}>{archiveOutcome==="confirmed"?"Archive confirmed":"Archive not confirmed"}</Text>
      <Copy>{message}</Copy>
    </View>:<Text ref={addResult} accessibilityLiveRegion="polite"
      {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={{color:colors.text}}>{message}</Text>)}
    <View>
      <Text accessibilityLiveRegion="polite" style={{color:colors.text,fontSize:15,lineHeight:20.7}}>
        {error?"":!profiles?"Loading dependent profiles.":profiles.length===0?"No active dependent profiles.":
          profiles.length===1?"1 active dependent profile.":profiles.length+" active dependent profiles."}
      </Text>
      {!!error&&<Text accessibilityRole="alert" style={{color:colors.text}}>Dependent profiles are unavailable.</Text>}
    </View>
    {(!!error||!!profiles||retryFocused||manualReload)&&<Pressable accessibilityRole="button" aria-busy={loadingProfiles}
      accessibilityState={{disabled:busy||loadingProfiles}}
      onFocus={()=>setRetryFocused(!!error)} onBlur={()=>setRetryFocused(false)}
      onPress={()=>{
        if(!focused||busy||loadingProfiles)return;
        setArchiving("");
        setManualReload(true);
        void load().finally(()=>setManualReload(false));
      }}
      style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}>
      <Copy weight="700">{error||retryFocused?"Retry profiles":"Refresh profiles"}</Copy>
    </Pressable>}
    {profiles&&<>
      {profiles.map(profile=><View key={profile.id} style={styles.stack}
        {...(Platform.OS==="web"&&focused&&archiving===profile.id?{onKeyDown:archiveReviewKey}:{})}>
        <Text style={{color:colors.text,fontSize:15,lineHeight:20.7,fontWeight:"700",...nameWrap}}>{profile.name}</Text>
        {focused&&archiving===profile.id?<><Text style={{color:colors.text,fontSize:15,lineHeight:20.7,...nameWrap}}>Archive {profile.name}? Existing appointments stay booked.</Text>
          <Button buttonRef={keepButton} secondary disabled={busy} onPress={keepProfile}>Keep profile</Button>
          <Button buttonRef={archiveSubmit} busy={busy} onPress={()=>void update(profile.id)}>{busy?"Archiving profile…":"Confirm archive"}</Button></>:
          <Button buttonRef={element=>{if(element)archiveButtons.current.set(profile.id,element);else archiveButtons.current.delete(profile.id);}} secondary wrapLabel disabled={busy} onPress={()=>setArchiving(profile.id)}>Archive {profile.name}</Button>}
      </View>)}
      <Field label="Dependent name" value={name} onChange={changeName} maxLength={80}/>
      <Copy muted>Confirm permission for the name above. Changing the name clears this confirmation.</Copy>
      <Pressable {...authorityKeys} accessibilityRole="checkbox" aria-checked={authority} accessibilityLabel="I confirm I have permission to book appointments for this person." accessibilityState={{checked:authority,disabled:busy||!cleanName}} disabled={busy||!cleanName}
        onPress={toggleAuthority} style={[styles.button,{borderColor:authority?colors.primary:colors.border}]}>
        <Copy>{authority?"✓ ":""}I confirm I have permission to book appointments for this person.</Copy>
      </Pressable>
      <Button buttonRef={addSubmit} busy={busy&&!archiving} disabled={(busy&&!!archiving)||!authority||!name.trim()} onPress={()=>void update()}>Add dependent</Button>
    </>}
  </Panel>;
}
function Profile({navigation,route}:BottomTabScreenProps<AppTabs,"Profile">){
  const a=useApp();const focused=useIsFocused();const token=a.session?.access_token;
  const consumeSignInFocus=useCallback(()=>navigation.setParams({focusSignIn:undefined}),[navigation]);
  const {colors}=useTheme();
  const [sessionRecovery,setSessionRecovery]=useState<{restoreFocus:boolean}|null>(null);
  useEffect(()=>{if(token)setSessionRecovery(null);},[token]);
  return <Screen heading="Your account" kicker="Profile" detail="Manage your sign-in, devices, and people you book for.">
    {!token&&sessionRecovery&&<Text accessibilityRole="alert" style={{color:colors.text}}>
      Your sign-in ended. Sign in again to review active sessions.
    </Text>}
    <SignIn focusVerifiedSignIn focusEmailAfterExpiry={!token&&!!sessionRecovery?.restoreFocus}
      focusEmailOnEntry={!!route.params?.focusSignIn} onEmailEntryHandled={consumeSignInFocus}/>
    {base&&token&&<AccountSessions key={"account-sessions:"+token} base={base} token={token} focused={focused}
      onExpired={restoreFocus=>{setSessionRecovery({restoreFocus});a.expire(token);}}/>}
    {base&&token&&<ProfileDependents key={token} token={token}/>}
    <Copy muted>{Platform.OS==="web"?"Browser sessions are held in memory.":nativeVault.enabled?"Native devices use secure storage when available.":"This sign-in is held in memory. An approved HTTPS API is required for secure persistence."}</Copy>
  </Screen>;
}
function NavIcon({name,color}:{name:keyof AppTabs;color:string}){const circle={width:16,height:16,borderColor:color,borderWidth:2,borderRadius:8};if(name==="Explore")return <View style={{width:25,height:24,alignItems:"center",justifyContent:"center"}}><View style={circle}/><View style={{position:"absolute",bottom:1,right:2,width:8,height:2,backgroundColor:color,transform:[{rotate:"45deg"}]}}/></View>;if(name==="Home")return <View style={{width:24,height:24,alignItems:"center",justifyContent:"center"}}><View style={{width:14,height:14,borderLeftWidth:2,borderTopWidth:2,borderColor:color,transform:[{rotate:"45deg"}],position:"absolute",top:3}}/><View style={{width:16,height:11,borderWidth:2,borderTopWidth:0,borderColor:color,position:"absolute",bottom:2}}/></View>;if(name==="Profile")return <View style={{width:24,height:24,alignItems:"center",justifyContent:"center",gap:2}}><View style={{...circle,width:9,height:9}}/><View style={{width:17,height:9,borderWidth:2,borderColor:color,borderTopLeftRadius:10,borderTopRightRadius:10}}/></View>;if(name==="Notifications")return <View style={{width:24,height:24,alignItems:"center",justifyContent:"center",gap:2}}><View style={{width:15,height:14,borderWidth:2,borderColor:color,borderTopLeftRadius:9,borderTopRightRadius:9}}/><View style={{width:5,height:3,borderRadius:2,backgroundColor:color}}/></View>;return <View style={{width:20,height:14,borderWidth:2,borderColor:color,borderRadius:3,justifyContent:"center",alignItems:"center"}}><View style={{width:2,height:8,backgroundColor:color}}/></View>}
function AppNavigator({isDark}:{isDark:boolean}){
  const {bottom}=useSafeAreaInsets();
  const {fontScale}=useWindowDimensions();
  const scaledHeight=Platform.OS==="web"?60:Math.max(60,34+Math.ceil(16*fontScale*(fontScale>1.7?3:fontScale>1?2:1)));
  const palette=isDark?dark:light;
  const baseTheme=isDark?DarkTheme:DefaultTheme;
  const theme={...baseTheme,colors:{...baseTheme.colors,background:palette.background,border:palette.border,
    card:palette.surface,primary:palette.primary,text:palette.text}};

  return <><StatusBar style={isDark?"light":"dark"}/><Store><NavigationContainer theme={theme}>
    <Tab.Navigator screenOptions={({route})=>({
      headerShown:false,
      animation:"none",
      tabBarLabelPosition:"below-icon",
      tabBarStyle:{height:scaledHeight+bottom,paddingTop:2,paddingBottom:bottom+2,backgroundColor:palette.surface,
        borderTopWidth:1,borderTopColor:palette.border,borderTopLeftRadius:22,borderTopRightRadius:22,elevation:8},
      tabBarActiveBackgroundColor:isDark?"#221a38":"#efe9fb",
      tabBarItemStyle:{flex:route.name==="My Token"?1.2:1,borderRadius:15},
      tabBarInactiveTintColor:palette.muted,
      tabBarAccessibilityLabel:route.name,
      tabBarLabel:({color})=><Text nativeID={"wf-tab-label-"+route.name.toLowerCase().replace(" ","-")}
        style={{color,fontWeight:"600",textAlign:"center",maxWidth:"100%",
          ...Platform.select({web:{},default:{fontSize:12}})}}>
        {route.name==="Notifications"?"Updates":route.name}
      </Text>,
      tabBarIcon:({color})=><NavIcon name={route.name} color={color}/>,
    })}>
      <Tab.Screen name="Home" component={Home}/>
      <Tab.Screen name="Explore" component={Explore}/>
      <Tab.Screen name="My Token" component={MyToken}/>
      <Tab.Screen name="Notifications" component={Notifications}/>
      <Tab.Screen name="Profile" component={Profile}/>
    </Tab.Navigator>
  </NavigationContainer><BrandIntro/></Store></>;
}

export default function App(){
  const isDark=useColorScheme()!=="light";
  return <SafeAreaProvider style={{backgroundColor:(isDark?dark:light).background}}>
    <AppNavigator isDark={isDark}/>
  </SafeAreaProvider>;
}

const styles=StyleSheet.create({screen:{padding:20,paddingBottom:32,gap:20,width:"100%",maxWidth:860,alignSelf:"center"},stack:{gap:6},panel:{padding:16,borderWidth:1,borderRadius:24,gap:14},button:{minHeight:48,borderWidth:1,borderRadius:13,padding:12,alignItems:"center",justifyContent:"center"},input:{minHeight:48,padding:12,borderWidth:1,borderRadius:12},pill:{paddingVertical:10,paddingHorizontal:16,borderWidth:1,borderRadius:20},visitChoices:{flexDirection:"row",flexWrap:"wrap",gap:8},visitChoice:{minWidth:44,minHeight:44,maxWidth:"100%",flexShrink:1,justifyContent:"center"},art:{height:184,borderRadius:16,overflow:"hidden",justifyContent:"flex-end",backgroundColor:"#211733"},artLabel:{alignSelf:"flex-start",margin:10,paddingHorizontal:10,paddingVertical:6,borderRadius:12,backgroundColor:"#151321dd"},tokenHeader:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8},tokenBadge:{paddingVertical:7,paddingHorizontal:12,borderRadius:12,backgroundColor:"#6846c4"},tokenBadgeText:{color:"#fff",fontWeight:"700",letterSpacing:1},discoverCard:{flexBasis:246,flexGrow:1,flexShrink:1,minWidth:0,maxWidth:"100%",padding:12,borderWidth:1,borderRadius:20,gap:8},professional:{flexBasis:148,flexGrow:1,flexShrink:1,minWidth:44,minHeight:44,maxWidth:"100%",padding:12,borderWidth:1,borderRadius:16,gap:7},avatar:{width:40,height:40,borderRadius:20,alignItems:"center",justifyContent:"center",backgroundColor:"#6846c4"},backdrop:{flex:1,backgroundColor:"#0008",justifyContent:"flex-end"},sheet:{maxHeight:"92%",borderTopLeftRadius:24,borderTopRightRadius:24},handle:{height:4,width:38,borderRadius:3,alignSelf:"center",backgroundColor:"#88839a"}});
