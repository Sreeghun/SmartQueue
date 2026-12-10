import {useTheme} from "@react-navigation/native";
import {useEffect,useState} from "react";
import {Pressable,StyleSheet,Text,View} from "react-native";
import type {Slot} from "../../packages/schedule-client/index";
import {professionalSummaryTtl,publicProfessionalSummaries} from "./lib/public-professionals";

export function ProfessionalDiscovery({rows,tenant,day,timezone,receivedAt,disabled,onSelect}:{
  rows:readonly Slot[];tenant:string;day:string;timezone:string;receivedAt:number;
  disabled:boolean;onSelect:(id:string)=>boolean;
}){
  const {colors}=useTheme();
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState("");
  const [clock,setClock]=useState(Date.now);
  const [filtered,setFiltered]=useState("");
  const now=Math.max(clock,receivedAt);
  const summaries=open?publicProfessionalSummaries(rows,tenant,day,timezone,receivedAt,now):[];
  const current=summaries.find(item=>item.id===selected);
  const until=Math.min(receivedAt+professionalSummaryTtl,...summaries.map(item=>Date.parse(item.next.startsAt)));
  useEffect(()=>{
    if(!open||receivedAt<=0||until<=now)return;
    const timer=setTimeout(()=>setClock(Date.now()),Math.max(1,until-Date.now()+1));
    return ()=>clearTimeout(timer);
  },[open,receivedAt,now,until]);
  const ink={color:colors.text};
  function button(text:string,onPress:()=>void,expanded?:boolean){
    return <Pressable accessibilityRole="button" accessibilityState={{disabled,expanded}} disabled={disabled}
      onPress={onPress} style={[styles.button,{borderColor:colors.border,backgroundColor:colors.card}]}>
      <Text style={[ink,styles.strong]}>{text}</Text>
    </Pressable>;
  }
  return <View style={styles.stack}>
    {button(open?"Hide professional summaries":"View professional summaries",()=>{
      setClock(Date.now());setOpen(!open);setSelected("");setFiltered("");
    },open)}
    {open&&<>
      <Text style={ink}>From available appointments on {day} ({timezone}).</Text>
      {!summaries.length&&<Text accessibilityLiveRegion="polite" style={ink}>No current professional summaries. Choose another date or wait for availability to refresh.</Text>}
      {summaries.map(item=><View key={item.id} style={[styles.stack,styles.card,{borderColor:colors.border,backgroundColor:colors.card}]}>
        {button((item.id===current?.id?"Hide details for ":"About ")+item.name,()=>{
          setClock(Date.now());setSelected(item.id===selected?"":item.id);setFiltered("");
        },item.id===current?.id)}
        {item.id===current?.id&&<>
          <Text style={[ink,styles.strong]}>{item.specialty}</Text>
          <Text style={ink}>Services: {item.services.join(", ")}</Text>
          {item.locations.length>0&&<Text style={ink}>Appointment locations: {item.locations.join(", ")}</Text>}
          <Text style={ink}>Next available time: {item.next.label}</Text>
          {button("Show times for "+item.name,()=>{
            const now=Date.now();
            setClock(now);
            if(publicProfessionalSummaries(rows,tenant,day,timezone,receivedAt,now).some(row=>row.id===item.id)
              &&onSelect(item.id))setFiltered(item.id);
          })}
          {filtered===item.id&&<Text accessibilityLiveRegion="polite" style={ink}>Availability filtered below. No appointment selected.</Text>}
        </>}
      </View>)}
    </>}
  </View>;
}
const styles=StyleSheet.create({
  stack:{gap:8},card:{padding:12,borderWidth:1,borderRadius:14},strong:{fontWeight:"700"},
  button:{minHeight:44,borderWidth:1,borderRadius:14,justifyContent:"center",paddingHorizontal:12,paddingVertical:8},
});
