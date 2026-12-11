import {useTheme} from "@react-navigation/native";
import {useRef,useState} from "react";
import type {ReactNode} from "react";
import {Pressable, StyleSheet, Text, TextInput, View} from "react-native";
import {tokenLabel,type Booking} from "../../packages/schedule-client/index";
import {appointmentSections} from "../../packages/schedule-client/appointment-history";

const PAST_PAGE_SIZE=5;

export function AppointmentHistory({bookings,now,loading,ready,failed,onRefresh,renderBooking,refreshRef,emptyAction}:{
  bookings:Booking[];now:number;loading:boolean;ready:boolean;failed:boolean;onRefresh:()=>void;renderBooking:(booking:Booking)=>ReactNode;refreshRef?:React.Ref<View>;emptyAction:ReactNode;
}){
  const {colors}=useTheme();
  const [showPast,setShowPast]=useState(false);
  const [pastLimit,setPastLimit]=useState(PAST_PAGE_SIZE);
  const [reference,setReference]=useState("");
  const searchInput=useRef<TextInput>(null);
  const query=reference.trim().toUpperCase();
  const digits=query.match(/^(?:WF-)?(\d+)$/)?.[1];
  const token=digits?tokenLabel(Number(digits)):null;
  const sections=appointmentSections(bookings,now);
  const past=query?sections[2].items.filter(booking=>tokenLabel(booking.token_number)===token&&token!=="Token unavailable"):sections[2].items;
  const shown=Math.min(pastLimit,past.length);
  const morePast=shown<past.length;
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
        {emptyAction}
      </View>:null}
    {sections.filter(section=>section.key!=="past"&&section.items.length>0).map(section=><View key={section.key} style={styles.stack}>
      <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>{section.title} ({section.items.length})</Text>
      {section.items.map(renderBooking)}
    </View>)}
    {ready&&!failed&&bookings.length>0&&sections[0].items.length+sections[1].items.length===0&&<Text style={{color:colors.text}}>No active or upcoming appointments.</Text>}
    {sections[2].items.length>0&&<View style={styles.stack}>
      <Pressable accessibilityRole="button" accessibilityState={{expanded:showPast}} aria-expanded={showPast} onPress={()=>{setShowPast(!showPast);if(showPast){setPastLimit(PAST_PAGE_SIZE);setReference("");}}} style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
        <Text style={[styles.heading,{color:colors.text}]}>{showPast?"Hide":"Show"} past appointments ({sections[2].items.length})</Text>
      </Pressable>
      {showPast&&<>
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
          {!query?`Showing ${shown} of ${past.length} past appointments, newest first.`
            :!token||token==="Token unavailable"?"Enter a reference like WF-0042 or just its number."
            :past.length?`Showing ${shown} of ${past.length} matching past appointments.`
            :failed||loading||!ready?"No match in the last loaded history. Refresh to check again."
            :"No past appointments match this reference."}
        </Text>
        {past.length>PAST_PAGE_SIZE&&<Pressable
          accessibilityRole="button"
          onPress={()=>setPastLimit(morePast?shown+PAST_PAGE_SIZE:PAST_PAGE_SIZE)}
          style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
          <Text style={{color:colors.text,fontWeight:"600"}}>
            {morePast?"Show older appointments":"Show latest five only"}
          </Text>
        </Pressable>}
        {past.slice(0,shown).map(renderBooking)}
      </>}
    </View>}
  </View>;
}
const styles=StyleSheet.create({stack:{gap:12},heading:{fontSize:18,fontWeight:"700"},control:{borderWidth:1,borderRadius:14,minHeight:48,padding:12,justifyContent:"center"}});
