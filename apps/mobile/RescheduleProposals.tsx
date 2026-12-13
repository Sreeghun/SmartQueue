import {useIsFocused,useTheme} from "@react-navigation/native";
import {useEffect,useRef,useState} from "react";
import {Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {ApiFailure,request,tokenLabel} from "../../packages/schedule-client/index";
import type {Booking} from "../../packages/schedule-client/index";
import {deadlineRisk,formatProposalTime,proposalDecision,proposalPath,proposalPending,proposalReviewKey,readCustomerProposals,readProposalAcceptanceReceipt,sameProposalIdentity} from "./lib/reschedule-proposals";
import type {Proposal,ProposalSlot} from "./lib/reschedule-proposals";

type Props={base:string;token:string;bookings:Booking[];blockedBookings:ReadonlySet<string>;handoff?:boolean;onHandoffOpened?:()=>void;onExpired:()=>void;onChanged:(id:string,booking:Booking)=>void};
type Attempt={proposal:Proposal;key:string;risk:boolean};
const proposalReadDeadline=10000;
const labels={pending:"Awaiting your decision",accepted:"Accepted",declined:"Declined",expired:"Expired",superseded:"Booking changed"};
const slotTime=(slot:ProposalSlot)=>formatProposalTime(slot.starts_at,slot.timezone)+" · "+slot.professional+(slot.branch_name?" · "+slot.branch_name:"");

function Action({label,onPress,disabled,primary=false,checked,buttonRef,busy=false}:{label:string;onPress:()=>void;disabled:boolean;primary?:boolean;checked?:boolean;buttonRef?:(node:View|null)=>void;busy?:boolean}){
  const {colors}=useTheme();
  // React Native Web does not activate a Pressable with role=checkbox from the keyboard.
  const webKeys=Platform.OS==="web"&&checked!==undefined?{
    onKeyDown:(event:{key:string;repeat?:boolean;preventDefault:()=>void})=>{
      if(event.key!==" ")return;
      event.preventDefault();
      if(!disabled&&!busy&&!event.repeat)onPress();
    },
  }:{};
  return <Pressable ref={buttonRef} {...webKeys} aria-checked={checked} accessibilityLabel={label} accessibilityRole={checked===undefined?"button":"checkbox"} accessibilityState={{disabled:disabled||busy,checked,busy}} aria-busy={busy||undefined} disabled={disabled}
    onPress={()=>{if(!busy)onPress();}}
    style={[styles.button,{borderColor:checked?colors.primary:colors.border,backgroundColor:primary?"#6846c4":colors.card,opacity:disabled?.48:1}]}>
    <Text style={{color:primary?"#fff":colors.text,fontWeight:"600"}}>{checked===undefined?"":checked?"✓ ":"○ "}{label}</Text>
  </Pressable>;
}

export function RescheduleProposals({base,token,bookings,blockedBookings,handoff,onHandoffOpened,onExpired,onChanged}:Props){
  const {colors}=useTheme();
  const focused=useIsFocused();
  const [arrivedFromUpdates,setArrivedFromUpdates]=useState(false);
  const [manualRefresh,setManualRefresh]=useState(false);
  const heading=useRef<Text>(null);
  useEffect(()=>{
    if(!focused){setArrivedFromUpdates(false);setManualRefresh(false);return;}
    if(!handoff)return;
    setArrivedFromUpdates(true);
    if(Platform.OS==="web"&&document.activeElement===document.body){
      const element=heading.current as unknown as HTMLElement|null;
      element?.focus({preventScroll:true});
      element?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
    onHandoffOpened?.();
  },[focused,handoff,onHandoffOpened]);
  const [items,setItems]=useState<Proposal[]>([]);
  const [review,setReview]=useState("");
  const [risk,setRisk]=useState(false);
  const [riskRequired,setRiskRequired]=useState("");
  const [busy,setBusy]=useState(false);
  const [now,setNow]=useState(Date.now);
  const [reload,setReload]=useState(0);
  const [error,setError]=useState("");
  const [loadError,setLoadError]=useState("");
  const [checking,setChecking]=useState(true);
  const [notice,setNotice]=useState("");
  const [uncertain,setUncertain]=useState<Attempt|null>(null);
  const [uncertainDecline,setUncertainDecline]=useState<Proposal|null>(null);
  const active=useRef<AbortController|null>(null);
  const reading=useRef<AbortController|null>(null);
  const expiration=useRef(onExpired);
  const acceptanceOrigin=useRef<Element|null>(null);
  const checkAcceptance=useRef<View>(null);
  const followFocus=useRef<{id:string;target:"back"|"review";from:Element}|null>(null);
  function moveReview(proposal:Proposal,open:boolean){
    const id=proposal.id;
    const from=Platform.OS==="web"?document.activeElement:null;
    followFocus.current=from?.getAttribute("role")==="button"||from?.tagName==="BUTTON"
      ?{id,target:open?"back":"review",from}:null;
    setReview(open?proposalReviewKey(proposal):"");setRisk(false);setError("");
  }
  function focusReview(id:string,target:"back"|"review",node:View|null){
    const next=followFocus.current;
    if(Platform.OS!=="web"||!node||next?.id!==id||next.target!==target)return;
    followFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===next.from)node.focus();
  }
  useEffect(()=>{expiration.current=onExpired;},[onExpired]);
  useEffect(()=>{
    if(!focused){acceptanceOrigin.current=null;return;}
    if(Platform.OS!=="web"||!uncertain||!error||!acceptanceOrigin.current)return;
    const from=acceptanceOrigin.current;
    acceptanceOrigin.current=null;
    if(document.activeElement===document.body||document.activeElement===from)checkAcceptance.current?.focus();
  },[error,focused,uncertain]);
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if(busy||!focused)return;
    const controller=new AbortController();
    reading.current=controller;
    let timer:ReturnType<typeof setTimeout>|undefined;
    async function load(){
      const read=new AbortController();
      const stop=()=>read.abort();
      controller.signal.addEventListener("abort",stop,{once:true});
      let timedOut=false;
      let deadline:ReturnType<typeof setTimeout>|undefined;
      setChecking(true);
      try{
        const payload=await Promise.race([
          request<unknown>(base,proposalPath,{token,signal:read.signal}),
          new Promise<never>((_,reject)=>{
            deadline=setTimeout(()=>{
              timedOut=true;
              read.abort();
              reject(new Error("Proposal read timed out."));
            },proposalReadDeadline);
          }),
        ]);
        if(controller.signal.aborted||read.signal.aborted)return;
        const received=Date.now();
        const list=readCustomerProposals(payload,received);
        setItems(list);setLoadError("");setNow(received);
        setReview(previous=>list.some(item=>proposalPending(item,received)&&proposalReviewKey(item)===previous)?previous:"");
      }catch(e){
        if(controller.signal.aborted)return;
        if(e instanceof ApiFailure&&e.status===401){expiration.current();return;}
        setReview("");setRisk(false);setRiskRequired("");
        setLoadError(timedOut?"Checking proposed changes took too long. Refresh before making a decision.":
          "Could not verify proposed changes. Refresh before making a decision.");
      }finally{
        clearTimeout(deadline);
        controller.signal.removeEventListener("abort",stop);
        if(!controller.signal.aborted){
          setChecking(false);
          if(!timedOut)timer=setTimeout(()=>void load(),20000);
        }
      }
    }
    void load();
    return()=>{controller.abort();clearTimeout(timer);};
  },[base,token,busy,reload,focused]);

  async function checkDecline(){
    if(!uncertainDecline||active.current)return;
    const controller=new AbortController();
    active.current=controller;reading.current?.abort();setBusy(true);setError("");
    try{
      const payload=await request<unknown>(base,proposalPath,{token,signal:controller.signal});
      if(controller.signal.aborted)return;
      const received=Date.now();
      const list=readCustomerProposals(payload,received);
      const observed=list.find(item=>sameProposalIdentity(uncertainDecline,item));
      if(!observed){setError("The decline is still unconfirmed. No new decision was sent.");return;}
      setItems(list);setNow(received);setReview("");setRisk(false);setRiskRequired("");setLoadError("");
      setUncertainDecline(null);
      setNotice(observed.status==="declined"?"Proposal declined. This decision did not move your appointment.":
        observed.status==="pending"&&proposalPending(observed,received)?"The proposal is still awaiting your decision.":
        "The proposal status changed. Review the current appointment in My Token.");
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expiration.current();return;}
      setError("Could not check the decline. No new decision was sent.");
    }finally{
      if(active.current===controller)active.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  async function decide(proposal:Proposal,action:"accept"|"decline",replay?:Attempt){
    if(active.current||(action==="accept"&&blockedBookings.has(proposal.booking_id)))return;
    const requireRisk=riskRequired===proposal.id||deadlineRisk(proposal,bookings);
    if(!replay&&(checking||loadError||uncertain||uncertainDecline||!proposalPending(proposal,Date.now())||(action==="accept"&&(review!==proposalReviewKey(proposal)||(requireRisk&&!risk)))))return;
    if(replay&&replay.proposal.id!==proposal.id)return;
    const attempt=action==="accept"?(replay??{proposal,key:"staff-move-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2),risk}):null;
    const from=attempt&&Platform.OS==="web"?document.activeElement:null;
    acceptanceOrigin.current=from?.getAttribute("role")==="button"||from?.tagName==="BUTTON"?from:null;
    const controller=new AbortController();
    active.current=controller;reading.current?.abort();setBusy(true);setError("");setNotice("");
    const {path,body}=proposalDecision(proposal.id,action,attempt?.risk);
    const options={method:"POST",token,body,signal:controller.signal};
    try{
      if(attempt){
        const value=await request<unknown>(base,path,{...options,key:attempt.key});
        if(controller.signal.aborted)return;
        const next=readProposalAcceptanceReceipt(value,proposal);
        acceptanceOrigin.current=null;
        setItems(old=>old.map(item=>item.id===proposal.id?{...item,status:"accepted"}:item));
        setNotice("Appointment changed. Your new reference is "+tokenLabel(next.token_number)+".");
        onChanged(proposal.booking_id,next);
      }else{
        const raw=await request<unknown>(base,path,options);
        if(controller.signal.aborted)return;
        const [next]=readCustomerProposals([raw],Date.now());
        if(!next||next.status!=="declined"||!sameProposalIdentity(proposal,next))
          throw new Error("Unverified decline receipt.");
        setItems(old=>old.map(item=>item.id===proposal.id?next:item));
        setNotice("Proposal declined. Your current appointment stays booked.");
      }
      setReview("");setRisk(false);setRiskRequired("");setUncertain(null);
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expiration.current();return;}
      const definitive=e instanceof ApiFailure&&e.status<500&&![408,429].includes(e.status);
      if(attempt&&!definitive){setUncertain(attempt);setReview("");setError("The server did not confirm the change. Check this decision before trying another.");return;}
      if(!attempt&&!definitive){setUncertainDecline(proposal);setReview("");setRisk(false);setRiskRequired("");setError("Could not confirm the decline. Check the proposal before making another decision.");return;}
      setUncertain(null);
      if(e instanceof ApiFailure&&e.code==="DEADLINE_RISK"){setRiskRequired(proposal.id);setReview(proposalReviewKey(proposal));}
      else setReview("");
      setRisk(false);
      setError(e instanceof Error?e.message:"Could not update the proposed appointment.");
    }finally{
      if(active.current===controller)active.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  if(!handoff&&!arrivedFromUpdates&&!manualRefresh&&!items.length&&!loadError&&!notice&&!error&&!uncertain&&!uncertainDecline)return null;
  const decisionsBlocked=busy||checking||!!loadError||Boolean(uncertain||uncertainDecline);
  const text={color:colors.text};
  return <View style={styles.list}>
    <Text ref={heading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
      style={[text,styles.heading]}>Proposed appointment changes</Text>
    <Text style={text}>Your current appointment stays booked unless you accept a new time.</Text>
    <Action label="Refresh proposed changes" disabled={busy} busy={checking}
      onPress={()=>{setManualRefresh(true);setChecking(true);setReload(n=>n+1);}}/>
    {checking&&<Text accessibilityLiveRegion="polite" style={text}>Checking proposed changes.</Text>}
    {(arrivedFromUpdates||manualRefresh)&&!checking&&!loadError&&!error&&!uncertain&&!uncertainDecline&&items.length===0&&
      <Text accessibilityLiveRegion="polite" style={text}>No proposed appointment changes to review.</Text>}
    {loadError!==""&&<Text accessibilityRole="alert" style={text}>{loadError}</Text>}
    {error!==""&&<Text accessibilityRole="alert" style={text}>{error}</Text>}
    {notice!==""&&<Text accessibilityLiveRegion="polite" style={text}>{notice}</Text>}
    {uncertainDecline&&<Action label="Check proposal status" disabled={busy} onPress={()=>void checkDecline()}/>}
    {uncertain&&<Action label="Check acceptance" buttonRef={node=>{checkAcceptance.current=node;}} disabled={busy||blockedBookings.has(uncertain.proposal.booking_id)} onPress={()=>void decide(uncertain.proposal,"accept",uncertain)}/>}
    {items.map(proposal=>{
      const pending=proposalPending(proposal,now);
      const status=proposal.status==="pending"&&!pending?"expired":proposal.status;
      const acceptanceBlocked=decisionsBlocked||blockedBookings.has(proposal.booking_id);
      const requireRisk=riskRequired===proposal.id||deadlineRisk(proposal,bookings);
      const declineUnconfirmed=uncertainDecline?.id===proposal.id;
      return <View key={proposal.id} style={[styles.card,{backgroundColor:colors.card,borderColor:colors.border}]}>
        <Text style={text}>{declineUnconfirmed?"Decision unconfirmed":labels[status]}</Text>
        <Text style={[text,styles.title]}>{proposal.current.service} · {proposal.current.business}</Text>
        <Text style={text}>Current: {slotTime(proposal.current)}</Text>
        <Text style={text}>Proposed: {slotTime(proposal.replacement)}</Text>
        {pending&&<>
          <Text style={text}>Respond by {formatProposalTime(proposal.expires_at,proposal.replacement.timezone)}. The proposed time is not held.</Text>
          {review===proposalReviewKey(proposal)?<>
            <Text style={text}>Accepting replaces your current time only if the new appointment can be confirmed.</Text>
            <Action label="Back without changing appointment" disabled={busy} onPress={()=>moveReview(proposal,false)} buttonRef={node=>focusReview(proposal.id,"back",node)}/>
            {requireRisk&&<Action label="I accept that this appointment may finish after my deadline" checked={risk} disabled={acceptanceBlocked} onPress={()=>setRisk(!risk)}/>}
            <Action label="Accept new time" primary disabled={acceptanceBlocked||(requireRisk&&!risk)} onPress={()=>void decide(proposal,"accept")}/>
          </>:<Action label="Review proposed time" disabled={acceptanceBlocked} onPress={()=>moveReview(proposal,true)} buttonRef={node=>focusReview(proposal.id,"review",node)}/>}
          <Action label="Decline and keep current appointment" disabled={decisionsBlocked} onPress={()=>void decide(proposal,"decline")}/>
        </>}
      </View>;
    })}
  </View>;
}

const styles=StyleSheet.create({
  list:{gap:10},
  card:{gap:9,padding:15,borderWidth:1,borderRadius:18},
  heading:{fontSize:22,fontWeight:"700"},
  title:{fontSize:16,fontWeight:"700"},
  button:{borderWidth:1,borderRadius:14,minHeight:44,paddingHorizontal:14,paddingVertical:11,justifyContent:"center"},
});
