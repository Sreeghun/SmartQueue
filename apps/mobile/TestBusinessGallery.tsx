import {useEffect,useState} from "react";
import {AppState, Image, Platform, Pressable, Text, View} from "react-native";
import {useTheme} from "@react-navigation/native";
import {fetch as streamFetch} from "expo/fetch";
import {GALLERY_TTL_MS, loadGalleryPhoto, testGalleryEndpoint} from "./lib/test-gallery";
import type {GalleryPhoto} from "./lib/test-gallery";

export function TestBusinessGallery({base,businessId}:{base:string;businessId:string}) {
  const endpoint = testGalleryEndpoint(base,businessId,__DEV__ && Platform.OS!=="web" && process.env.EXPO_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY==="true");
  return endpoint ? <Gallery key={endpoint} endpoint={endpoint}/> : null;
}
function Gallery({endpoint}:{endpoint:string}) {
  const {colors}=useTheme();
  const [index,setIndex]=useState(0);
  const [revision,setRevision]=useState(0);
  const [state,setState]=useState<{index:number;revision:number;photo:GalleryPhoto|null;error:boolean}|null>(null);
  useEffect(()=>{
    let alive=true;
    let current:AbortController|undefined;
    let next:ReturnType<typeof setTimeout>|undefined;
    const clear=()=>{current?.abort();clearTimeout(next);};
    const refresh=async()=>{
      clear();setState(null);
      if(!alive || AppState.currentState!=="active")return;
      const controller=new AbortController();current=controller;
      const timeout=setTimeout(()=>controller.abort(),5000);
      try{
        const photo=await loadGalleryPhoto(streamFetch,endpoint,index,controller.signal);
        if(alive && current===controller && !controller.signal.aborted)setState({index,revision,photo,error:false});
      }catch{
        if(alive && current===controller && AppState.currentState==="active")setState({index,revision,photo:null,error:true});
      }finally{
        clearTimeout(timeout);
        if(alive && current===controller)next=setTimeout(()=>void refresh(),GALLERY_TTL_MS);
      }
    };
    const subscription=AppState.addEventListener("change",status=>{
      clear();current=undefined;setState(null);
      if(status==="active")void refresh();
    });
    next=setTimeout(()=>void refresh(),0);
    return()=>{alive=false;clear();current=undefined;subscription.remove();};
  },[endpoint,index,revision]);
  const active=state?.index===index && state.revision===revision ? state : null;
  const photo=active?.photo;
  const button=(label:string,action:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={action} style={{minHeight:48,minWidth:80,justifyContent:"center",alignItems:"center",borderWidth:1,borderColor:colors.border,borderRadius:12,padding:10,opacity:disabled?.5:1}}><Text style={{color:colors.text}}>{label}</Text></Pressable>;
  return <View style={{gap:10,borderWidth:1,borderColor:colors.border,borderRadius:18,padding:14}}>
    <Text style={{color:colors.text,fontSize:17,fontWeight:"700"}}>Business photos</Text>
    <Text style={{color:colors.text,fontSize:12}}>Local test · Synthetic images only</Text>
    {photo?<>
      <Image key={photo.id} source={{uri:photo.uri}} accessibilityLabel={`Business gallery photo ${photo.index+1} of ${photo.count}`} accessible resizeMode="contain" style={{height:210,width:"100%",borderRadius:12,backgroundColor:colors.background}} onError={()=>setState(old=>old?.photo?.uri===photo.uri?{index,revision,photo:null,error:true}:old)}/>
      <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>{button("Previous",()=>setIndex(photo.index-1),photo.index===0)}{button("Next",()=>setIndex(photo.index+1),photo.index+1>=photo.count)}</View>
    </>:<Text accessibilityLiveRegion="polite" style={{color:colors.text}}>{!active?"Checking published photos…":active.error?"Photos unavailable. Booking is still available.":"No currently published test photos."}</Text>}
    {button("Refresh photos",()=>setRevision(value=>value+1))}
  </View>;
}
