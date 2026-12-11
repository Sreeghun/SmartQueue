import {useIsFocused,useTheme} from "@react-navigation/native";
import {useEffect,useRef,useState} from "react";
import {Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {request} from "../../packages/schedule-client/index";
import {beginPushChange,checkPushStatus,pushPreferenceMode,readPushState} from "./lib/push-preference";
import type {PushState} from "./lib/push-preference";

const route="/account/mobile-push";
const projectId=process.env.EXPO_PUBLIC_EAS_PROJECT_ID;


export function PushPreference({base,token}:{base:string;token:string}){
  const focused=useIsFocused();
  const {colors}=useTheme();
  const mode=pushPreferenceMode(Platform.OS,projectId);
  const [status,setStatus]=useState<PushState|null>(null);
  const [checking,setChecking]=useState(false);
  const [loadFailed,setLoadFailed]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const action=useRef<ReturnType<typeof beginPushChange>|null>(null);
  useEffect(()=>()=>{
    action.current?.cancel();
    action.current=null;
  },[base,token,focused,mode]);
  useEffect(()=>{
    if(mode!=="native"||!focused)return;
    setStatus(null);setChecking(true);setLoadFailed(false);setBusy(false);setMessage("");
    return checkPushStatus(signal=>request<unknown>(base,route,{token,signal}),state=>{
      setStatus(state);setLoadFailed(state===null);setChecking(false);
    });
  },[base,token,focused,mode,refresh]);

  if(!focused)return null;
  if(mode!=="native")return <View style={[styles.card,{borderColor:colors.border,backgroundColor:colors.card}]}>
    <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>Push notifications</Text>
    <Text style={{color:colors.text}}>{mode==="browser"
      ?"Device push is not available in this browser. Appointment updates are still available here."
      :"Device push is not configured for this app build. Appointment updates are still available here."}</Text>
  </View>;

  async function change(){
    if(!focused||!status||checking||action.current)return;
    const controller=beginPushChange(()=>{
      if(action.current!==controller)return;
      action.current=null;
      setBusy(false);setStatus(null);setLoadFailed(true);
      setMessage("That change wasn’t confirmed. Check push settings before changing them again.");
    });
    action.current=controller;
    setBusy(true);setMessage("");
    try{
      if(status.enabled){
        const value=await request<unknown>(base,route,{method:"DELETE",token,signal:controller.signal});
        if(!controller.signal.aborted)setStatus(readPushState(value,false));
        return;
      }
      if(!status.available)return;
      const notifications=await import("expo-notifications");
      if(controller.signal.aborted)return;
      if(Platform.OS==="android"){
        await notifications.setNotificationChannelAsync("appointment-updates",{
          name:"Appointment updates",importance:notifications.AndroidImportance.DEFAULT,
          lockscreenVisibility:notifications.AndroidNotificationVisibility.PRIVATE,
        });
      }
      if(controller.signal.aborted)return;
      const permission=await notifications.getPermissionsAsync();
      if(controller.signal.aborted)return;
      const granted=permission.granted||permission.ios?.status===notifications.IosAuthorizationStatus.PROVISIONAL||
        (permission.canAskAgain&&(await notifications.requestPermissionsAsync()).granted);
      if(controller.signal.aborted)return;
      if(!granted){setMessage("Allow notifications in your phone settings, then try again.");return;}
      const {data}=await notifications.getExpoPushTokenAsync({projectId});
      if(controller.signal.aborted)return;
      const value=await request<unknown>(base,route,{
        method:"PUT",token,body:{address:data},signal:controller.signal,
      });
      if(!controller.signal.aborted)setStatus(readPushState(value,true));
    }catch{
      if(!controller.signal.aborted){
        // A lost response may have applied the change. Do not expose an action based on the old preference.
        setStatus(null);setLoadFailed(true);
        setMessage("That change wasn’t confirmed. Check push settings before changing them again.");
      }
    }finally{
      controller.finish();
      if(action.current===controller){
        action.current=null;
        if(!controller.signal.aborted)setBusy(false);
      }
    }
  }

  return <View style={[styles.card,{borderColor:colors.border,backgroundColor:colors.card}]}>
    <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>Push notifications</Text>
    <Text style={{color:colors.text}}>Get a private alert for appointment changes and waitlist offers. It won’t show appointment details.</Text>
    <Text style={{color:colors.text}}>This applies to this sign-in on this device.</Text>
    {status&&!status.available&&<Text style={{color:colors.text}}>Push notifications aren’t available on this server yet.</Text>}
    {checking&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking push settings.</Text>}
    {loadFailed&&<><Text accessibilityRole="alert" style={{color:colors.text}}>Could not confirm push settings. Check again before changing them.</Text>
      <Pressable accessibilityRole="button" disabled={busy||checking} style={[styles.button,{borderColor:colors.border}]}
        onPress={()=>{if(!busy&&!checking){setMessage("");setRefresh(n=>n+1);}}}>
        <Text style={{color:colors.text,fontWeight:"600"}}>Check push settings again</Text>
      </Pressable></>}
    {status?.available&&<Pressable accessibilityRole="button" accessibilityState={{disabled:busy}} disabled={busy}
      style={[styles.button,{borderColor:colors.border}]} onPress={()=>void change()}>
      <Text style={{color:colors.text,fontWeight:"600"}}>{busy?"Saving…":status.enabled?"Turn off push notifications":"Enable push notifications"}</Text>
    </Pressable>}
    {message!==""&&<Text accessibilityRole="alert" style={{color:colors.text}}>{message}</Text>}
  </View>;
}

const styles=StyleSheet.create({
  card:{padding:16,borderWidth:1,borderRadius:18,gap:8},
  heading:{fontSize:16,fontWeight:"700"},
  button:{minHeight:44,borderRadius:12,borderWidth:1,padding:10,justifyContent:"center",alignItems:"center"},
});
