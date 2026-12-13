import {useCallback,useEffect,useId,useRef,useState} from "react";
import {AppState,Linking,Platform,Pressable,Text,View} from "react-native";
import {useTheme} from "@react-navigation/native";
import {formatTime,request} from "../../packages/schedule-client/index";
import {publicAddressMapsUrl} from "../../packages/schedule-client/public-address-maps";
import {businessProfilePath} from "./lib/saved-paths";
import {branchHintDeadline,branchOpeningHours,businessOpeningHours,openingIntervalLabel,weekdays,type PublishedHours} from "./lib/business-opening-hours";

const hoursReadDeadlineMs=10_000;

type Props={base:string;businessId:string;branchName?:string;onSeeTimes?:()=>void};
export function BusinessOpeningHours({base,businessId,branchName,onSeeTimes}:Props){
  const [expanded,setExpanded]=useState(false);
  const detailsId=useId();
  const {colors}=useTheme();
  if(!base)return null;
  const label=branchName?"branch details":"opening hours";
  return <View style={{borderWidth:1,borderColor:colors.border,borderRadius:14,paddingHorizontal:12}}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}}
      {...(Platform.OS==="web"?{"aria-expanded":expanded,"aria-controls":expanded?detailsId:undefined}:{})}
      onPress={()=>setExpanded(value=>!value)}
      style={{minHeight:48,justifyContent:"center"}}>
      <Text style={{color:colors.text,fontSize:17,fontWeight:"700"}}>{(expanded?"Hide ":"View ")+label}</Text>
    </Pressable>
    {expanded&&<HoursList key={JSON.stringify([base,businessId,branchName])} base={base} businessId={businessId} branchName={branchName} onSeeTimes={onSeeTimes} detailsId={detailsId}/>}
  </View>;
}
function PublicAddress({address}:{address:string}){
  const {colors}=useTheme();
  const [failed,setFailed]=useState(false);
  const url=publicAddressMapsUrl(address);
  function openMaps(){
    if(!url)return;
    if(Platform.OS==="web"){
      if(typeof window!=="undefined")window.open(url,"_blank","noopener,noreferrer");
      return;
    }
    setFailed(false);
    void Linking.openURL(url).catch(()=>setFailed(true));
  }
  const copy={color:colors.text};
  return <View style={{gap:3}}>
    <Text style={[copy,{fontWeight:"600"}]}>Business-provided address</Text>
    <Text style={copy}>{address}</Text>
    {url&&<>
      <Pressable accessibilityRole="link" accessibilityLabel="Search in Google Maps" accessibilityHint="Opens an external map search" onPress={openMaps}
        style={{minHeight:48,alignSelf:"flex-start",justifyContent:"center",paddingVertical:8,paddingRight:12}}>
        <Text style={[copy,{fontWeight:"600",textDecorationLine:"underline"}]}>Search in Google Maps</Text>
        <Text style={copy}>Opens externally</Text>
      </Pressable>
      {failed&&<Text accessibilityLiveRegion="polite" style={copy}>Could not open Google Maps. The address is shown above.</Text>}
    </>}
  </View>;
}
function HoursList({base,businessId,branchName,onSeeTimes,detailsId}:Props&{detailsId:string}){
  const {colors}=useTheme();
  const [result,setResult]=useState<{hours:PublishedHours;receivedAt:number}|"unavailable"|null>(null);
  const [busy,setBusy]=useState(false);
  const [expired,setExpired]=useState(false);
  const [retryFocused,setRetryFocused]=useState(false);
  const pending=useRef<AbortController|null>(null);
  const load=useCallback(async()=>{
    if(pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);
    const timer=setTimeout(()=>{
      if(pending.current!==controller)return;
      pending.current=null;
      controller.abort();
      setResult("unavailable");
      setBusy(false);
    },hoursReadDeadlineMs);
    try{
      const path=branchName?"/businesses/"+encodeURIComponent(businessId)+"/branches?"+new URLSearchParams({name:branchName}):businessProfilePath(businessId);
      let data:unknown;
      if(branchName){
        const reply=await fetch(base.replace(/\/$/,"")+"/api/v1"+path,{
          method:"GET",headers:{Accept:"application/json"},cache:"no-store",credentials:"omit",redirect:"error",signal:controller.signal,
        });
        if(!reply.ok||reply.redirected)throw new Error("Branch data unavailable");
        data=await reply.json();
      }else data=await request<unknown>(base,path,{signal:controller.signal});
      const receivedAt=Date.now();
      const published=branchName?branchOpeningHours(data,branchName,receivedAt):businessOpeningHours(data,businessId);
      if(!controller.signal.aborted){setExpired(false);setResult(published?{hours:published,receivedAt}:"unavailable");}
    }catch{
      if(!controller.signal.aborted)setResult("unavailable");
    }finally{
      clearTimeout(timer);
      if(pending.current===controller){pending.current=null;setBusy(false);}
    }
  },[base,businessId,branchName]);
  useEffect(()=>{
    const timer=setTimeout(()=>void load(),0);
    return ()=>{clearTimeout(timer);pending.current?.abort();pending.current=null;};
  },[load]);
  const resultHours=result&&result!=="unavailable"?result.hours:null;
  const next=resultHours?.nextAppointment;
  const deadline=next&&result&&result!=="unavailable"?branchHintDeadline(next,result.receivedAt):0;
  useEffect(()=>{
    if(!deadline)return;
    const expire=()=>{if(Date.now()>=deadline)setExpired(true);};
    const timer=setTimeout(expire,Math.max(0,deadline-Date.now()));
    const subscription=AppState.addEventListener("change",state=>{if(state==="active")expire();});
    return ()=>{clearTimeout(timer);subscription.remove();};
  },[deadline]);
  const copy={color:colors.text};
  return <View nativeID={Platform.OS==="web"?detailsId:undefined} style={{gap:8,paddingBottom:12}}>
    {(busy||result===null)&&<Text accessibilityLiveRegion="polite" style={copy}>Loading {branchName?"branch details":"opening hours"}.</Text>}
    {!busy&&result==="unavailable"&&<Text accessibilityRole="alert" style={copy}>Could not load {branchName?"branch ":""}opening hours. You can still check appointments.</Text>}
    {resultHours&&<>
        {branchName&&<Text style={[copy,{fontWeight:"700"}]}>{branchName}</Text>}
        {next&&!busy&&(expired?<Text accessibilityLiveRegion="polite" style={copy}>The next appointment needs a fresh check.</Text>:<View style={{gap:3}}>
          <Text style={[copy,{fontWeight:"600"}]}>Next published appointment</Text>
          <Text style={copy}>{formatTime(next,resultHours.timezone)} ({resultHours.timezone})</Text>
          <Text style={copy}>Check the available times to book.</Text>
        </View>)}
        {branchName&&resultHours.publicAddress&&<PublicAddress key={resultHours.publicAddress} address={resultHours.publicAddress}/>}
        {resultHours.rows.length?<><Text style={copy}>Business-provided hours ({resultHours.timezone}). Check appointment availability for holiday changes.</Text>
        {weekdays.map((day,weekday)=>{
          const intervals=resultHours.rows.filter(row=>row.weekday===weekday);
          return intervals.length>0&&<View key={day} style={{flexDirection:"row",flexWrap:"wrap",justifyContent:"space-between",gap:6}}>
            <Text style={[copy,{fontWeight:"600"}]}>{day}</Text>
            <View style={{gap:3}}>
              {intervals.map(interval=><Text key={interval.opening} style={copy}>{openingIntervalLabel(interval)}</Text>)}
            </View>
          </View>;
        })}
        </>:<Text style={copy}>This {branchName?"branch":"business"} hasn’t published opening hours.</Text>}
      </>}
    {branchName&&onSeeTimes&&<Pressable accessibilityRole="button" accessibilityLabel="Go to available times" onPress={onSeeTimes}
      style={{minHeight:48,borderWidth:1,borderColor:colors.border,borderRadius:12,paddingHorizontal:12,paddingVertical:10,justifyContent:"center"}}>
      <Text style={[copy,{fontWeight:"600"}]}>Go to available times</Text>
    </Pressable>}
    {(result==="unavailable"||expired||retryFocused)&&<Pressable accessibilityRole="button" aria-busy={busy}
      onFocus={()=>setRetryFocused(true)} onBlur={()=>setRetryFocused(false)}
      onPress={()=>{if(!busy)void load();}} style={{minHeight:48,justifyContent:"center"}}>
      <Text style={[copy,{fontWeight:"600"}]}>{expired?"Check branch details again":`Retry ${branchName?"branch ":""}opening hours`}</Text>
    </Pressable>}
  </View>;
}
