import {useTheme} from "@react-navigation/native";
import {useState} from "react";
import type {ReactNode} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import type {Booking} from "../../packages/schedule-client/index";
import {appointmentSections} from "../../packages/schedule-client/appointment-history";

const PAST_PAGE_SIZE=5;

export function AppointmentHistory({bookings,now,loading,ready,failed,onRefresh,renderBooking,refreshRef,emptyAction}:{
  bookings:Booking[];now:number;loading:boolean;ready:boolean;failed:boolean;onRefresh:()=>void;renderBooking:(booking:Booking)=>ReactNode;refreshRef?:React.Ref<View>;emptyAction:ReactNode;
}){
  const {colors}=useTheme();
  const [showPast,setShowPast]=useState(false);
  const [pastLimit,setPastLimit]=useState(PAST_PAGE_SIZE);
  const sections=appointmentSections(bookings,now);
  const past=sections[2].items;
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
      <Pressable accessibilityRole="button" accessibilityState={{expanded:showPast}} aria-expanded={showPast} onPress={()=>{setShowPast(!showPast);if(showPast)setPastLimit(PAST_PAGE_SIZE);}} style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
        <Text style={[styles.heading,{color:colors.text}]}>{showPast?"Hide":"Show"} past appointments ({sections[2].items.length})</Text>
      </Pressable>
      {showPast&&<>
        <Text accessibilityLiveRegion="polite" style={{color:colors.text}}>
          Showing {shown} of {past.length} past appointments, newest first.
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
