import {useTheme} from "@react-navigation/native";
import {useCallback,useEffect,useId,useRef,useState} from "react";
import {AppState,Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {ApiFailure,formatTime} from "../../packages/schedule-client/index";
import {listAccountSessions,revokeAccountSession} from "./lib/account-sessions";
import type {AccountSession} from "./lib/account-sessions";

type Props={base:string;token:string;focused:boolean;onExpired:(restoreFocus:boolean)=>void};
type Snapshot={rows:AccountSession[];expiresAt:number;notice?:string};
type Review={snapshot:Snapshot;id:string};
const unverifiedRevocation="Revocation could not be verified. Check sessions again.";
const expiredList="An active session expired. Check the list again before revoking.";

export function AccountSessions(props:Props){
  return <ScopedSessions key={JSON.stringify([props.base,props.token])} {...props}/>;
}

function ScopedSessions({base,token,focused,onExpired}:Props){
  const {colors}=useTheme();
  const sessionTimingPrefix=useId();
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [review,setReview]=useState<Review|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [hidden,setHidden]=useState(false);
  const pending=useRef<AbortController|null>(null);
  const acceptedRevocation=useRef<{target:string;current:string}|null>(null);
  const panel=useRef<View>(null);
  const refreshButton=useRef<View>(null);
  const keepButton=useRef<View>(null);
  const reviewButtons=useRef(new Map<string,View>());
  const returnFocus=useRef<string|null>(null);
  const restoreRefresh=useRef(false);
  const hideFocus=useRef(false);
  const hideButton=useRef<View>(null);
  const pageActive=useRef(true);

  const suspend=useCallback(()=>{
    if(Platform.OS==="web"&&document.activeElement!==refreshButton.current&&
      (panel.current as unknown as HTMLElement|null)?.contains(document.activeElement)) {
      restoreRefresh.current=true;
    }
    pending.current?.abort();pending.current=null;
    setSnapshot(null);setReview(null);setBusy(false);setError(acceptedRevocation.current?unverifiedRevocation:"");setHidden(false);
    hideFocus.current=false;
    returnFocus.current=null;
  },[]);
  useEffect(()=>{
    if(!focused){suspend();restoreRefresh.current=false;}
  },[focused,suspend]);

  useEffect(()=>{
    const subscription=AppState.addEventListener("change",state=>{if(state!=="active")suspend();});
    function resume(){
      if(document.visibilityState!=="visible"||!pageActive.current||!restoreRefresh.current)return;
      restoreRefresh.current=false;
      if(document.activeElement===document.body)refreshButton.current?.focus();
    }
    function pagehide(){pageActive.current=false;suspend();}
    function pageshow(){pageActive.current=true;resume();}
    function visibility(){if(document.visibilityState==="visible")resume();else suspend();}
    if(Platform.OS==="web"){
      window.addEventListener("pagehide",pagehide);
      window.addEventListener("pageshow",pageshow);
      document.addEventListener("visibilitychange",visibility);
    }
    return ()=>{
      subscription.remove();pending.current?.abort();pending.current=null;
      if(Platform.OS==="web"){
        window.removeEventListener("pagehide",pagehide);
        window.removeEventListener("pageshow",pageshow);
        document.removeEventListener("visibilitychange",visibility);
      }
    };
  },[suspend]);

  useEffect(()=>{
    if(Platform.OS!=="web")return;
    if(hideFocus.current){
      hideFocus.current=false;
      if(document.activeElement===document.body)refreshButton.current?.focus();
    }
    if(review&&document.activeElement===document.body)keepButton.current?.focus();
    if(!review&&returnFocus.current){
      if(document.activeElement===document.body)reviewButtons.current.get(returnFocus.current)?.focus();
      returnFocus.current=null;
    }
    if(!review&&(busy||error)&&restoreRefresh.current){
      if(document.activeElement===document.body)refreshButton.current?.focus();
      restoreRefresh.current=false;
    }
  },[review,busy,error,hidden]);

  useEffect(()=>{
    if(!snapshot)return;
    const {expiresAt}=snapshot;
    let timer:ReturnType<typeof setTimeout>;
    function checkExpiry(){
      const remaining=expiresAt-Date.now();
      if(remaining>0){timer=setTimeout(checkExpiry,Math.min(remaining,2_147_483_647));return;}
      if(pending.current)return;
      restoreRefresh.current=Platform.OS==="web"&&Boolean((panel.current as unknown as HTMLElement|null)?.contains(document.activeElement));
      setSnapshot(null);setReview(null);setError(expiredList);
    }
    timer=setTimeout(checkExpiry,Math.min(2_147_483_647,Math.max(0,expiresAt-Date.now())));
    return ()=>clearTimeout(timer);
  },[snapshot]);

  function reviewOther(id:string){
    if(pending.current||!snapshot||snapshot.expiresAt<=Date.now()||
      !snapshot.rows.some(row=>row.session_id===id&&!row.current))return;
    setReview({snapshot,id});
  }
  function keep(){
    if(!review)return;
    returnFocus.current=review.id;
    setReview(null);
  }
  function reviewKey(event:{key:string;preventDefault:()=>void;stopPropagation:()=>void}){
    if(event.key!=="Escape"||!review||pending.current)return;
    event.preventDefault();event.stopPropagation();keep();
  }
  function hide(){
    if(!snapshot||pending.current)return;
    hideFocus.current=Platform.OS==="web"&&document.activeElement===(hideButton.current as unknown as HTMLElement|null);
    returnFocus.current=null;
    restoreRefresh.current=false;
    setSnapshot(null);setReview(null);setError("");setHidden(true);
  }
  async function run(target?:AccountSession){
    if(!focused||pending.current||(Platform.OS==="web"&&(!pageActive.current||document.visibilityState!=="visible")))return;
    if(target){
      if(acceptedRevocation.current)return;
      const verified=review?.snapshot===snapshot&&review.id===target.session_id&&snapshot?.rows.find(row=>row.session_id===target.session_id);
      if(!verified||verified.current||snapshot.expiresAt<=Date.now()){
        setSnapshot(null);setReview(null);setError("This session list has changed. Check again before revoking.");
        return;
      }
      restoreRefresh.current=Platform.OS==="web"&&document.activeElement!==document.body;
    }
    const activeID=target?snapshot?.rows.find(row=>row.current)?.session_id.toLowerCase():undefined;
    if(target&&!activeID)return;
    const controller=new AbortController();pending.current=controller;
    setBusy(true);setSnapshot(null);setReview(null);setError("");setHidden(false);
    const timer=setTimeout(()=>controller.abort(),10000);
    try{
      if(target&&activeID){
        await revokeAccountSession(base,token,target,controller.signal);
        if(pending.current!==controller||controller.signal.aborted)return;
        acceptedRevocation.current={target:target.session_id.toLowerCase(),current:activeID};
      }
      if(pending.current!==controller||controller.signal.aborted)return;
      const updated=await listAccountSessions(base,token,controller.signal);
      if(pending.current!==controller||controller.signal.aborted)return;
      const accepted=acceptedRevocation.current;
      if(accepted&&(updated.some(row=>row.session_id.toLowerCase()===accepted.target)||
        updated.find(row=>row.current)?.session_id.toLowerCase()!==accepted.current)){
        setError(unverifiedRevocation);
        return;
      }
      const expiresAt=Math.min(...updated.map(row=>Date.parse(row.expires_at)));
      if(expiresAt<=Date.now()){
        setError(accepted?unverifiedRevocation:expiredList);
        return;
      }
      acceptedRevocation.current=null;
      setSnapshot({rows:updated,expiresAt,notice:accepted?"Session revoked. Active sessions refreshed.":undefined});
    }catch(cause){
      if(pending.current!==controller)return;
      if(cause instanceof ApiFailure&&cause.status===401){
        const active=Platform.OS==="web"?document.activeElement:null;
        const restoreFocus=!!active&&(
          Boolean((panel.current as unknown as HTMLElement|null)?.contains(active))||
          (restoreRefresh.current&&active===document.body)
        );
        onExpired(restoreFocus);
        return;
      }
      setError(acceptedRevocation.current?unverifiedRevocation:target
        ?"Revocation not confirmed. Check sessions before trying again.":"Session list unavailable. Check again.");
    }finally{
      clearTimeout(timer);
      if(pending.current===controller){pending.current=null;setBusy(false);}
    }
  }

  if(!focused)return null;
  const controls=[styles.button,{borderColor:colors.border}];
  const text={color:colors.text};
  return <View ref={panel} style={[styles.panel,{backgroundColor:colors.card,borderColor:colors.border}]}>
    <Text accessibilityRole="header" style={[text,{fontSize:22,fontWeight:"700"}]}>Account security</Text>
    <Text style={text}>Review your active sign-ins. You can revoke another session without signing out here.</Text>
    <Pressable ref={refreshButton} accessibilityRole="button" aria-busy={busy}
      accessibilityState={{disabled:busy}} onPress={()=>{if(!busy)void run();}} style={controls}>
      <Text style={[text,styles.buttonLabel]}>{busy?"Checking sessions…":error?"Check sessions again":snapshot?"Refresh sessions":"Review active sessions"}</Text>
    </Pressable>
    {snapshot&&<Pressable ref={hideButton} accessibilityRole="button" onPress={hide} style={controls}>
      <Text style={[text,styles.buttonLabel]}>Hide session details</Text>
    </Pressable>}
    {hidden&&<Text accessibilityLiveRegion="polite" style={text}>Session details hidden. No devices were signed out.</Text>}
    {!!error&&<Text accessibilityRole="alert" style={text}>{error}</Text>}
    {!!snapshot?.notice&&<Text accessibilityLiveRegion="polite" style={text}>{snapshot.notice}</Text>}
    {snapshot?.rows.length===1&&<Text style={text}>This is your only active session.</Text>}
    {snapshot?.rows.map((row,index)=>{
      const timingId=sessionTimingPrefix+"-session-"+index;
      const timingReference=Platform.OS==="web"?{"aria-describedby":timingId}:{};
      return <View key={row.session_id}
        {...(Platform.OS==="web"&&review?.id===row.session_id?{onKeyDown:reviewKey}:{})}
        style={[styles.entry,{borderColor:colors.border}]}>
        <Text style={[text,{fontWeight:"700"}]}>{row.current?"This session":"Other session"}</Text>
        <Text nativeID={Platform.OS==="web"?timingId:undefined} style={text}>Started {formatTime(row.created_at)} · Expires {formatTime(row.expires_at)}</Text>
        {!row.current&&(review?.id===row.session_id?<>
          <Text accessibilityLiveRegion="polite" style={text}>Only this other session will be signed out.</Text>
          <Pressable ref={keepButton} {...timingReference} accessibilityRole="button" onPress={keep} style={controls}>
            <Text style={[text,styles.buttonLabel]}>Keep session</Text>
          </Pressable>
          <Pressable {...timingReference} accessibilityRole="button" onPress={()=>void run(row)} style={controls}>
            <Text style={[text,styles.buttonLabel]}>Confirm revocation</Text>
          </Pressable>
        </>:<Pressable ref={node=>{if(node)reviewButtons.current.set(row.session_id,node);else reviewButtons.current.delete(row.session_id);}}
          {...timingReference} accessibilityRole="button" onPress={()=>reviewOther(row.session_id)} style={controls}>
          <Text style={[text,styles.buttonLabel]}>Review revocation</Text>
        </Pressable>)}
      </View>;
    })}
  </View>;
}
const styles=StyleSheet.create({
  panel:{borderWidth:1,borderRadius:18,padding:16,gap:12},
  entry:{borderTopWidth:1,paddingTop:12,gap:8},
  button:{borderWidth:1,borderRadius:14,padding:12,minHeight:44,alignItems:"center",justifyContent:"center"},
  buttonLabel:{textAlign:"center",fontWeight:"600"},
});
