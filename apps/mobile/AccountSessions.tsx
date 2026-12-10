import {useTheme} from "@react-navigation/native";
import {useEffect,useRef,useState} from "react";
import {AppState,Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {ApiFailure,formatTime} from "../../packages/schedule-client/index";
import {listAccountSessions,revokeAccountSession} from "./lib/account-sessions";
import type {AccountSession} from "./lib/account-sessions";

type Props={base:string;token:string;onExpired:()=>void};
type Snapshot={rows:AccountSession[];notice?:string};
type Review={snapshot:Snapshot;id:string};

export function AccountSessions(props:Props){
  return <ScopedSessions key={JSON.stringify([props.base,props.token])} {...props}/>;
}

function ScopedSessions({base,token,onExpired}:Props){
  const {colors}=useTheme();
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [review,setReview]=useState<Review|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const pending=useRef<AbortController|null>(null);
  const refreshButton=useRef<View>(null);
  const keepButton=useRef<View>(null);
  const reviewButtons=useRef(new Map<string,View>());
  const returnFocus=useRef<string|null>(null);
  const restoreRefresh=useRef(false);

  useEffect(()=>{
    function suspend(){
      pending.current?.abort();pending.current=null;
      setSnapshot(null);setReview(null);setBusy(false);setError("");
      restoreRefresh.current=false;returnFocus.current=null;
    }
    const subscription=AppState.addEventListener("change",state=>{if(state!=="active")suspend();});
    return ()=>{subscription.remove();pending.current?.abort();pending.current=null;};
  },[]);

  useEffect(()=>{
    if(Platform.OS!=="web")return;
    if(review&&document.activeElement===document.body)keepButton.current?.focus();
    if(!review&&returnFocus.current){
      if(document.activeElement===document.body)reviewButtons.current.get(returnFocus.current)?.focus();
      returnFocus.current=null;
    }
    if(!review&&busy&&restoreRefresh.current){
      if(document.activeElement===document.body)refreshButton.current?.focus();
      restoreRefresh.current=false;
    }
  },[review,busy]);

  function reviewOther(id:string){
    if(pending.current||!snapshot||!snapshot.rows.some(row=>row.session_id===id&&!row.current))return;
    setReview({snapshot,id});
  }
  function keep(){
    if(!review)return;
    returnFocus.current=review.id;
    setReview(null);
  }
  async function run(target?:AccountSession){
    if(pending.current)return;
    if(target){
      const verified=review?.snapshot===snapshot&&review.id===target.session_id&&snapshot?.rows.find(row=>row.session_id===target.session_id);
      if(!verified||verified.current||Date.parse(verified.expires_at)<=Date.now()){
        setSnapshot(null);setReview(null);setError("This session list has changed. Check again before revoking.");
        return;
      }
      restoreRefresh.current=Platform.OS==="web"&&document.activeElement!==document.body;
    }
    const controller=new AbortController();pending.current=controller;
    setBusy(true);setSnapshot(null);setReview(null);setError("");
    const timer=setTimeout(()=>controller.abort(),10000);
    let confirmed=false;
    try{
      if(target){
        await revokeAccountSession(base,token,target,controller.signal);
        confirmed=true;
      }
      const updated=await listAccountSessions(base,token,controller.signal);
      if(controller.signal.aborted)return;
      setSnapshot({rows:updated,notice:target?"Session revoked. Active sessions refreshed.":undefined});
    }catch(cause){
      if(pending.current!==controller)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
      setError(confirmed?"Session revoked. Check again to refresh the list.":target
        ?"Revocation not confirmed. Check sessions before trying again.":"Session list unavailable. Check again.");
    }finally{
      clearTimeout(timer);
      if(pending.current===controller){pending.current=null;setBusy(false);}
    }
  }

  const controls=[styles.button,{borderColor:colors.border}];
  const text={color:colors.text};
  return <View style={[styles.panel,{backgroundColor:colors.card,borderColor:colors.border}]}>
    <Text accessibilityRole="header" style={[text,{fontSize:22,fontWeight:"700"}]}>Account security</Text>
    <Text style={text}>Review your active sign-ins. You can revoke another session without signing out here.</Text>
    <Pressable ref={refreshButton} accessibilityRole="button" aria-busy={busy}
      accessibilityState={{disabled:busy}} onPress={()=>{if(!busy)void run();}} style={controls}>
      <Text style={[text,styles.buttonLabel]}>{busy?"Checking sessions…":error?"Check sessions again":snapshot?"Refresh sessions":"Review active sessions"}</Text>
    </Pressable>
    {!!error&&<Text accessibilityRole="alert" style={text}>{error}</Text>}
    {!!snapshot?.notice&&<Text accessibilityLiveRegion="polite" style={text}>{snapshot.notice}</Text>}
    {snapshot?.rows.length===1&&<Text style={text}>This is your only active session.</Text>}
    {snapshot?.rows.map(row=><View key={row.session_id} style={[styles.entry,{borderColor:colors.border}]}>
      <Text style={[text,{fontWeight:"700"}]}>{row.current?"This session":"Other session"}</Text>
      <Text style={text}>Started {formatTime(row.created_at)} · Expires {formatTime(row.expires_at)}</Text>
      {!row.current&&(review?.id===row.session_id?<>
        <Text accessibilityLiveRegion="polite" style={text}>Only this other session will be signed out.</Text>
        <Pressable ref={keepButton} accessibilityRole="button" onPress={keep} style={controls}>
          <Text style={[text,styles.buttonLabel]}>Keep session</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={()=>void run(row)} style={controls}>
          <Text style={[text,styles.buttonLabel]}>Confirm revocation</Text>
        </Pressable>
      </>:<Pressable ref={node=>{if(node)reviewButtons.current.set(row.session_id,node);else reviewButtons.current.delete(row.session_id);}}
        accessibilityRole="button" onPress={()=>reviewOther(row.session_id)} style={controls}>
        <Text style={[text,styles.buttonLabel]}>Review revocation</Text>
      </Pressable>)}
    </View>)}
  </View>;
}
const styles=StyleSheet.create({
  panel:{borderWidth:1,borderRadius:18,padding:16,gap:12},
  entry:{borderTopWidth:1,paddingTop:12,gap:8},
  button:{borderWidth:1,borderRadius:14,padding:12,minHeight:44,alignItems:"center",justifyContent:"center"},
  buttonLabel:{textAlign:"center",fontWeight:"600"},
});
