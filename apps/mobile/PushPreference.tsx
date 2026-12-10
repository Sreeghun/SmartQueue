import {useIsFocused,useTheme} from "@react-navigation/native";
import {useEffect,useRef,useState} from "react";
import {Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {request} from "../../packages/schedule-client/index";

const route="/account/mobile-push";
const projectId=process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
type PushState={available:boolean;enabled:boolean};

export function PushPreference({base,token}:{base:string;token:string}){
  const focused=useIsFocused();
  const {colors}=useTheme();
  const [status,setStatus]=useState<PushState|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const action=useRef<AbortController|null>(null);
  useEffect(()=>()=>{
    action.current?.abort();
  },[]);
  useEffect(()=>{
    if(Platform.OS==="web"||!projectId||!focused||busy)return;
    const controller=new AbortController();
    request<PushState>(base,route,{token,signal:controller.signal}).then(
      value=>{if(!controller.signal.aborted)setStatus(value);},
      ()=>{if(!controller.signal.aborted){setStatus(null);setMessage("Could not check push settings.");}},
    );
    return ()=>controller.abort();
  },[base,token,focused,busy]);
  if(Platform.OS==="web"||!projectId)return null;

  async function change(){
    if(!focused||!status||action.current)return;
    const controller=new AbortController();
    action.current=controller;
    setBusy(true);setMessage("");
    try{
      if(status.enabled){
        setStatus(await request<PushState>(base,route,{method:"DELETE",token,signal:controller.signal}));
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
      setStatus(await request<PushState>(base,route,{
        method:"PUT",token,body:{address:data},signal:controller.signal,
      }));
    }catch{
      if(!controller.signal.aborted)setMessage("That change wasn’t confirmed. Check your connection and try again.");
    }finally{
      if(action.current===controller)action.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <View style={[styles.card,{borderColor:colors.border,backgroundColor:colors.card}]}>
    <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>Push notifications</Text>
    <Text style={{color:colors.text}}>Get a private alert for appointment changes and waitlist offers. It won’t show appointment details.</Text>
    <Text style={{color:colors.text}}>This applies to this sign-in on this device.</Text>
    {status&&!status.available&&<Text style={{color:colors.text}}>Push notifications aren’t available on this server yet.</Text>}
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
