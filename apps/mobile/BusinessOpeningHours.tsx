import {useEffect,useState} from "react";
import {Linking,Platform,Pressable,Text,View} from "react-native";
import {useTheme} from "@react-navigation/native";
import {request} from "../../packages/schedule-client/index";
import {publicAddressMapsUrl} from "../../packages/schedule-client/public-address-maps";
import {businessProfilePath} from "./lib/saved-paths";
import {branchOpeningHours,businessOpeningHours,openingIntervalLabel,weekdays,type PublishedHours} from "./lib/business-opening-hours";

type Props={base:string;businessId:string;branchName?:string};
export function BusinessOpeningHours({base,businessId,branchName}:Props){
  const [expanded,setExpanded]=useState(false);
  const {colors}=useTheme();
  if(!base)return null;
  const label=branchName?"branch details":"opening hours";
  return <View style={{borderWidth:1,borderColor:colors.border,borderRadius:14,paddingHorizontal:12}}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}} onPress={()=>setExpanded(value=>!value)}
      style={{minHeight:48,justifyContent:"center"}}>
      <Text style={{color:colors.text,fontSize:17,fontWeight:"700"}}>{(expanded?"Hide ":"View ")+label}</Text>
    </Pressable>
    {expanded&&<HoursList key={JSON.stringify([base,businessId,branchName])} base={base} businessId={businessId} branchName={branchName}/>}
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
function HoursList({base,businessId,branchName}:Props){
  const {colors}=useTheme();
  const [result,setResult]=useState<PublishedHours|"unavailable"|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const profile=businessProfilePath(businessId);
    const path=branchName?"/businesses/"+encodeURIComponent(businessId)+"/branches?"+new URLSearchParams({name:branchName}):profile;
    void request<unknown>(base,path,{signal:controller.signal})
      .then(data=>{
        const published=branchName?branchOpeningHours(data,branchName,Date.now()):businessOpeningHours(data,businessId);
        if(!controller.signal.aborted)setResult(published??"unavailable");
      }).catch(()=>{
        if(!controller.signal.aborted)setResult("unavailable");
      });
    return()=>controller.abort();
  },[base,businessId,branchName,attempt]);
  const copy={color:colors.text};
  return <View style={{gap:8,paddingBottom:12}}>
    {result===null?<Text accessibilityLiveRegion="polite" style={copy}>Loading {branchName?"branch ":""}opening hours.</Text>:
      result==="unavailable"?<>
        <Text accessibilityLiveRegion="polite" style={copy}>Could not load {branchName?"branch ":""}opening hours. You can still check appointments.</Text>
        <Pressable accessibilityRole="button" onPress={()=>{setResult(null);setAttempt(value=>value+1);}}
          style={{minHeight:48,justifyContent:"center"}}><Text style={copy}>Retry {branchName?"branch ":""}opening hours</Text></Pressable>
      </>:<>
        {branchName&&<Text style={[copy,{fontWeight:"700"}]}>{branchName}</Text>}
        {branchName&&result.publicAddress&&<PublicAddress key={result.publicAddress} address={result.publicAddress}/>}
        {result.rows.length?<><Text style={copy}>Business-provided hours ({result.timezone}). Check appointment availability for holiday changes.</Text>
        {weekdays.map((day,weekday)=>{
          const intervals=result.rows.filter(row=>row.weekday===weekday);
          return intervals.length>0&&<View key={day} style={{flexDirection:"row",flexWrap:"wrap",justifyContent:"space-between",gap:6}}>
            <Text style={[copy,{fontWeight:"600"}]}>{day}</Text>
            <View style={{gap:3}}>
              {intervals.map(interval=><Text key={interval.opening} style={copy}>{openingIntervalLabel(interval)}</Text>)}
            </View>
          </View>;
        })}
        </>:<Text style={copy}>This {branchName?"branch":"business"} hasn’t published opening hours.</Text>}
      </>}
  </View>;
}
