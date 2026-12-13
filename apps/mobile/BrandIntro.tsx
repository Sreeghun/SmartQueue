import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, Image, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { intro } from "../../packages/brand-intro/index";

export function BrandIntro(){
  const [visible,setVisible]=useState(false);
  const {width}=useWindowDimensions();
  const reveal=useRef(new Animated.Value(0)).current;
  const exit=useRef(new Animated.Value(0)).current;
  const particles=useRef(new Animated.Value(0)).current;
  const running=useRef<Animated.CompositeAnimation|undefined>(undefined);
  const skipButton=useRef<View>(null);
  const restoreTab=useRef(false);
  const dismiss=useCallback(()=>{
    if(Platform.OS==="web"&&document.activeElement===(skipButton.current as unknown as HTMLElement|null))
      restoreTab.current=true;
    setVisible(false);
  },[]);
  const skipIntro=useCallback(()=>{running.current?.stop();dismiss();},[dismiss]);
  useEffect(()=>{
    if(Platform.OS!=="web")return;
    if(!visible){
      if(restoreTab.current&&document.visibilityState==="visible"&&document.activeElement===document.body)
        document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
      restoreTab.current=false;
      return;
    }
    if(document.activeElement===document.body)skipButton.current?.focus();
    function onKeyDown(event:KeyboardEvent){
      if(event.key==="Escape"){
        event.preventDefault();skipIntro();
      }else if(event.key==="Tab"){
        // The only control on the brief intro is Skip. Do not tab behind it.
        event.preventDefault();skipButton.current?.focus();
      }
    }
    document.addEventListener("keydown",onKeyDown,true);
    return ()=>document.removeEventListener("keydown",onKeyDown,true);
  },[visible,skipIntro]);
  useEffect(()=>{
    let alive=true;
    let skip=false;
    const sub=AccessibilityInfo.addEventListener("reduceMotionChanged",reduced=>{if(reduced){skip=true;skipIntro();}});
    const background=AppState.addEventListener("change",state=>{if(state!=="active"){skip=true;skipIntro();}});
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced=>{
      if(!alive||skip||reduced)return;
      if(Platform.OS==="web"){
        if(typeof window!=="undefined"&&(window.matchMedia("(prefers-reduced-motion: reduce)").matches||
          document.activeElement!==document.body))return;
        try{if(sessionStorage.getItem(intro.sessionKey))return;sessionStorage.setItem(intro.sessionKey,"1");}catch{/* Storage may be unavailable. */}
      }
      reveal.setValue(0);exit.setValue(0);particles.setValue(0);
      setVisible(true);
      const animation=Animated.parallel([
        Animated.sequence([
          Animated.timing(reveal,{toValue:1,duration:intro.reveal,easing:Easing.bezier(.22,1,.36,1),useNativeDriver:true}),
          Animated.delay(intro.hold),
          Animated.timing(exit,{toValue:1,duration:intro.exit,easing:Easing.bezier(.25,.1,.25,1),useNativeDriver:true}),
        ]),
        Animated.timing(particles,{toValue:intro.reveal+intro.hold+intro.exit,duration:intro.reveal+intro.hold+intro.exit,easing:Easing.linear,useNativeDriver:true}),
      ]);
      running.current=animation;
      animation.start(({finished})=>{if(alive&&finished)dismiss();});
    }).catch(()=>{});
    return()=>{alive=false;running.current?.stop();sub.remove();background.remove();};
  },[reveal,exit,particles,dismiss,skipIntro]);
  if(!visible)return null;
  return <Animated.View {...(Platform.OS==="web"?{role:"dialog" as const,"aria-modal":true,accessibilityLabel:"WINTERFELL intro"}:{})}
    accessibilityViewIsModal style={[styles.cover,{opacity:exit.interpolate({inputRange:[0,1],outputRange:[1,0]}),transform:[{scale:exit.interpolate({inputRange:[0,1],outputRange:[1,1.04]})}]}]}>
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.art}>
      <Image source={require("./assets/winterfell-intro-backdrop.png")} style={styles.backdrop} resizeMode="cover"/>
      <View style={[styles.orbit,{width:Math.min(width*.9,intro.orbitWidth)}]}/><View style={[styles.orbit,{width:Math.min(width*.9,intro.orbitWidth),transform:[{rotate:"22deg"}]}]}/>
      {intro.particles.map((p,i)=>{
        const progress=Animated.subtract(particles,p.delay);
        return <Animated.View key={i} style={[styles.frost,{left:`${p.x}%`,top:`${p.y}%`,opacity:progress.interpolate({inputRange:[0,intro.particleDuration/2,intro.particleDuration],outputRange:[0,.7,0],extrapolate:"clamp"}),transform:[{translateY:progress.interpolate({inputRange:[0,intro.particleDuration],outputRange:[14,-20],extrapolate:"clamp"})}]}]}/>;
      })}
      <Animated.View style={[styles.lockup,{opacity:reveal,transform:[{translateY:reveal.interpolate({inputRange:[0,1],outputRange:[16,0]})},{scale:reveal.interpolate({inputRange:[0,1],outputRange:[.93,1]})}]}]}>
        <Image source={require("./assets/winterfell-mark.png")} style={{width:intro.markWidth,height:intro.markHeight}} resizeMode="contain"/>
        <Text allowFontScaling={false} style={[styles.name,{fontSize:width<350?22:27}]}>{intro.name}</Text><Text style={styles.sub}>{intro.subtitle}</Text><Text style={styles.tag}>{intro.tagline}</Text>
      </Animated.View>
    </View>
    <Pressable ref={skipButton} accessibilityRole="button" onPress={skipIntro} style={styles.skip}><Text style={styles.skipText}>Skip intro</Text></Pressable>
  </Animated.View>;
}
const styles=StyleSheet.create({cover:{...StyleSheet.absoluteFillObject,zIndex:100,backgroundColor:"#09090f",alignItems:"center",justifyContent:"center"},art:{...StyleSheet.absoluteFillObject,alignItems:"center",justifyContent:"center",overflow:"hidden"},backdrop:{...StyleSheet.absoluteFillObject,width:"100%",height:"100%"},orbit:{position:"absolute",height:intro.orbitHeight,borderWidth:1,borderColor:"#382653",borderRadius:310,transform:[{rotate:"-22deg"}]},frost:{position:"absolute",width:3,height:3,borderRadius:2,backgroundColor:"#D8CCFF"},lockup:{alignItems:"center",gap:12},name:{fontSize:27,fontWeight:"700",letterSpacing:5,color:"#F5F3FF",textAlign:"center"},sub:{fontSize:10,letterSpacing:2,color:"#C4B5FD"},tag:{fontSize:14,color:"#DDD6FE"},skip:{position:"absolute",bottom:32,right:24,borderWidth:1,borderColor:"#5B4377",borderRadius:20,paddingHorizontal:14,paddingVertical:12,minHeight:48,minWidth:88,justifyContent:"center",alignItems:"center",maxWidth:"90%",backgroundColor:"#252032"},skipText:{color:"#E9D5FF",fontSize:12,textAlign:"center"}});
