import {useIsFocused,useTheme} from "@react-navigation/native";
import {useId,useLayoutEffect,useRef,useState} from "react";
import type {ReactNode} from "react";
import {Platform, Pressable, StyleSheet, Text, TextInput, View} from "react-native";
import {tokenLabel,type Booking} from "../../packages/schedule-client/index";
import {appointmentSections} from "../../packages/schedule-client/appointment-history";

const PAST_PAGE_SIZE=5;
const PAST_FILTERS=[{key:"all",label:"All statuses"},{key:"completed",label:"Completed"},
  {key:"cancelled",label:"Cancelled"},{key:"no_show",label:"No-show"},{key:"skipped",label:"Skipped"}] as const;
type PastFilter=typeof PAST_FILTERS[number]["key"];

export function AppointmentHistory({bookings,now,loading,ready,failed,onRefresh,renderBooking,refreshRef,browseAction}:{
  bookings:Booking[];now:number;loading:boolean;ready:boolean;failed:boolean;onRefresh:()=>void;renderBooking:(booking:Booking)=>ReactNode;refreshRef?:React.RefObject<View|null>;browseAction:ReactNode;
}){
  const {colors}=useTheme();
  const focused=useIsFocused();
  const pastOrigin=useRef<Element|null>(null);
  const [showPast,setShowPast]=useState(false);
  const [pastLimit,setPastLimit]=useState(PAST_PAGE_SIZE);
  const [reference,setReference]=useState("");
  const [pastFilter,setPastFilter]=useState<PastFilter>("all");
  const searchInput=useRef<TextInput>(null);
  const regionPrefix=useId();
  const pastRegionId=regionPrefix+"-past";
  const query=reference.trim().toUpperCase();
  const digits=query.match(/^(?:WF-)?(\d+)$/)?.[1];
  const token=digits?tokenLabel(Number(digits)):null;
  const sections=appointmentSections(bookings,now);
  const filtering=pastFilter!=="all";
  const referenceMatches=sections[2].items.filter(booking=>
    !query||(token!==null&&token!=="Token unavailable"&&tokenLabel(booking.token_number)===token));
  const past=filtering?referenceMatches.filter(booking=>booking.status===pastFilter):referenceMatches;
  const currentHistory=ready&&!failed&&!loading;
  const hiddenByStatus=!!query&&filtering&&!past.length&&referenceMatches.length>0;
  const shown=Math.min(pastLimit,past.length);
  const morePast=shown<past.length;
  const hasPast=sections[2].items.length>0;
  useLayoutEffect(()=>{
    if(Platform.OS!=="web")return;
    if(!focused){pastOrigin.current=null;return;}
    if(hasPast||!currentHistory)return;
    const origin=pastOrigin.current;
    pastOrigin.current=null;
    if(origin&&!origin.isConnected&&document.activeElement===document.body){
      const refresh=refreshRef?.current as unknown as HTMLElement|null;
      refresh?.focus({preventScroll:true});
      refresh?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[currentHistory,focused,hasPast,refreshRef]);
  return <View style={styles.stack}>
    <Pressable ref={refreshRef} accessibilityRole="button" accessibilityState={{disabled:loading}} aria-busy={loading} onPress={()=>{if(!loading)onRefresh();}}
      style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
      <Text style={{color:colors.text,fontWeight:"600"}}>{loading?"Refreshing appointments…":"Refresh appointments"}</Text>
    </Pressable>
    {loading?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Checking your appointments.</Text>
      :failed?<Text accessibilityRole="alert" style={{color:colors.text}}>Could not refresh appointments. {bookings.length?"Last loaded visits are read-only.":"Try refreshing again."}</Text>
      :!ready?<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>Loading your appointments…</Text>
      :!bookings.length?<View style={styles.stack}>
        <Text accessibilityLiveRegion="polite" style={{color:colors.text}}>No appointments booked yet.</Text>
        {browseAction}
      </View>:null}
    {sections.filter(section=>section.key!=="past"&&section.items.length>0).map(section=>{
      const headingId=regionPrefix+"-"+section.key;
      return <View key={section.key} style={styles.stack}
        {...(Platform.OS==="web"?{role:"region" as const,"aria-labelledby":headingId}:{})}>
        <Text nativeID={Platform.OS==="web"?headingId:undefined} accessibilityRole="header"
          style={[styles.heading,{color:colors.text}]}>{section.title} ({section.items.length})</Text>
        {section.items.map(renderBooking)}
      </View>;
    })}
    {currentHistory&&bookings.length>0&&sections[0].items.length+sections[1].items.length===0&&<View style={styles.stack}>
      <Text style={{color:colors.text}}>No active or upcoming appointments.</Text>
      {browseAction}
    </View>}
    {hasPast&&<View style={styles.stack} {...(Platform.OS==="web"?{
      onFocus:()=>{pastOrigin.current=document.activeElement;},
      onBlur:()=>{if(pastOrigin.current?.isConnected)pastOrigin.current=null;},
    }:{})}>
      <Pressable accessibilityRole="button" accessibilityState={{expanded:showPast}} aria-expanded={showPast}
        {...(Platform.OS==="web"&&showPast?{"aria-controls":pastRegionId}:{})} onPress={()=>{setShowPast(!showPast);if(showPast){setPastLimit(PAST_PAGE_SIZE);setReference("");setPastFilter("all");}}} style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
        <Text style={[styles.heading,{color:colors.text}]}>{showPast?"Hide":"Show"} past appointments ({sections[2].items.length})</Text>
      </Pressable>
      {showPast&&<View style={styles.stack}
        {...(Platform.OS==="web"?{role:"region" as const,"aria-label":"Past appointments",nativeID:pastRegionId}:{})}>
        <Text style={{color:colors.text,fontWeight:"600"}}>Filter past appointments by status</Text>
        <View style={styles.filters}>{PAST_FILTERS.map(({key,label})=>{
          const selected=pastFilter===key;
          return <Pressable key={key} accessibilityRole="button" accessibilityLabel={label+" filter"}
            accessibilityState={{selected}} aria-pressed={selected}
            onPress={()=>{setPastFilter(key);setPastLimit(PAST_PAGE_SIZE);}}
            style={[styles.filter,{borderColor:selected?colors.primary:colors.border,backgroundColor:colors.card}]}>
            <Text style={{color:colors.text,fontWeight:selected?"700":"500"}}>{label}</Text>
          </Pressable>;
        })}</View>
        <Text style={{color:colors.text,fontWeight:"600"}}>Find a past appointment by reference</Text>
        <TextInput ref={searchInput} accessibilityLabel="Past appointment reference" placeholder="e.g. WF-0042"
          placeholderTextColor={colors.text} autoCapitalize="characters" autoCorrect={false} maxLength={24}
          style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card,color:colors.text}]}
          value={reference} onChangeText={value=>{setReference(value);setPastLimit(PAST_PAGE_SIZE);}}/>
        {!!query&&<Pressable accessibilityRole="button" onPress={()=>{searchInput.current?.focus();setReference("");setPastLimit(PAST_PAGE_SIZE);}}
          style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
          <Text style={{color:colors.text,fontWeight:"600"}}>Clear reference search</Text>
        </Pressable>}
        <Text accessibilityLiveRegion="polite" style={{color:colors.text}}>
          {query&&(!token||token==="Token unavailable")?"Enter a reference like WF-0042 or just its number."
            :!query&&!filtering?`Showing ${shown} of ${past.length} past appointments, newest first.`
            :past.length?`Showing ${shown} of ${past.length} matching past appointments.`
            :hiddenByStatus?(currentHistory?"This reference matches a past appointment outside the selected status."
              :"This reference matches a past appointment in the last loaded history, outside the selected status.")
            :!currentHistory?(loading?"No match in the last loaded history. Still checking.":"No match in the last loaded history. Refresh to check again.")
            :filtering?"No past appointments match the selected filters."
            :"No past appointments match this reference."}
        </Text>
        {hiddenByStatus&&<Pressable accessibilityRole="button" onPress={()=>{
          searchInput.current?.focus();setPastFilter("all");setPastLimit(PAST_PAGE_SIZE);
        }} style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
          <Text style={{color:colors.text,fontWeight:"600"}}>Search all statuses</Text>
        </Pressable>}
        {past.length>PAST_PAGE_SIZE&&<Pressable
          accessibilityRole="button"
          onPress={()=>setPastLimit(morePast?shown+PAST_PAGE_SIZE:PAST_PAGE_SIZE)}
          style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
          <Text style={{color:colors.text,fontWeight:"600"}}>
            {morePast?"Show older appointments":"Show latest five only"}
          </Text>
        </Pressable>}
        {past.slice(0,shown).map(renderBooking)}
      </View>}
    </View>}
  </View>;
}
const styles=StyleSheet.create({stack:{gap:12},filters:{flexDirection:"row",flexWrap:"wrap",gap:8},filter:{minHeight:44,maxWidth:"100%",borderWidth:1,borderRadius:14,paddingHorizontal:12,paddingVertical:8,justifyContent:"center"},heading:{fontSize:18,fontWeight:"700"},control:{borderWidth:1,borderRadius:14,minHeight:48,padding:12,justifyContent:"center"}});
