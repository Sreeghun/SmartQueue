"use client";

import {useEffect,useEffectEvent,useId,useRef,useState,useSyncExternalStore} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import styles from "./private-business-media.module.css";

type Scope={tenant:string;sessionRef:string;onExpired:()=>void};
type Candidate={id:string;revision:1};
type Publication={version:number;media_id:string|null;review_revision:1|null;approval_current:boolean};
type Decision="publish"|"unpublish";
const endpoint="/business-cover-publication";
const configured=process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_COVER_PUBLICATION==="true";
const loopback=new Set(["localhost","127.0.0.1","[::1]"]);

function localTestStack(){
  if(!configured||typeof window==="undefined"||!loopback.has(window.location.hostname))return false;
  try{
    const url=new URL(apiBase||window.location.origin,window.location.origin);
    return ["http:","https:"].includes(url.protocol)&&loopback.has(url.hostname)&&!url.username&&!url.password;
  }catch{return false;}
}

const noSubscription=()=>()=>{};

export function TestCoverPublication(props:Scope&{role:string;candidate:Candidate|null}){
  const enabled=useSyncExternalStore(noSubscription,localTestStack,()=>false);
  if(!enabled||props.role!=="owner")return null;
  return <Controls {...props}/>;
}

function Controls({tenant,sessionRef,onExpired,candidate}:Scope&{candidate:Candidate|null}){
  const title=useId();
  const [snapshot,setSnapshot]=useState<Publication|null>(null);
  const [attempt,setAttempt]=useState(0);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [decision,setDecision]=useState<{action:Decision;media:string|null;version:number}|null>(null);
  const actionRef=useRef<AbortController|null>(null);
  const [unavailable,setUnavailable]=useState(false);
  const expire=useEffectEvent(()=>onExpired());
  useEffect(()=>()=>actionRef.current?.abort(),[]);
  useEffect(()=>{
    if(unavailable)return;
    const ctrl=new AbortController();
    void request<Publication>(apiBase,endpoint,{tenant,sessionRef,signal:ctrl.signal}).then(data=>{
      if(!ctrl.signal.aborted)setSnapshot(data);
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      if(e instanceof ApiFailure&&[403,404].includes(e.status)){
        setUnavailable(true);setError("Test cover publication is disabled or unavailable for this owner.");
      }else setError("Could not verify test publication status. Refresh before making any changes.");
    });
    return()=>ctrl.abort();
  },[tenant,sessionRef,attempt,unavailable]);

  const publicationIsCandidate=snapshot?.media_id===candidate?.id&&snapshot?.approval_current;
  const canPublish=Boolean(snapshot&&candidate&&!publicationIsCandidate);
  const canUnpublish=Boolean(snapshot?.media_id);
  const isCurrent=Boolean(snapshot&&decision&&decision.version===snapshot.version&&
    (decision.action==="publish"?canPublish&&candidate?.id===decision.media:canUnpublish&&snapshot.media_id===decision.media));

  async function submit(){
    if(!decision||!snapshot||!isCurrent||actionRef.current||!localTestStack())return;
    const ctrl=new AbortController();actionRef.current=ctrl;
    setBusy(true);setMessage("");setError("");
    try{
      const result=await request<Publication>(apiBase,decision.action==="publish"?endpoint:endpoint+"/revoke",{
        tenant,sessionRef,signal:ctrl.signal,method:"POST",
        body:decision.action==="publish"?{media_id:decision.media,review_revision:1,expected_version:decision.version}:{expected_version:decision.version},
      });
      if(ctrl.signal.aborted)return;
      setSnapshot(result);
      setDecision(null);
      setMessage(decision.action==="publish"?"Cover published to the local test endpoint only.":"Test cover unpublished. Private approval is unchanged.");
    }catch(e){
      if(ctrl.signal.aborted)return;
      setSnapshot(null);setDecision(null);
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      if(e instanceof ApiFailure&&e.status===403){setUnavailable(true);setError("Only an active owner may change test cover publication.");return;}
      setError(e instanceof ApiFailure&&e.status===409
        ?"Cover publication or its approval changed. Refresh status and review the cover again."
        :"The change could not be confirmed. Refresh status before deciding whether to try again.");
    }finally{
      if(actionRef.current===ctrl)actionRef.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }

  return <section className={styles.review} aria-labelledby={title}>
    <h3 id={title}>Test cover publication</h3>
    <p>Local test only. Use synthetic images, never real customer or business photos. Private approval alone does not publish.</p>
    {snapshot?.media_id
      ?<p>{snapshot.approval_current?"At the last check, the selected test cover had current approval.":"A test cover is selected, but its approval is no longer current."}</p>
      :snapshot&&<p>No test cover is published.</p>}
    {!snapshot&&!error&&<p role="status">Checking test cover status.</p>}
    {!unavailable&&<div className={styles.actions}>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>{setSnapshot(null);setDecision(null);setError("");setMessage("");setAttempt(n=>n+1);}}>Refresh test cover status</button>
      <button type="button" className="sq-outline" disabled={!canPublish||busy||Boolean(decision)} onClick={()=>{
        if(snapshot&&candidate)setDecision({action:"publish",media:candidate.id,version:snapshot.version});
      }}>{snapshot?.media_id?"Replace test cover":"Publish test cover"}</button>
      <button type="button" className="sq-outline" disabled={!canUnpublish||busy||Boolean(decision)} onClick={()=>{
        if(snapshot?.media_id)setDecision({action:"unpublish",media:snapshot.media_id,version:snapshot.version});
      }}>Unpublish test cover</button>
    </div>}
    {snapshot&&!candidate&&<p>Open the review of a cover photo with current private approval to select it for test publication.</p>}
    {decision&&<div className={styles.confirm} role="group" aria-label="Confirm test cover change">
      <p>{decision.action==="publish"
        ?"Expose this approved synthetic cover at the anonymous local test endpoint? It may replace the current test cover."
        :"Remove the selected cover from the local test endpoint? Private approval remains unchanged."}</p>
      {!isCurrent&&<p role="alert">The selected cover changed. Cancel and refresh before trying again.</p>}
      <div className={styles.actions}>
        <button type="button" className="sq-primary" disabled={busy||!isCurrent} onClick={()=>void submit()}>
          {decision.action==="publish"?"Confirm test publication":"Confirm unpublish"}
        </button>
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>setDecision(null)}>Cancel test cover change</button>
      </div>
    </div>}
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {message&&<p role="status" className="sq-positive">{message}</p>}
  </section>;
}
