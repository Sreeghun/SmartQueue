import {useIsFocused,useTheme} from "@react-navigation/native";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import type {ReactNode} from "react";
import {AppState,Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {ApiFailure} from "../../packages/schedule-client/index";
import {readProposalExpiry,proposalPath} from "./lib/reschedule-proposals";

const pollMs=20_000;
const maxTimer=2_147_483_647;

async function readPreview(base:string,token:string,signal:AbortSignal):Promise<unknown>{
  const reply=await fetch(base.replace(/\/$/,"")+"/api/v1"+proposalPath,{
    headers:{Accept:"application/json",Authorization:"Bearer "+token},
    signal,credentials:"omit",cache:"no-store",redirect:"error",
  });
  if(!reply.ok){
    const header=reply.headers.get("Retry-After");
    const seconds=header===null?NaN:/^\d+$/.test(header)?Number(header):Math.ceil((Date.parse(header)-Date.now())/1000);
    const retryAfter=Number.isSafeInteger(seconds)&&seconds>=0?seconds:undefined;
    throw new ApiFailure(reply.status,"PROPOSAL_CHECK_FAILED","Could not check appointment changes.",retryAfter);
  }
  return await reply.json() as unknown;
}

type Scope={base:string;token:string};
type ProposalState=Scope&({phase:"ready";expiry:number|null}|{phase:"checking"|"failed"|"limited"|"signed-out"});

export function ProposalUpdate({base,token,children,onReviewSignIn}:{
  base:string;token:string;children:(expiresAt:number)=>ReactNode;onReviewSignIn:(focusSignIn:boolean)=>void;
}){
  const focused=useIsFocused();
  const {colors}=useTheme();
  const [state,setState]=useState<ProposalState|null>(null);
  const [manual,setManual]=useState<Scope|null>(null);
  const retry=useRef<(()=>void)|null>(null);
  const action=useRef<View>(null);
  const retryButton=useRef<View>(null);
  const profileButton=useRef<View>(null);
  const status=useRef<Text>(null);
  const returnFocus=useRef(false);
  const throttle=useRef<(Scope&{until:number})|null>(null);
  const snapshot=state?.base===base&&state.token===token?state:null;
  const usedRetry=manual?.base===base&&manual.token===token;
  const expiry=snapshot?.phase==="ready"&&snapshot.expiry!==null&&snapshot.expiry>Date.now()?snapshot.expiry:null;

  useLayoutEffect(()=>{
    if(!focused||expiry!==null){returnFocus.current=false;return;}
    if(returnFocus.current){
      returnFocus.current=false;
      if(document.activeElement===document.body){
        const target=status.current as unknown as HTMLElement|null;
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:"nearest",behavior:"instant"});
      }
    }
  },[expiry,focused,snapshot]);

  useEffect(()=>{
    if(!focused)return;
    const scope={base,token};
    const web=Platform.OS==="web"&&typeof document!=="undefined";
    const visible=()=>web?!document.hidden:AppState.currentState==="active";
    let stopped=false;
    const saved=throttle.current;
    let throttleUntil=saved?.base===base&&saved.token===token?saved.until:0;
    let notBefore=throttleUntil;
    let pollTimer:ReturnType<typeof setTimeout>|undefined;
    let expiryTimer:ReturnType<typeof setTimeout>|undefined;
    let current:AbortController|undefined;
    function preserveActionFocus(removingRetry=false){
      // Only rescue focus from an action we are about to remove, never the tab bar
      // or another control the user has chosen.
      if(!web)return;
      const active=document.activeElement;
      if((action.current as unknown as HTMLElement|null)?.contains(active)||
        (removingRetry&&active===(retryButton.current as unknown as HTMLElement|null)))
        returnFocus.current=true;
    }
    function schedule(){
      clearTimeout(pollTimer);
      if(!stopped&&visible()&&!current)
        pollTimer=setTimeout(()=>void poll(),Math.min(maxTimer,Math.max(0,notBefore-Date.now())));
    }
    async function poll(user=false){
      if(stopped||!visible()||current)return;
      if(Date.now()<throttleUntil){schedule();return;}
      clearTimeout(pollTimer);
      const controller=new AbortController();
      current=controller;
      if(user){
        setManual(scope);
        setState({...scope,phase:"checking"});
      }
      const timeout=setTimeout(()=>controller.abort(),8000);
      let delay=pollMs;
      try{
        const data=await readPreview(base,token,controller.signal);
        if(stopped||current!==controller||!visible())return;
        if(controller.signal.aborted)throw new Error("Proposal read timed out.");
        clearTimeout(expiryTimer);
        const expiry=readProposalExpiry(data,Date.now());
        if(expiry===undefined)throw new Error("Invalid proposal preview.");
        if(expiry===null)preserveActionFocus();
        setState({...scope,phase:"ready",expiry});
        if(expiry!==null)expiryTimer=setTimeout(()=>{
          preserveActionFocus();
          setState(old=>old?.base===base&&old.token===token&&old.phase==="ready"&&old.expiry===expiry
            ?{...scope,phase:"ready",expiry:null}:old);
        },Math.min(maxTimer,Math.max(0,expiry-Date.now())));
      }catch(cause){
        if(stopped||current!==controller||!visible())return;
        clearTimeout(expiryTimer);
        const signInRequired=cause instanceof ApiFailure&&cause.status===401;
        preserveActionFocus(signInRequired);
        if(signInRequired){
          stopped=true;
          setState({...scope,phase:"signed-out"});
        }else if(cause instanceof ApiFailure&&cause.status===429){
          delay=Math.max(pollMs,(cause.retryAfter??20)*1000);
          throttleUntil=Date.now()+delay;
          throttle.current={...scope,until:throttleUntil};
          setState({...scope,phase:"limited"});
        }else setState({...scope,phase:"failed"});
      }finally{
        clearTimeout(timeout);
        if(current===controller){current=undefined;notBefore=Date.now()+delay;schedule();}
      }
    }
    function clearInteractiveState(preserveSignIn=false){
      setState(old=>old?.base===base&&old.token===token&&(
        (old.phase==="limited"&&Date.now()<throttleUntil)||
        (preserveSignIn&&old.phase==="signed-out")
      )?old:null);
    }
    function onVisibility(){
      if(visible()){
        // This foreground view has deliberately discarded its old snapshot.
        // Read it now unless the server explicitly asked us to wait.
        notBefore=Math.max(Date.now(),throttleUntil);
        schedule();
        return;
      }
      clearTimeout(pollTimer);clearTimeout(expiryTimer);
      // An auth failure has already stopped this poller. Its sign-in prompt
      // has no private details and must not be replaced by endless "checking".
      current?.abort();current=undefined;clearInteractiveState(true);
    }
    retry.current=()=>void poll(true);
    if(web)document.addEventListener("visibilitychange",onVisibility);
    const subscription=web?undefined:AppState.addEventListener("change",onVisibility);
    schedule();
    return ()=>{
      stopped=true;retry.current=null;clearTimeout(pollTimer);clearTimeout(expiryTimer);
      returnFocus.current=false;
      current?.abort();current=undefined;
      if(web)document.removeEventListener("visibilitychange",onVisibility);
      subscription?.remove();clearInteractiveState();
    };
  },[base,focused,token]);

  if(!focused)return null;
  const message=snapshot?.phase==="failed"?"Could not check appointment changes.":
    snapshot?.phase==="limited"?"Appointment changes will be checked again shortly.":
    snapshot?.phase==="signed-out"?"Sign in again to check appointment changes.":
    snapshot?.phase==="ready"&&expiry===null?"No pending appointment changes.":
    (!snapshot||snapshot.phase==="checking")?"Checking appointment changes.":null;
  const checking=!snapshot||snapshot.phase==="checking";
  const retryDisabled=checking||snapshot?.phase==="limited";
  const showRetry=snapshot?.phase==="failed"||(usedRetry&&snapshot?.phase!=="signed-out");
  return <>
    {expiry!==null&&<View ref={action}>{children(expiry)}</View>}
    {(message||showRetry)&&<View style={styles.recovery}>
      {message&&<Text ref={status} {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
        accessibilityRole={snapshot?.phase==="failed"?"alert":undefined} accessibilityLiveRegion="polite"
        style={{color:colors.text}}>{message}</Text>}
      {snapshot?.phase==="signed-out"&&<>
        <Text style={{color:colors.text}}>Use Profile to sign out and sign back in. Opening Profile won’t change your appointments.</Text>
        <Pressable ref={profileButton} accessibilityRole="button" onPress={()=>{
          const origin=profileButton.current as unknown as HTMLElement|null;
          const ownsFocus=Platform.OS==="web"&&!!origin&&document.activeElement===origin;
          if(ownsFocus)origin.blur();
          onReviewSignIn(ownsFocus);
        }}
          style={[styles.retry,{borderColor:colors.border,backgroundColor:colors.card}]}>
          <Text style={{color:colors.text,fontWeight:"600"}}>Open Profile</Text>
        </Pressable>
      </>}
      {showRetry&&<Pressable ref={retryButton} accessibilityRole="button" accessibilityState={{busy:checking,disabled:retryDisabled}}
        aria-busy={checking} onPress={()=>{if(!retryDisabled)retry.current?.();}}
        style={[styles.retry,{borderColor:colors.border,backgroundColor:colors.card}]}>
        <Text style={{color:colors.text,fontWeight:"600"}}>
          {checking?"Checking changes…":snapshot?.phase==="failed"?"Retry appointment changes":"Check appointment changes"}
        </Text>
      </Pressable>}
    </View>}
  </>;
}
const styles=StyleSheet.create({
  recovery:{gap:8},
  retry:{minHeight:44,justifyContent:"center",borderWidth:1,borderRadius:14,paddingHorizontal:12},
});
