import {useTheme} from "@react-navigation/native";
import {useEffect,useRef,useState} from "react";
import {Pressable,Text,View} from "react-native";
import {ApiFailure,request} from "../../packages/schedule-client/index";
import type {GroupBookingReceipt} from "../../packages/schedule-client/index";
import {groupCancellationInput,groupCancellationPath} from "../../packages/schedule-client/group-cancellation";

export function GroupCancellation({group,base,token,onCancelled,onExpired}:{
  group:GroupBookingReceipt;base:string;token:string;onCancelled:()=>void;onExpired:()=>void;
}){
  const {colors}=useTheme();
  const [clock]=useState(Date.now);
  const [confirming,setConfirming]=useState(false);
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [error,setError]=useState("");
  const running=useRef<AbortController|null>(null);
  useEffect(()=>()=>running.current?.abort(),[]);
  if(!groupCancellationInput(group,clock))return null;

  async function submit(){
    if(running.current||done)return;
    const body=groupCancellationInput(group,Date.now());
    if(!body){setError("A booking is no longer eligible. Refresh the group before trying again.");return;}
    const controller=new AbortController();
    running.current=controller;
    setBusy(true);setError("");
    try{
      await request(base,groupCancellationPath(group.id),{method:"POST",body,token,signal:controller.signal});
      if(!controller.signal.aborted){setConfirming(false);setDone(true);onCancelled();}
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401)onExpired();
      else setError(cause instanceof Error?cause.message:"Could not confirm the cancellation. Retry or refresh.");
    }finally{
      running.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  const button=(text:string,action:()=>void)=><Pressable accessibilityRole="button" accessibilityState={{disabled:busy}}
    disabled={busy} onPress={action} style={{minHeight:44,borderColor:colors.border,borderWidth:1,
      borderRadius:14,padding:12,opacity:busy?0.5:1}}>
    <Text style={{color:colors.text,fontWeight:"600"}}>{text}</Text>
  </Pressable>;
  const ink={color:colors.text};
  return <View style={{gap:8}}>
    {done?<Text accessibilityLiveRegion="polite" style={ink}>All appointments in this group were cancelled.</Text>
      :confirming?<><Text style={ink}>Cancel all {group.items.length} appointments? This releases every time in the group.</Text>
        {button("Keep appointments",()=>setConfirming(false))}
        {button(busy?"Cancelling…":"Confirm group cancellation",()=>void submit())}
      </>:button("Cancel entire group",()=>{setError("");setConfirming(true);})}
    {error!==""&&<Text accessibilityRole="alert" style={ink}>{error}</Text>}
  </View>;
}
