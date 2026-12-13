import {useTheme} from "@react-navigation/native";
import {useEffect,useId,useRef,useState} from "react";
import {Modal,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {ApiFailure,calendarDays,catalogDayPath,formatTime,localDate,request,serviceKey,tokenLabel} from "../../packages/schedule-client/index";
import type {Booking,Slot} from "../../packages/schedule-client/index";
import {mobileRescheduleRequest,readMobileRescheduleReceipt} from "./lib/reschedule";
import {localDeadline} from "./lib/local-deadline";
import {readMobileCatalog} from "./lib/availability-response";

const availabilityDeadlineMs=10_000;
const unavailableTimes="Could not load available times. Try again.";

type Props={booking:Booking;base:string;token:string;reduced:boolean;onClose:()=>void;onExpired:()=>void;onChanged:(next:Booking)=>void};

function Choice({label,onPress,disabled=false,selected=false,primary=false,busy=false,buttonRef}:{
  label:string;onPress:()=>void;disabled?:boolean;selected?:boolean;primary?:boolean;busy?:boolean;buttonRef?:React.Ref<View>;
}){
  const {colors}=useTheme();
  return <Pressable ref={buttonRef} accessibilityRole="button" accessibilityState={{disabled,selected,busy}}
    aria-busy={busy||undefined} disabled={disabled&&(!busy||Platform.OS!=="web")} onPress={()=>{if(!disabled)onPress();}}
    style={[styles.button,{borderColor:selected?colors.primary:colors.border,backgroundColor:primary?"#6846c4":colors.card,opacity:disabled?.48:1}]}>
    <Text style={{color:primary?"white":colors.text,fontWeight:"600"}}>{label}</Text>
  </Pressable>;
}

export function RescheduleBooking({booking,base,token,reduced,onClose,onExpired,onChanged}:Props){
  const {colors}=useTheme();
  const prefix=useId();
  const headingId=prefix+"-heading";
  const serviceId=prefix+"-service";
  const currentId=prefix+"-current";
  const original=booking.slot;
  const [days]=useState(()=>calendarDays(localDate(new Date().toISOString(),original.timezone),366));
  const [day,setDay]=useState(()=>localDate(original.starts_at,original.timezone));
  const dayIndex=days.indexOf(day);
  const [slots,setSlots]=useState<Slot[]>([]);
  const [slotId,setSlotId]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [unverified,setUnverified]=useState(false);
  const editingLocked=busy||unverified;
  const [loadError,setLoadError]=useState("");
  const [retryFocused,setRetryFocused]=useState(false);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const [deadlineChoice,setDeadlineChoice]=useState<"keep"|"clear"|{date:string;clock:string}>("keep");
  const [acceptRisk,setAcceptRisk]=useState(false);
  const pending=useRef<AbortController|null>(null);
  const confirmButton=useRef<View>(null);
  const retryButton=useRef<View>(null);
  const focusRetry=useRef<Element|null>(null);
  useEffect(()=>{
    const origin=focusRetry.current;
    if(!loadError||!origin||Platform.OS!=="web")return;
    focusRetry.current=null;
    if(document.activeElement===origin||document.activeElement===document.body){
      const target=retryButton.current as unknown as HTMLElement|null;
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[loadError]);
  const replay=useRef<{payload:string;key:string}|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  useEffect(()=>{
    const ctrl=new AbortController();
    const rejectRead=()=>{setSlots([]);setSlotId("");setLoadError(unavailableTimes);setLoading(false);};
    const timer=setTimeout(()=>{
      if(ctrl.signal.aborted)return;
      ctrl.abort();
      rejectRead();
    },availabilityDeadlineMs);
    void request<unknown>(base,catalogDayPath(original.tenant_id,day),{signal:ctrl.signal}).then(payload=>{
      if(ctrl.signal.aborted)return;
      const rows=readMobileCatalog(payload,{business:original.tenant_id,day});
      setSlots(rows.filter(s=>s.id!==original.id&&s.available&&Date.parse(s.starts_at)>Date.now()&&serviceKey(s)===serviceKey(original)));
    }).catch(()=>{
      if(!ctrl.signal.aborted)rejectRead();
    }).finally(()=>{clearTimeout(timer);if(!ctrl.signal.aborted)setLoading(false);});
    return ()=>{clearTimeout(timer);ctrl.abort();};
  },[day,reload,base,original]);
  const selected=!loadError?slots.find(s=>s.id===slotId):undefined;
  const timezone=selected?.timezone??original.timezone;
  const edited=selected&&typeof deadlineChoice==="object"
    ?localDeadline(selected.starts_at,timezone,{...deadlineChoice,kind:"custom",nextDay:false}):null;
  const hasDeadline=deadlineChoice==="keep"?!!booking.deadline:deadlineChoice!=="clear";
  const deadlineValue=deadlineChoice==="clear"?null:edited?.ok?edited.value:undefined;
  const keptTooEarly=!!(selected&&deadlineChoice==="keep"&&booking.deadline&&Date.parse(booking.deadline)<=Date.parse(selected.starts_at));
  function chooseDeadline(choice:typeof deadlineChoice){
    setDeadlineChoice(choice);setAcceptRisk(false);setError("");
  }
  function moveDate(value:string){
    if(editingLocked||value===day)return;
    setDay(value);setSlots([]);setSlotId("");setLoadError("");chooseDeadline("keep");setLoading(true);
  }
  function retryAvailability(){
    if(busy||loading||!loadError)return;
    setSlots([]);setSlotId("");setLoading(true);setLoadError("");setReload(n=>n+1);
  }
  function invalidateSelection(){
    if(Platform.OS==="web"&&document.activeElement===(confirmButton.current as unknown as Element|null))
      focusRetry.current=document.activeElement;
    setSlots([]);setSlotId("");chooseDeadline("keep");
    setLoadError("That time is no longer available. Your original appointment is still booked. Check for other times.");
  }
  async function confirm(){
    if(!selected||busy||pending.current||loading||keptTooEarly||(edited&&!edited.ok))return;
    if(!unverified&&Date.parse(selected.starts_at)<=Date.now()){invalidateSelection();return;}
    const {path,body}=mobileRescheduleRequest(booking,selected.id,deadlineValue,hasDeadline&&acceptRisk);
    const payload=JSON.stringify(body);
    if(replay.current?.payload!==payload)replay.current={payload,key:"move-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2)};
    const ctrl=new AbortController();pending.current=ctrl;setBusy(true);setError("");
    try{
      const raw=await request<unknown>(base,path,{method:"POST",token,key:replay.current.key,body,signal:ctrl.signal});
      if(!ctrl.signal.aborted)onChanged(readMobileRescheduleReceipt(raw,booking,selected,deadlineValue));
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();onClose();return;}
      if(e instanceof ApiFailure&&e.status>=400&&e.status<500&&![408,429].includes(e.status)){
        setUnverified(false);
        if(e.code==="SLOT_UNAVAILABLE"){invalidateSelection();return;}
        setError(e.message);
      }else{
        setUnverified(true);
        setError("Could not confirm the appointment change. Retry the same change, or close and refresh your appointments.");
      }
    }finally{
      if(pending.current===ctrl)pending.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }
  const text={color:colors.text};
  const deadline=booking.deadline?formatTime(booking.deadline,timezone):null;
  return <Modal animationType={reduced?"none":"slide"} onRequestClose={()=>{if(!busy)onClose();}}
    {...(Platform.OS==="web"?{"aria-labelledby":headingId,"aria-describedby":serviceId+" "+currentId}:{})}>
    <SafeAreaView style={{flex:1,backgroundColor:colors.background}}>
      {Platform.OS==="web"&&<View style={styles.closeBar}>
        <Choice label="Close rescheduling" disabled={busy} onPress={onClose}/>
      </View>}
      <ScrollView contentContainerStyle={styles.screen}>
        <Text nativeID={Platform.OS==="web"?headingId:undefined} accessibilityRole="header" style={[text,styles.heading]}>Change appointment time</Text>
        <Text nativeID={Platform.OS==="web"?serviceId:undefined} style={text}>{original.service} at {original.business}</Text>
        <Text nativeID={Platform.OS==="web"?currentId:undefined} style={text}>Current booking {tokenLabel(booking.token_number)}: {formatTime(original.starts_at,original.timezone)}</Text>
        <Text style={text}>Your current appointment stays booked unless the new time is confirmed. A successful change gives you a new booking reference.</Text>
        {Platform.OS!=="web"&&<Choice label="Close rescheduling" disabled={busy} onPress={onClose}/>}
        <Text accessibilityRole="header" style={text}>New appointment date · {original.timezone}</Text>
        <View style={styles.row}>
          <Choice label="Previous date" disabled={editingLocked||dayIndex<=0} onPress={()=>moveDate(days[dayIndex-1])}/>
          <Choice label="Next date" disabled={editingLocked||dayIndex>=days.length-1} onPress={()=>moveDate(days[dayIndex+1])}/>
        </View>
        <Text accessibilityLiveRegion="polite" style={text}>{day}</Text>
        {loading&&<Text accessibilityLiveRegion="polite" style={text}>Loading available times.</Text>}
        {loadError!==""&&<Text accessibilityRole="alert" style={text}>{loadError}</Text>}
        {(!!loadError||retryFocused)&&<Pressable ref={retryButton} accessibilityRole="button" aria-busy={loading}
          onFocus={()=>setRetryFocused(true)} onBlur={()=>setRetryFocused(false)} onPress={retryAvailability}
          style={[styles.button,{backgroundColor:colors.card,borderColor:colors.border}]}>
          <Text style={[text,{fontWeight:"600"}]}>Retry availability</Text>
        </Pressable>}
        {!loading&&!loadError&&!slots.length&&<Text style={text}>No replacement times for this date. Choose another day.</Text>}
        {slots.map(s=><Choice key={s.id} label={formatTime(s.starts_at,s.timezone)+" · "+s.professional+(s.branch_name?" · "+s.branch_name:"")} disabled={editingLocked} selected={slotId===s.id} onPress={()=>{if(s.id===slotId)return;setSlotId(s.id);chooseDeadline("keep");}}/>)}
        {selected&&<>
          <Text accessibilityRole="header" style={text}>Finish-by time · {timezone.replaceAll("_"," ")}</Text>
          {deadlineChoice==="keep"&&deadline&&<Text style={text}>Keeping {deadline}.</Text>}
          {!hasDeadline&&<Text style={text}>No finish-by time for the replacement.</Text>}
          <View style={styles.row}>
            {deadlineChoice!=="keep"&&<Choice label={deadline?"Keep original finish-by time":"Use no finish-by time"} disabled={editingLocked} onPress={()=>chooseDeadline("keep")}/>}
            {typeof deadlineChoice!=="object"&&<Choice label={hasDeadline?"Change finish-by time":"Set a finish-by time"} disabled={editingLocked}
              onPress={()=>chooseDeadline({date:localDate(selected.starts_at,timezone),clock:""})}/>}
            {hasDeadline&&(!!deadline||typeof deadlineChoice!=="object")&&<Choice label="Clear finish-by time" disabled={editingLocked} onPress={()=>chooseDeadline("clear")}/>}
          </View>
          {typeof deadlineChoice==="object"&&<>
            <Text style={text}>Finish-by date (YYYY-MM-DD)</Text>
            <TextInput accessibilityLabel="New finish-by date" placeholder="YYYY-MM-DD" autoCorrect={false}
              maxLength={10} value={deadlineChoice.date} editable={!editingLocked} style={[styles.button,text,{borderColor:colors.border}]}
              onChangeText={date=>chooseDeadline({...deadlineChoice,date})}/>
            <Text style={text}>Finish-by time (HH:MM)</Text>
            <TextInput accessibilityLabel="New finish-by time" placeholder="14:30" autoCorrect={false}
              maxLength={5} value={deadlineChoice.clock} editable={!editingLocked} style={[styles.button,text,{borderColor:colors.border}]}
              onChangeText={clock=>chooseDeadline({...deadlineChoice,clock})}/>
          </>}
          {keptTooEarly&&<Text accessibilityRole="alert" style={text}>The original finish-by time is before or at the new start. Change or clear it.</Text>}
          {edited&&!edited.ok&&<Text accessibilityRole="alert" style={text}>{edited.message}</Text>}
          {hasDeadline&&!keptTooEarly&&(!edited||edited.ok)&&<Choice label="Accept that the visit may finish after the deadline" selected={acceptRisk}
            disabled={editingLocked} onPress={()=>{setAcceptRisk(v=>!v);setError("");}}/>}
        </>}
        {error!==""&&<Text accessibilityRole="alert" style={text}>{error}</Text>}
        <Choice buttonRef={confirmButton} busy={busy} label={busy?"Confirming...":unverified?"Retry same change":"Confirm new time"} disabled={!selected||busy||loading||!!loadError||keptTooEarly||!!(edited&&!edited.ok)} primary onPress={()=>void confirm()}/>
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}
const styles=StyleSheet.create({
  closeBar:{paddingHorizontal:20,paddingTop:12,paddingBottom:4},
  screen:{padding:20,gap:12},
  heading:{fontSize:26,fontWeight:"700"},
  row:{flexDirection:"row",gap:8,flexWrap:"wrap"},
  button:{borderWidth:1,borderRadius:14,minHeight:44,paddingHorizontal:14,paddingVertical:11,justifyContent:"center"},
});
