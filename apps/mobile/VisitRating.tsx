import {useTheme} from "@react-navigation/native";
import {useCallback,useEffect,useRef,useState} from "react";
import {Platform,Pressable,StyleSheet,Text,View} from "react-native";
import {request} from "../../packages/schedule-client/index";
import {readVisitStars} from "./lib/visit-rating";

type Props={base:string;token:string;bookingId:string};
type Result=
  | {kind:"loading"}
  | {kind:"ready";stars:number|null;notice?:string}
  | {kind:"saving"}
  | {kind:"failed";message:string};

export function VisitRating(props:Props){
  return <ScopedRating key={JSON.stringify([props.base,props.token,props.bookingId])} {...props}/>;
}
function ScopedRating(props:Props){
  const [expanded,setExpanded]=useState(false);
  const [saving,setSaving]=useState(false);
  const savingRef=useRef(false);
  function updateSaving(next:boolean){savingRef.current=next;setSaving(next);}
  const {colors}=useTheme();
  return <View style={styles.stack}>
    <Pressable accessibilityRole="button" aria-expanded={expanded} disabled={saving} accessibilityState={{expanded,disabled:saving}}
      onPress={()=>{if(!savingRef.current)setExpanded(value=>!value);}} style={[styles.control,{borderColor:colors.border,backgroundColor:colors.card}]}>
      <Text style={[styles.label,{color:colors.text}]}>{expanded?"Hide visit rating":"Rate completed visit"}</Text>
    </Pressable>
    {expanded&&<RatingEditor {...props} onSaving={updateSaving}/>}
  </View>;
}

function RatingEditor({base,token,bookingId,onSaving}:Props&{onSaving:(value:boolean)=>void}){
  const {colors}=useTheme();
  const url="/account/ratings/"+encodeURIComponent(bookingId);
  const [result,setResult]=useState<Result>({kind:"loading"});
  const [draft,setDraft]=useState(0);
  const [retryFocused,setRetryFocused]=useState(false);
  const active=useRef<AbortController|null>(null);
  const retry=useRef<View>(null);
  const save=useRef<View>(null);
  const submittedWithFocus=useRef(false);
  const saveDeadline=useRef<ReturnType<typeof setTimeout>|null>(null);
  const confirmed=useRef<View>(null);
  const choices=useRef<(View|null)[]>([]);
  const read=useCallback(async()=>{
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setResult({kind:"loading"});
    const deadline=setTimeout(()=>{
      if(active.current!==controller||controller.signal.aborted)return;
      controller.abort();
      active.current=null;
      setResult({kind:"failed",message:"Checking the rating took too long. Try again."});
    },10_000);
    try{
      const stars=readVisitStars(await request<unknown>(base,url,{token,signal:controller.signal}));
      if(stars===undefined)throw new Error("Unreadable rating");
      if(!controller.signal.aborted){setDraft(stars??0);setResult({kind:"ready",stars});}
    }catch{
      if(!controller.signal.aborted)setResult({kind:"failed",message:"Rating unavailable. Check again."});
    }finally{
      clearTimeout(deadline);
      if(active.current===controller)active.current=null;
    }
  },[base,url,token]);

  useEffect(()=>{
    const timer=setTimeout(()=>void read(),0);
    return ()=>{
      clearTimeout(timer);
      if(saveDeadline.current!==null)clearTimeout(saveDeadline.current);
      active.current?.abort();
      active.current=null;
    };
  },[read]);

  useEffect(()=>{
    if(Platform.OS==="web"&&submittedWithFocus.current&&
      (document.activeElement===document.body||document.activeElement===save.current as unknown)){
      if(result.kind==="failed")retry.current?.focus();
      if(result.kind==="ready"&&result.notice)confirmed.current?.focus();
    }
    if(result.kind!=="saving")submittedWithFocus.current=false;
  },[result]);

  async function submit(){
    if(active.current||result.kind!=="ready"||draft===result.stars||!Number.isInteger(draft)||draft<1||draft>5)return;
    const controller=new AbortController();
    active.current=controller;
    submittedWithFocus.current=Platform.OS==="web"&&document.activeElement===save.current as unknown;
    onSaving(true);
    setResult({kind:"saving"});
    const uncertain="Rating change not confirmed. Check before saving again.";
    const deadline=setTimeout(()=>{
      if(active.current!==controller||controller.signal.aborted)return;
      controller.abort();
      active.current=null;
      onSaving(false);
      setResult({kind:"failed",message:uncertain});
    },10_000);
    saveDeadline.current=deadline;
    try{
      const stars=readVisitStars(await request<unknown>(base,url,{method:"POST",body:{stars:draft},token,signal:controller.signal}));
      if(stars!==draft)throw new Error("Unconfirmed rating");
      if(!controller.signal.aborted)setResult({kind:"ready",stars,notice:"Verified rating saved."});
    }catch{
      if(!controller.signal.aborted)setResult({kind:"failed",message:uncertain});
    }finally{
      clearTimeout(deadline);
      if(saveDeadline.current===deadline)saveDeadline.current=null;
      if(active.current===controller){active.current=null;onSaving(false);}
    }
  }

  const loading=result.kind==="loading",saving=result.kind==="saving";
  const editable=result.kind==="ready"||saving;
  const saved=result.kind==="ready"?result.stars:null;
  const hasDraft=result.kind==="ready"&&draft!==0&&draft!==saved;
  const saveDisabled=saving||draft===0||draft===saved;
  const copy={color:colors.text};
  const control=[styles.control,{borderColor:colors.border,backgroundColor:colors.card}];
  return <View style={styles.stack}>
    {editable&&<>
      {saved!==null&&<Text style={copy}>{"Saved rating: "+saved+" out of 5 stars"}</Text>}
      {(saved===null||hasDraft)&&<Text accessibilityLiveRegion="polite" style={copy}>
        {draft?"Selected rating: "+draft+" out of 5 stars":"Choose a rating from 1 to 5 stars."}
      </Text>}
      <View style={styles.choices}>
        {[1,2,3,4,5].map(stars=><Pressable key={stars} ref={node=>{choices.current[stars-1]=node;}} accessibilityRole="button"
          accessibilityLabel={stars+" out of 5 stars"} accessibilityState={{selected:draft===stars,disabled:saving}}
          aria-pressed={draft===stars} disabled={saving} onPress={()=>{
            setDraft(stars);
            if(result.kind==="ready"&&result.notice)setResult({kind:"ready",stars:result.stars});
          }}
          style={[...control,styles.star,draft===stars&&{backgroundColor:"#6846c4",borderColor:"#6846c4"}]}>
          <Text style={[styles.label,draft===stars?{color:"white"}:copy]}>{stars}</Text>
        </Pressable>)}
      </View>
      <Pressable ref={save} accessibilityRole="button" aria-busy={saving} accessibilityState={{disabled:saveDisabled}}
        disabled={saveDisabled&&!saving} onPress={()=>void submit()} style={[...control,saveDisabled&&{opacity:0.55}]}>
        <Text style={[styles.label,copy]}>{saving?"Saving rating…":"Save rating"}</Text>
      </Pressable>
      {hasDraft&&<Pressable accessibilityRole="button" onPress={()=>{
        if(active.current||result.kind!=="ready")return;
        const restored=result.stars??0;
        if(Platform.OS==="web")choices.current[(restored||1)-1]?.focus();
        setDraft(restored);
      }} style={control}>
        <Text style={[styles.label,copy]}>Discard unsaved rating</Text>
      </Pressable>}
    </>}
    {loading&&<Text accessibilityLiveRegion="polite" style={copy}>Checking rating…</Text>}
    {result.kind==="ready"&&result.notice&&<View ref={confirmed} tabIndex={-1}>
      <Text accessibilityLiveRegion="polite" style={copy}>{result.notice}</Text>
    </View>}
    {result.kind==="failed"&&<Text accessibilityRole="alert" style={copy}>{result.message}</Text>}
    {(result.kind==="failed"||retryFocused)&&<Pressable ref={retry} accessibilityRole="button" aria-busy={loading||saving}
      accessibilityState={{disabled:loading||saving}}
      onFocus={()=>setRetryFocused(true)} onBlur={()=>setRetryFocused(false)}
      onPress={()=>{if(!loading&&!saving)void read();}} style={control}>
      <Text style={[styles.label,copy]}>Check rating again</Text>
    </Pressable>}
  </View>;
}

const styles=StyleSheet.create({
  stack:{gap:8},
  choices:{flexDirection:"row",flexWrap:"wrap",gap:5},
  control:{minHeight:44,minWidth:44,borderWidth:1,borderRadius:12,justifyContent:"center",paddingHorizontal:10,paddingVertical:7},
  star:{alignItems:"center"},
  label:{textAlign:"center",fontWeight:"600"},
});
