import {useEffect,useState} from "react";
import {Pressable,Text,View} from "react-native";
import {useTheme} from "@react-navigation/native";
import {request} from "../../packages/schedule-client/index";
import {businessProfilePath} from "./lib/saved-paths";
import {businessOpeningHours,weekdays,type PublishedHours} from "./lib/business-opening-hours";

export function BusinessOpeningHours({base,businessId}:{base:string;businessId:string}){
  const [expanded,setExpanded]=useState(false);
  const {colors}=useTheme();
  if(!base)return null;
  return <View style={{borderWidth:1,borderColor:colors.border,borderRadius:14,paddingHorizontal:12}}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}} onPress={()=>setExpanded(value=>!value)}
      style={{minHeight:48,justifyContent:"center"}}>
      <Text style={{color:colors.text,fontSize:17,fontWeight:"700"}}>{expanded?"Hide opening hours":"View opening hours"}</Text>
    </Pressable>
    {expanded&&<HoursList key={businessId} base={base} businessId={businessId}/>}
  </View>;
}
function HoursList({base,businessId}:{base:string;businessId:string}){
  const {colors}=useTheme();
  const [result,setResult]=useState<PublishedHours|"unavailable"|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    void request<unknown>(base,businessProfilePath(businessId),{signal:controller.signal})
      .then(data=>{
        if(!controller.signal.aborted)setResult(businessOpeningHours(data,businessId)??"unavailable");
      }).catch(()=>{
        if(!controller.signal.aborted)setResult("unavailable");
      });
    return()=>controller.abort();
  },[base,businessId,attempt]);
  const copy={color:colors.text};
  return <View style={{gap:8,paddingBottom:12}}>
    {result===null?<Text accessibilityLiveRegion="polite" style={copy}>Loading opening hours.</Text>:
      result==="unavailable"?<>
        <Text accessibilityLiveRegion="polite" style={copy}>Could not load opening hours. You can still check appointments.</Text>
        <Pressable accessibilityRole="button" onPress={()=>{setResult(null);setAttempt(value=>value+1);}}
          style={{minHeight:48,justifyContent:"center"}}><Text style={copy}>Retry opening hours</Text></Pressable>
      </>:result.rows.length?<><Text style={copy}>Business-provided hours ({result.timezone}). Check appointment availability for holiday changes.</Text>
        {result.rows.map(row=><View key={row.weekday} style={{flexDirection:"row",flexWrap:"wrap",justifyContent:"space-between",gap:6}}>
          <Text style={[copy,{fontWeight:"600"}]}>{weekdays[row.weekday]}</Text>
          <Text style={copy}>{row.opening}–{row.closing}</Text>
        </View>)}
      </>:<Text style={copy}>This business hasn’t published opening hours.</Text>}
  </View>;
}
