import { useTheme } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiFailure, calendarDays, formatTime, localDate, request, tokenLabel } from "../../packages/schedule-client/index";
import type { Booking, GroupBookingReceipt, Slot } from "../../packages/schedule-client/index";
import {
  groupMoveAttempt, groupMoveInput, groupMovePath, groupReplacementPath,
  lookupInitialDay, readGroupMovePreview, replacementSlots,
} from "./lib/group-reschedule";
import {latestDeadlineAnchor,localDeadline} from "./lib/local-deadline";
import type { GroupMoveAttempt, GroupMovePreview, PickedSlots } from "./lib/group-reschedule";
import { ActionButton } from "./ActionButton";

function Action({label,onPress,disabled=false,selected,primary=false,busy=false,buttonRef}:{
  label:string;onPress:()=>void;disabled?:boolean;selected?:boolean;primary?:boolean;busy?:boolean;buttonRef?:React.Ref<View>;
}){
  return <ActionButton buttonRef={buttonRef} onPress={onPress} disabled={disabled}
    secondary={!primary} busy={busy} selected={selected} wrapLabel>{label}</ActionButton>;
}

const replacementReadTimeoutMs=10_000;

function GroupMemberChoice({member,base,index,disabled,selected,taken,choose}:{
  member:Booking;base:string;index:number;disabled:boolean;selected:Slot|undefined;
  taken:ReadonlySet<string>;choose:(slot:Slot|undefined)=>void;
}){
  const {colors}=useTheme();
  const original=member.slot;
  const [day,setDay]=useState(()=>lookupInitialDay(member));
  const [input,setInput]=useState(day);
  const [options,setOptions]=useState<Slot[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [dateError,setDateError]=useState("");
  const [retryVisible,setRetryVisible]=useState(false);
  const [reload,setReload]=useState(0);
  const dateInput=useRef<TextInput>(null);
  const today=localDate(new Date().toISOString(),original.timezone);
  const days=calendarDays(today,366);
  days.push(calendarDays(days[days.length-1],2)[1]);
  const cursor=days.indexOf(day);
  useEffect(()=>{
    const abort=new AbortController();
    const timer=setTimeout(()=>{
      if(abort.signal.aborted)return;
      abort.abort();
      setOptions([]);
      setError("Replacement times took too long to load. Your date is still selected.");
      setLoading(false);
    },replacementReadTimeoutMs);
    void request<Slot[]>(base,groupReplacementPath(original,day),{signal:abort.signal})
      .then(rows=>{if(!abort.signal.aborted)setOptions(replacementSlots(rows,original,day));})
      .catch(()=>{if(!abort.signal.aborted)setError("Could not load available times. Try again.");})
      .finally(()=>{clearTimeout(timer);if(!abort.signal.aborted)setLoading(false);});
    return ()=>{clearTimeout(timer);abort.abort();};
  },[base,day,original,reload]);
  function show(value:string){
    if(disabled)return;
    if(!days.includes(value)){setDateError("Enter a valid date within one year.");return;}
    setDateError("");
    setInput(value);
    if(value===day)return;
    setOptions([]);setLoading(true);setError("");setRetryVisible(false);setDay(value);choose(undefined);
  }
  const name=member.dependent?.name??"Myself";
  const ink={color:colors.text};
  return <View style={[styles.card,{borderColor:colors.border}]}>
    <Text accessibilityRole="header" style={[styles.subheading,ink]}>{index+1}. {original.service} for {name}</Text>
    <Text style={ink}>Current {tokenLabel(member.token_number)}: {formatTime(original.starts_at,original.timezone)} · {original.professional}</Text>
    {original.branch_name&&<Text style={ink}>Current branch: {original.branch_name}</Text>}
    <Text style={ink}>Replacement date ({original.timezone})</Text>
    <TextInput ref={dateInput} accessibilityLabel={`Replacement date for appointment ${index+1}`} placeholder="YYYY-MM-DD"
      value={input} onChangeText={value=>{setInput(value);setDateError("");}} editable={!disabled}
      autoCorrect={false} maxLength={10} style={[styles.button,ink,{borderColor:colors.border}]}/>
    <View style={styles.row}>
      <Action label={`Apply date for appointment ${index+1}`} disabled={disabled} onPress={()=>show(input.trim())}/>
      <Action label={`Previous date for appointment ${index+1}`} disabled={disabled||cursor<=0} onPress={()=>show(days[cursor-1])}/>
      <Action label={`Next date for appointment ${index+1}`} disabled={disabled||cursor<0||cursor>=days.length-1} onPress={()=>show(days[cursor+1])}/>
    </View>
    {dateError!==""&&<Text accessibilityRole="alert" style={ink}>{dateError}</Text>}
    <Text style={ink}>{day}</Text>
    {error!==""&&<Text accessibilityRole="alert" style={ink}>{error}</Text>}
    {(retryVisible||error!=="")&&<Action label={`Retry availability for appointment ${index+1}`} disabled={disabled} busy={loading}
      onPress={()=>{setRetryVisible(true);setOptions([]);choose(undefined);setError("");setLoading(true);setReload(n=>n+1);}}/>}
    {loading?<Text accessibilityLiveRegion="polite" style={ink}>Loading replacement times.</Text>:error?null:options.length?options.map(slot=><Action key={slot.id}
      label={`Appointment ${index+1}: ${formatTime(slot.starts_at,slot.timezone)} · ${slot.professional}${slot.branch_name?" · "+slot.branch_name:""}`}
      disabled={disabled||taken.has(slot.id)} selected={selected?.id===slot.id} onPress={()=>choose(slot)}/>)
      :<>
        <Text accessibilityLiveRegion="polite" style={ink}>No matching replacement times on this date.</Text>
        <Action label={`Choose another date for appointment ${index+1}`} disabled={disabled} onPress={()=>{
          if(Platform.OS==="web"){
            const field=dateInput.current as unknown as HTMLElement|null;
            field?.focus({preventScroll:true});
            field?.scrollIntoView({block:"nearest",behavior:"instant"});
          }else dateInput.current?.focus();
        }}/>
      </>}
  </View>;
}

export function GroupReschedule({group,base,token,onChanged,onExpired,onClose}:{
  group:GroupBookingReceipt;base:string;token:string;onChanged:(receipt:GroupBookingReceipt)=>void;
  onExpired:()=>void;onClose:()=>void;
}){
  const {colors}=useTheme();
  const [deadlineMode,setDeadlineMode]=useState<"keep"|"edit"|"clear">("keep");
  const [deadlineDate,setDeadlineDate]=useState("");
  const [deadlineClock,setDeadlineClock]=useState("");
  const [picked,setPicked]=useState<PickedSlots>({});
  const [preview,setPreview]=useState<GroupMovePreview|null>(null);
  const [riskAccepted,setRiskAccepted]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [error,setError]=useState("");
  const running=useRef<AbortController|null>(null);
  const replay=useRef<GroupMoveAttempt|null>(null);
  const reviewButton=useRef<View>(null);
  const reviewHeading=useRef<Text>(null);
  const reviewFocus=useRef<Element|null>(null);
  useEffect(()=>{
    const from=reviewFocus.current;
    if(Platform.OS!=="web"||!preview||!from)return;
    reviewFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===from)reviewHeading.current?.focus();
  },[preview]);
  useEffect(()=>()=>running.current?.abort(),[]);
  const ink={color:colors.text};
  const anchor=latestDeadlineAnchor(Object.values(picked).flatMap(slot=>slot?[slot]:[]));
  const originalAnchor=latestDeadlineAnchor(group.items.map(member=>member.slot));
  const savedTimezone=originalAnchor?.timezone??"UTC";
  const timezone=anchor?.timezone??savedTimezone;
  const chosen=deadlineMode==="edit"&&anchor&&/^\d{4}-\d{2}-\d{2}$/.test(deadlineDate)
    ?localDeadline(anchor.starts_at,timezone,{kind:"custom",clock:deadlineClock,date:deadlineDate,nextDay:false}):null;
  const validDeadline=deadlineMode!=="edit"||chosen?.ok===true;
  const deadline=deadlineMode==="clear"?null:chosen?.ok?chosen.value:undefined;
  const complete=validDeadline&&groupMoveInput(group,picked,false)!==null;

  function reset(){
    setPreview(null);setRiskAccepted(false);setConfirmed(false);setError("");
  }
  async function perform(submit:boolean){
    if(running.current||(!submit&&uncertain))return;
    if(submit&&(!preview||!confirmed||(preview.requires_risk_acceptance&&!riskAccepted)))return;
    const body=submit&&uncertain&&replay.current?replay.current.body:validDeadline
      ?groupMoveInput(group,picked,submit&&riskAccepted,Date.now(),deadline):null;
    if(!body){setError("Choose a distinct available replacement for every appointment, or refresh the receipt.");return;}
    const abort=new AbortController();
    running.current=abort;
    setBusy(true);
    if(!submit){
      reset();
      reviewFocus.current=Platform.OS==="web"&&document.activeElement===(reviewButton.current as unknown as Element)
        ?document.activeElement:null;
    }
    setError("");
    try{
      if(submit){
        const attempt=groupMoveAttempt(replay.current,body,()=>"group-move-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2));
        replay.current=attempt;
        const receipt=await request<GroupBookingReceipt>(base,groupMovePath(group.id),{
          method:"POST",body:attempt.body,key:attempt.key,token,signal:abort.signal,
        });
        if(!abort.signal.aborted)onChanged(receipt);
      }else{
        const payload=await request<unknown>(base,groupMovePath(group.id,true),{
          method:"POST",body,token,signal:abort.signal,
        });
        const value=readGroupMovePreview(payload,body,picked);
        if(!value)throw new Error("Could not verify this group review against your selections. Review the same times again or choose different times.");
        if(!abort.signal.aborted)setPreview(value);
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      if(!submit)reviewFocus.current=null;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();onClose();return;}
      const definitive=cause instanceof ApiFailure&&cause.status<500&&![408,429].includes(cause.status);
      if(submit&&!definitive){
        setUncertain(true);
        setError("We couldn't confirm the result. Retry the same change, or close and check the updated receipt first.");
      }else{
        if(submit){
          setUncertain(false);
          // Keep the prior key until the exact body changes.
          reset();
        }
        setError(cause instanceof Error?cause.message:"Could not reach scheduling. Try again.");
      }
    }finally{
      if(running.current===abort)running.current=null;
      if(!abort.signal.aborted)setBusy(false);
    }
  }
  return <Modal onRequestClose={()=>{if(!busy)onClose();}}>
    <SafeAreaView style={{flex:1,backgroundColor:colors.background}}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.screen}>
        <Text accessibilityRole="header" style={[styles.heading,ink]}>Reschedule entire group</Text>
        <Text style={ink}>Choose a new time for every appointment. Your current bookings stay in place unless the whole change succeeds.</Text>
        <Action label="Close group rescheduling" disabled={busy} onPress={onClose}/>
        {group.items.map((member,index)=><GroupMemberChoice key={member.id} member={member} base={base} index={index}
          disabled={busy||uncertain} selected={picked[member.id]}
          taken={new Set(Object.entries(picked).filter(([id])=>id!==member.id).flatMap(([,slot])=>slot?[slot.id]:[]))}
          choose={slot=>{
            if(running.current||uncertain)return;
            const next={...picked,[member.id]:slot};
            const nextAnchor=latestDeadlineAnchor(Object.values(next).flatMap(value=>value?[value]:[]));
            if(nextAnchor?.timezone!==anchor?.timezone){
              setDeadlineDate("");setDeadlineClock("");
            }
            setPicked(next);reset();
          }}/>)}
        <View style={[styles.card,{borderColor:colors.border}]}>
          <Text accessibilityRole="header" style={[styles.subheading,ink]}>Group finish-by time</Text>
          <Text style={ink}>{group.deadline?"Current preference: "+formatTime(group.deadline,savedTimezone)+" · "+savedTimezone:"No finish-by time is set."}</Text>
          <View style={styles.row}>
            <Action label="Keep finish-by preference" selected={deadlineMode==="keep"} disabled={busy||uncertain}
              onPress={()=>{setDeadlineMode("keep");reset();}}/>
            <Action label="Set a new finish-by time" selected={deadlineMode==="edit"} disabled={busy||uncertain}
              onPress={()=>{setDeadlineMode("edit");reset();}}/>
            <Action label="Remove finish-by time" selected={deadlineMode==="clear"} disabled={busy||uncertain}
              onPress={()=>{setDeadlineMode("clear");reset();}}/>
          </View>
          {deadlineMode==="edit"&&<>
            <Text style={ink}>{anchor
              ?`Enter the date and time in the latest replacement’s timezone: ${timezone}.`
              :"Choose replacement times to establish the finish-by timezone."}</Text>
            <Text style={ink}>Finish-by date (YYYY-MM-DD)</Text>
            <TextInput accessibilityLabel="New group finish-by date" placeholder="YYYY-MM-DD" maxLength={10}
              value={deadlineDate} onChangeText={value=>{setDeadlineDate(value);reset();}} editable={!!anchor&&!busy&&!uncertain}
              style={[styles.button,ink,{borderColor:colors.border}]}/>
            <Text style={ink}>Finish-by time (24-hour HH:MM)</Text>
            <TextInput accessibilityLabel="New group finish-by time" placeholder="HH:MM" maxLength={5}
              value={deadlineClock} onChangeText={value=>{setDeadlineClock(value);reset();}} editable={!!anchor&&!busy&&!uncertain}
              style={[styles.button,ink,{borderColor:colors.border}]}/>
            {chosen&&!chosen.ok&&deadlineClock.length===5&&<Text accessibilityRole="alert" style={ink}>{chosen.message}</Text>}
          </>}
          {deadlineMode!=="keep"&&<Text style={ink}>This preference applies to all replacement appointments.</Text>}
        </View>
        <Action label="Review replacement appointments" buttonRef={reviewButton} busy={busy&&!preview} disabled={!complete||uncertain||(busy&&!!preview)} onPress={()=>void perform(false)}/>
        {preview&&<View style={[styles.card,{borderColor:colors.border}]}>
          <Text ref={reviewHeading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={[styles.subheading,ink]}>Review the whole group</Text>
          {group.items.map(member=>{
            const selected=preview.members.find(item=>item.booking_id===member.id);
            const slot=preview.slots.find(item=>item.id===selected?.slot_id);
            if(!slot||!selected)return null;
            return <View key={member.id} style={styles.details}>
              <Text style={ink}>{member.slot.service} for {member.dependent?.name??"Myself"}</Text>
              <Text style={ink}>From {formatTime(member.slot.starts_at,member.slot.timezone)} ({member.slot.timezone}) · {member.slot.professional}{member.slot.branch_name?" · "+member.slot.branch_name:""}</Text>
              <Text style={ink}>To {formatTime(slot.starts_at,slot.timezone)} ({slot.timezone}) · {slot.professional}{slot.branch_name?" · "+slot.branch_name:""}</Text>
              {selected.deadline&&<Text style={ink}>Finish by {formatTime(selected.deadline,slot.timezone)} ({slot.timezone}) · {selected.risk.replaceAll("_"," ")}</Text>}
            </View>;
          })}
          <Text style={ink}>Estimated finish {formatTime(preview.estimated_finish,timezone)} ({timezone})</Text>
          <Text style={ink}>With buffers {formatTime(preview.upper_finish,timezone)} ({timezone})</Text>
          {preview.deadline&&<Text style={ink}>Group deadline {formatTime(preview.deadline,timezone)} ({timezone}) · {preview.risk.replaceAll("_"," ")}</Text>}
          {preview.requires_risk_acceptance&&<>
            <Text style={ink}>One or more appointments may finish after the finish-by time.</Text>
            <Action label="Accept estimated deadline risk" selected={riskAccepted} disabled={busy||uncertain}
              onPress={()=>{setRiskAccepted(value=>!value);setConfirmed(false);}}/>
          </>}
          <Action label="I agree to change every appointment" selected={confirmed} disabled={busy||uncertain}
            onPress={()=>setConfirmed(value=>!value)}/>
          <Action label={uncertain?"Retry same group reschedule":"Confirm group reschedule"} primary
            disabled={busy||!confirmed||(preview.requires_risk_acceptance&&!riskAccepted)} onPress={()=>void perform(true)}/>
        </View>}
        {busy&&<Text accessibilityLiveRegion="polite" style={ink}>Working on the group reschedule.</Text>}
        {error!==""&&<Text accessibilityRole="alert" style={ink}>{error}</Text>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

const styles=StyleSheet.create({
  screen:{padding:18,gap:12},heading:{fontSize:26,fontWeight:"700"},subheading:{fontSize:16,fontWeight:"700"},
  card:{padding:14,gap:9,borderWidth:1,borderRadius:16},details:{gap:4,paddingVertical:4},row:{flexDirection:"row",flexWrap:"wrap",gap:7},
  button:{maxWidth:"100%",minWidth:0,minHeight:44,paddingVertical:10,paddingHorizontal:12,justifyContent:"center",borderWidth:1,borderRadius:14},
});
