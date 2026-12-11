"use client";

import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState} from "react";
import {ApiFailure,request} from "../../lib/schedule-api";
import styles from "./business-directory.module.css";

const filters=[
  {value:"all",label:"All businesses"},
  {value:"verified",label:"Verified in test"},
  {value:"pending",label:"Awaiting verification"},
  {value:"rejected",label:"Rejected in test"},
  {value:"notSubmitted",label:"Not submitted"},
] as const;
type Filter=typeof filters[number]["value"];
type Verification=Exclude<Filter,"all">;
type Item={name:string;category:string;registeredAt:string;verification:Verification};
type Page={items:Item[];nextCursor:string|null};
type Query={filter:Filter;cursor:string|null;page:number;prior:(string|null)[]};
type View={phase:"loading"|"unavailable"|"denied"|"unsupported"|"cursorExpired"}|{phase:"ready";data:Page};
const endpoint="/platform/admin/businesses";
const limit=20;
const priorLimit=50;
const labels=Object.fromEntries(filters.map(({value,label})=>[value,label])) as Record<Filter,string>;
const stamp=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"UTC"});
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const bounded=(value:unknown,max:number):value is string=>typeof value==="string"&&value.length<=max*2&&
  Array.from(value).length<=max&&value.trim().length>0&&!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
const instant=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,19)===value.slice(0,19);

function decode(body:unknown,query:Query):Page|null {
  if(!record(body)||!Array.isArray(body.items)||body.items.length>limit||
    (body.nextCursor!==null&&(!bounded(body.nextCursor,512)||!/^[-_A-Za-z0-9]+={0,2}$/.test(body.nextCursor)||
    body.nextCursor===query.cursor||!body.items.length)))return null;
  const items:Item[]=[];
  for(const raw of body.items as unknown[]){
    if(!record(raw))return null;
    const {name,category,registeredAt,verification}=raw;
    if(!bounded(name,160)||!bounded(category,80)||!instant(registeredAt)||
      (verification!=="verified"&&verification!=="pending"&&verification!=="rejected"&&verification!=="notSubmitted")||
      (query.filter!=="all"&&verification!==query.filter))return null;
    items.push({name,category,registeredAt,verification});
  }
  return {items,nextCursor:body.nextCursor};
}

const searchable=(text:string)=>text.normalize("NFKC").toLocaleLowerCase("en-IN").trim().replace(/\s+/gu," ");

export function BusinessDirectory({sessionRef,onExpired}:{sessionRef:string;onExpired:(reference:string)=>void}){
  const id=useId();
  const [query,setQuery]=useState<Query|null>(null);
  const [find,setFind]=useState("");
  const search=useRef<HTMLInputElement>(null);
  const findControls=useRef<HTMLDivElement>(null);
  const [view,setView]=useState<View>({phase:"loading"});
  const active=useRef<AbortController|null>(null);
  const openedWith=useRef<HTMLButtonElement|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const records=useRef<HTMLUListElement>(null);
  const moveFocus=useRef(false);

  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  const open=query!==null;
  useLayoutEffect(()=>{
    if(open&&moveFocus.current){
      moveFocus.current=false;heading.current?.focus();
    }
  },[open]);

  const load=useCallback(async(next:Query)=>{
    active.current?.abort();
    const controller=new AbortController(),{signal}=controller;
    active.current=controller;
    setQuery(next);setView({phase:"loading"});
    const params=new URLSearchParams({limit:String(limit)});
    if(next.filter!=="all")params.set("status",next.filter);
    if(next.cursor)params.set("cursor",next.cursor);
    let timedOut=false;
    const timeout=window.setTimeout(()=>{timedOut=true;controller.abort();},12000);
    try{
      const payload=await request<unknown>("",endpoint+"?"+params.toString(),{sessionRef,signal});
      if(active.current!==controller||signal.aborted)return;
      const data=decode(payload,next);
      if(!data)setFind("");
      setView(data?{phase:"ready",data}:{phase:"unavailable"});
    }catch(error){
      if(active.current!==controller||(signal.aborted&&!timedOut))return;
      setFind("");
      if(error instanceof ApiFailure){
        if(error.status===401){onExpired(sessionRef);return;}
        if(error.status===403){setView({phase:"denied"});return;}
        if([404,405,501].includes(error.status)){setView({phase:"unsupported"});return;}
        if(next.cursor&&error.status===422&&error.code==="INVALID_CURSOR"){setView({phase:"cursorExpired"});return;}
      }
      setView({phase:"unavailable"});
    }finally{
      window.clearTimeout(timeout);
      if(active.current===controller)active.current=null;
    }
  },[onExpired,sessionRef]);

  useEffect(()=>{
    if(!query)return;
    const refreshVisible=()=>{
      if(document.visibilityState==="visible"){void load(query);return;}
      setFind("");
      if(findControls.current?.contains(document.activeElement)||records.current?.contains(document.activeElement))heading.current?.focus();
      active.current?.abort();active.current=null;
      setView({phase:"loading"});
    };
    document.addEventListener("visibilitychange",refreshVisible);
    return ()=>document.removeEventListener("visibilitychange",refreshVisible);
  },[load,query]);

  function choose(filter:Filter,button:HTMLButtonElement){
    if(query?.filter===filter&&query.page===1)return;
    if(!query){openedWith.current=button;moveFocus.current=true;}
    setFind("");
    void load({filter,cursor:null,page:1,prior:[]});
  }
  function navigate(next:Query){
    // Page controls sit below the results; return keyboard users to the newly loaded page.
    heading.current?.focus();
    void load(next);
  }
  function close(){
    active.current?.abort();active.current=null;
    setQuery(null);setView({phase:"loading"});setFind("");
    openedWith.current?.focus();openedWith.current=null;
  }

  const busy=view.phase==="loading";
  const ready=view.phase==="ready"?view.data:null;
  const nextCursor=ready?.nextCursor;
  const previousCursor=query?.prior.at(-1);
  const term=searchable(find);
  const shown=ready?.items.filter(item=>!term||[item.name,item.category].some(value=>searchable(value).includes(term)))??[];
  return <section className={styles.directory} aria-labelledby={id+"-heading"}>
    <header className={styles.header}>
      <p className={styles.kicker}>Local test records</p>
      <h2 id={id+"-heading"}>Verification directory</h2>
      <p>Choose a status to load a read-only list. Test verification never grants a public badge or business access.</p>
    </header>
    <div className={styles.filters} role="group" aria-label="Business verification filters">
      {filters.map(filter=><button key={filter.value} type="button" aria-pressed={query?.filter===filter.value}
        aria-controls={id+"-records"} onClick={event=>choose(filter.value,event.currentTarget)}>{filter.label}</button>)}
    </div>
    <div id={id+"-records"} hidden={!query} className={styles.results}>
      {query&&<>
        <div className={styles.toolbar}>
          <h3 ref={heading} tabIndex={-1}>{labels[query.filter]}</h3>
          <button type="button" onClick={close}>Close list</button>
        </div>
        {busy&&<p role="status">Loading verification records…</p>}
        {view.phase==="denied"&&<p role="alert">This account cannot view the verification directory.</p>}
        {view.phase==="unsupported"&&<p role="alert">The verification directory isn’t available in this environment.</p>}
        {view.phase==="cursorExpired"&&<p role="alert">This list page expired or changed. Return to the first page.</p>}
        {view.phase==="unavailable"&&<p role="alert">The verification records couldn’t be verified. Refresh to try again.</p>}
        {ready&&ready.items.length>0&&<div className={styles.find}>
          <label htmlFor={id+"-find"}>Find on this page</label>
          <p id={id+"-find-note"}>Match a business name or category on this page only.</p>
          <div className={styles.findControls} ref={findControls}>
            <input ref={search} id={id+"-find"} type="search" autoComplete="off" spellCheck={false} maxLength={100}
              aria-describedby={id+"-find-note"} value={find} onChange={event=>setFind(event.currentTarget.value)}/>
            <button type="button" aria-disabled={!find} onClick={()=>{if(find){setFind("");search.current?.focus();}}}>Clear search</button>
          </div>
        </div>}
        {ready&&<p role="status">{!ready.items.length?"No businesses match this filter.":
          term?(shown.length===0?
            `No matches on page ${query.page}. ${nextCursor?"Try the next page or clear your search.":"Clear your search to see this page."}`:
            `${shown.length} of ${ready.items.length} ${ready.items.length===1?"business matches":"businesses match"} on page ${query.page}.`):
          `${ready.items.length} ${ready.items.length===1?"business":"businesses"} on page ${query.page}.`}</p>}
        {shown.length>0&&<ul ref={records} className={styles.list} aria-label="Verification records">
          {shown.map(item=><li key={ready?.items.indexOf(item)}>
            <details>
              <summary>
                <strong>{item.name}</strong>
                <span className={styles.tag}>{labels[item.verification]}</span>
              </summary>
              <dl className={styles.facts}>
                <div><dt>Category</dt><dd>{item.category}</dd></div>
                <div><dt>Registered (UTC)</dt><dd><time dateTime={item.registeredAt}>{stamp.format(Date.parse(item.registeredAt))}</time></dd></div>
              </dl>
            </details>
          </li>)}
        </ul>}
        <div className={styles.toolbar} role="group" aria-label="Verification list navigation">
          <button type="button" aria-disabled={busy||view.phase==="cursorExpired"} onClick={()=>{if(!busy&&view.phase!=="cursorExpired")void load(query);}}>Refresh list</button>
          <button type="button" aria-disabled={busy||query.page===1}
            onClick={()=>{if(!busy&&query.page>1)navigate({filter:query.filter,cursor:null,page:1,prior:[]});}}>First page</button>
          <button type="button" aria-disabled={!ready||previousCursor===undefined}
            onClick={()=>{if(ready&&previousCursor!==undefined)navigate({filter:query.filter,cursor:previousCursor,page:query.page-1,prior:query.prior.slice(0,-1)});}}>Previous page</button>
          <button type="button" aria-disabled={busy||!nextCursor||query.page>=Number.MAX_SAFE_INTEGER}
            onClick={()=>{if(!busy&&nextCursor&&query.page<Number.MAX_SAFE_INTEGER)navigate({filter:query.filter,cursor:nextCursor,page:query.page+1,prior:[...query.prior,query.cursor].slice(-priorLimit)});}}>Next page</button>
        </div>
      </>}
    </div>
  </section>;
}
