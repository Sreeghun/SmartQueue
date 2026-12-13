import {useTheme} from "@react-navigation/native";
import {useEffect,useRef,useState} from "react";
import {Platform,Pressable,Text,View} from "react-native";
import {ApiFailure,request} from "../../packages/schedule-client/index";
import type {GroupBookingReceipt} from "../../packages/schedule-client/index";
import type {GroupCancellationPhase} from "./lib/group-cancellation-lock";
import {matchesGroupCancellationReceipt} from "./lib/group-cancellation-receipt";
import {groupCancellationInput,groupCancellationPath} from "../../packages/schedule-client/group-cancellation";

const cancellationDeadlineMs=12_000;
const unconfirmedCancellation="We couldn’t verify that every appointment was cancelled. Retry the same cancellation or close this review and check your receipt.";

export function GroupCancellation({group,base,token,onCancelled,onExpired,visible,phase,onPhase}:{
  group:GroupBookingReceipt;base:string;token:string;onCancelled:()=>void;onExpired:()=>void;
  visible:boolean;phase:GroupCancellationPhase|undefined;onPhase:(phase:GroupCancellationPhase|undefined)=>void;
}){
  const {colors}=useTheme();
  const [clock]=useState(Date.now);
  const [confirming,setConfirming]=useState(false);
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [error,setError]=useState("");
  const [retrying,setRetrying]=useState(false);
  const uncertain=phase==="uncertain"||retrying;
  const running=useRef<AbortController|null>(null);
  const nextFocus=useRef<{target:"keep"|"cancel";from:Element}|null>(null);
  const onPhaseRef=useRef(onPhase);
  useEffect(()=>{onPhaseRef.current=onPhase;},[onPhase]);
  useEffect(()=>{
    if(visible)return;
    // Closing the receipt drops this local review, not a cancellation already sent.
    nextFocus.current=null;
    setConfirming(false);
  },[visible]);
  useEffect(()=>()=>{
    if(!running.current)return;
    running.current.abort();
    running.current=null;
    onPhaseRef.current("uncertain");
  },[]);
  function moveReview(open:boolean){
    const from=Platform.OS==="web"?document.activeElement:null;
    nextFocus.current=from?.getAttribute("role")==="button"||from?.tagName==="BUTTON"
      ?{target:open?"keep":"cancel",from}:null;
    if(open&&!uncertain)setError("");
    setConfirming(open);
  }
  function followFocus(target:"keep"|"cancel",node:View|null){
    const next=nextFocus.current;
    if(Platform.OS!=="web"||!node||next?.target!==target)return;
    nextFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===next.from)node.focus();
  }
  if(!visible||(!done&&!groupCancellationInput(group,clock)))return null;

  async function submit(){
    if(running.current||done)return;
    const body=groupCancellationInput(group,Date.now());
    if(!body){setError("A booking is no longer eligible. Refresh the group before trying again.");return;}
    const controller=new AbortController();
    running.current=controller;
    setRetrying(uncertain);onPhase("pending");setBusy(true);setError("");
    const timer=setTimeout(()=>{
      if(running.current!==controller)return;
      running.current=null;
      controller.abort();
      setBusy(false);
      onPhaseRef.current("uncertain");
      setError(unconfirmedCancellation);
    },cancellationDeadlineMs);
    try{
      const receipt=await request<unknown>(base,groupCancellationPath(group.id),{method:"POST",body,token,signal:controller.signal});
      if(controller.signal.aborted)return;
      if(!matchesGroupCancellationReceipt(receipt,group.id,body))throw new Error("Receipt not confirmed.");
      setRetrying(false);onPhase("verified");setConfirming(false);setDone(true);onCancelled();
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401)onExpired();
      else if(cause instanceof ApiFailure&&cause.status<500&&![408,429].includes(cause.status)){
        onPhase(uncertain||cause.status===409?"uncertain":undefined);
        setError(cause.message);
      }else{
        onPhase("uncertain");
        setError(unconfirmedCancellation);
      }
    }finally{
      clearTimeout(timer);
      if(running.current===controller){
        running.current=null;
        if(!controller.signal.aborted)setBusy(false);
      }
    }
  }

  const button=(text:string,action:()=>void,target?:"keep"|"cancel")=><Pressable
    ref={target?node=>followFocus(target,node):undefined} accessibilityRole="button" accessibilityState={{disabled:busy}}
    disabled={busy} onPress={action} style={{minHeight:44,borderColor:colors.border,borderWidth:1,
      borderRadius:14,padding:12,opacity:busy?0.5:1}}>
    <Text style={{color:colors.text,fontWeight:"600"}}>{text}</Text>
  </Pressable>;
  const ink={color:colors.text};
  return <View style={{gap:8}}>
    {done||phase==="verified"?<Text accessibilityLiveRegion="polite" style={ink}>All appointments in this group were cancelled.</Text>
      :confirming?<><Text style={ink}>Cancel all {group.items.length} appointments? This releases every time in the group.</Text>
        {button(uncertain?"Close cancellation review":"Keep appointments",()=>moveReview(false),"keep")}
        {button(busy?"Cancelling…":uncertain?"Retry same cancellation":"Confirm group cancellation",()=>void submit())}
      </>:button(uncertain?"Review unconfirmed cancellation":"Cancel entire group",()=>moveReview(true),"cancel")}
    {(error!==""||uncertain)&&<Text accessibilityRole="alert" style={ink}>{error||unconfirmedCancellation}</Text>}
  </View>;
}
