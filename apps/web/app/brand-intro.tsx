"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { intro } from "../../../packages/brand-intro/index";
import mark from "../../mobile/assets/winterfell-mark.png";
import backdrop from "../../mobile/assets/winterfell-intro-backdrop.png";

export function BrandIntro(){
  const [show,setShow]=useState(false);
  useEffect(()=>{
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    if(motion.matches)return;
    try{if(sessionStorage.getItem(intro.sessionKey))return;}catch{/* Storage may be unavailable. */}
    let end:number|undefined;
    const start=window.setTimeout(()=>{
      if(motion.matches)return;
      try{sessionStorage.setItem(intro.sessionKey,"1");}catch{/* Storage may be unavailable. */}
      setShow(true);
      end=window.setTimeout(()=>setShow(false),intro.reveal+intro.hold+intro.exit+150);
    },0);
    const skip=()=>{clearTimeout(start);setShow(false);};
    const onKey=(event:KeyboardEvent)=>{if(event.key==="Escape"||event.key==="Tab")skip();};
    const onMotion=()=>{if(motion.matches)skip();};
    window.addEventListener("keydown",onKey);motion.addEventListener("change",onMotion);
    return()=>{clearTimeout(start);clearTimeout(end);window.removeEventListener("keydown",onKey);motion.removeEventListener("change",onMotion);};
  },[]);
  if(!show)return null;
  const timing={"--wf-reveal":`${intro.reveal}ms`,"--wf-hold":`${intro.hold}ms`,"--wf-exit":`${intro.exit}ms`,"--wf-particle":`${intro.particleDuration}ms`} as CSSProperties;
  return <div className="wf-intro" style={timing} onAnimationEnd={event=>{if(event.target===event.currentTarget&&event.animationName==="wf-intro-exit")setShow(false);}}>
    <div className="wf-intro-art" aria-hidden="true">
      <Image src={backdrop} alt="" fill unoptimized loading="eager" className="wf-intro-backdrop"/>
      <div className="wf-intro-orbit"/><div className="wf-intro-orbit wf-intro-orbit-alt"/>
      {intro.particles.map((p,i)=><i key={i} className="wf-frost" style={{left:`${p.x}%`,top:`${p.y}%`,animationDelay:`${p.delay}ms`}}/>)}
      <div className="wf-intro-lockup"><Image src={mark} alt="" width={intro.markWidth} height={intro.markHeight} unoptimized loading="eager"/><strong>{intro.name}</strong><span>{intro.subtitle}</span><p>{intro.tagline}</p></div>
    </div>
    <button type="button" className="wf-intro-skip" onClick={()=>setShow(false)}>Skip intro</button>
  </div>;
}
