"use client";

import {useEffect,useRef} from "react";
import type {ReactNode} from "react";
import styles from "./public-profile.module.css";

export function ProfileHeadingArrival({id,children}:{id:string;children:ReactNode}){
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    const element=heading.current;
    const section=element?.closest("section");
    if(!element||!section||typeof IntersectionObserver!=="function")return;
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    const top=element.getBoundingClientRect().top;
    // A heading already in view (including restored scroll positions) simply starts visible.
    if(motion.matches||top<window.innerHeight||section.contains(document.activeElement))return;
    const observer=new IntersectionObserver(entries=>{
      const rect=element.getBoundingClientRect();
      if(!entries.some(entry=>entry.isIntersecting)||rect.bottom<=0||rect.top>=window.innerHeight||motion.matches)return;
      observer.disconnect();
      if(!section.contains(document.activeElement))element.dataset.profileArrived="true";
    },{threshold:.2});
    const stayStill=()=>{
      observer.disconnect();
      delete element.dataset.profileArrived;
    };
    const onPreferenceChange=()=>{if(motion.matches)stayStill();};
    observer.observe(element);
    section.addEventListener("focusin",stayStill);
    motion.addEventListener("change",onPreferenceChange);
    return()=>{
      observer.disconnect();
      section.removeEventListener("focusin",stayStill);
      motion.removeEventListener("change",onPreferenceChange);
    };
  },[]);
  return <h2 id={id} ref={heading} className={styles.arrival}><span>{children}</span></h2>;
}
