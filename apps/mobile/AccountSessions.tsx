import {useTheme} from "@react-navigation/native";
import {useEffect,useRef,useState} from "react";
import {AppState,Pressable,StyleSheet,Text,View} from "react-native";
import {ApiFailure,formatTime} from "../../packages/schedule-client/index";
import {listAccountSessions,revokeAccountSession} from "./lib/account-sessions";
import type {AccountSession} from "./lib/account-sessions";

export function AccountSessions({base,token,onExpired}:{base:string;token:string;onExpired:()=>void}){
  const {colors}=useTheme();
  const [rows,setRows]=useState<AccountSession[]|null>(null);
  const [confirm,setConfirm]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{
    const subscription=AppState.addEventListener("change",state=>{
      if(state==="active")return;
      pending.current?.abort();pending.current=null;
      setRows(null);setConfirm(null);setBusy(false);setNotice("");
    });
    return ()=>{subscription.remove();pending.current?.abort();pending.current=null;};
  },[]);
  async function run(target?:AccountSession){
    if(pending.current)return;
    const controller=new AbortController();pending.current=controller;
    setBusy(true);setRows(null);setConfirm(null);setNotice("");
    const timer=setTimeout(()=>controller.abort(),10000);
    try{
      if(target)await revokeAccountSession(base,token,target,controller.signal);
      const updated=await listAccountSessions(base,token,controller.signal);
      if(controller.signal.aborted)return;
      setRows(updated);
      if(target)setNotice("Session revoked. Active sessions refreshed.");
    }catch(error){
      if(pending.current!==controller)return;
      if(error instanceof ApiFailure&&error.status===401){onExpired();return;}
      setNotice(target?"Revocation or refresh was not confirmed. Refresh the list before retrying.":"Could not load active sessions. Try again.");
    }finally{
      clearTimeout(timer);
      if(pending.current===controller){pending.current=null;setBusy(false);}
    }
  }
  function action(label:string,press:()=>void){return <Pressable accessibilityRole="button" accessibilityState={{disabled:busy}} disabled={busy} onPress={press} style={[styles.button,{borderColor:colors.border,opacity:busy?.55:1}]}><Text style={{color:colors.text,fontWeight:"600"}}>{label}</Text></Pressable>;}
  return <View style={[styles.panel,{backgroundColor:colors.card,borderColor:colors.border}]}>
    <Text style={{color:colors.text,fontSize:22,fontWeight:"700"}}>Account security</Text>
    <Text style={{color:colors.text}}>Review up to 50 active sign-ins across web and mobile. Revoke any other session you do not recognize.</Text>
    {action(busy?"Checking sessions…":rows?"Refresh sessions":"Review active sessions",()=>void run())}
    {notice!==""&&<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>{notice}</Text>}
    {rows?.map(row=><View key={row.session_id} style={[styles.entry,{borderColor:colors.border}]}>
      <Text style={{color:colors.text,fontWeight:"700"}}>{row.current?"This session":"Other session"}</Text>
      <Text style={{color:colors.text}}>Started {formatTime(row.created_at)} · Expires {formatTime(row.expires_at)}</Text>
      {!row.current&&(confirm===row.session_id?<>
        <Text style={{color:colors.text}}>Revoke this sign-in? It will need to authenticate again.</Text>
        {action("Confirm revocation",()=>void run(row))}{action("Keep session",()=>setConfirm(null))}
      </>:action("Review revocation",()=>setConfirm(row.session_id)))}
    </View>)}
  </View>;
}
const styles=StyleSheet.create({panel:{borderWidth:1,borderRadius:18,padding:16,gap:12},entry:{borderTopWidth:1,paddingTop:12,gap:8},button:{borderWidth:1,borderRadius:14,padding:12,minHeight:44,alignItems:"center"}});
