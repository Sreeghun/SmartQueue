"use client";

import {useCallback,useEffect,useRef} from "react";
import type {ReactNode} from "react";
import styles from "./discover-results.module.css";

export function DiscoverResults({children}:{children:ReactNode}){
  const grid=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const root=grid.current;
    if(!root||typeof IntersectionObserver!=="function")return;
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    let observer:IntersectionObserver|undefined;
    function observe(){
      observer?.disconnect();
      if(!root)return;
      if(motion.matches){
        for(const card of root.children){
          if(card instanceof HTMLElement&&card.dataset.discoverRevealed)card.dataset.discoverMotionStatic="true";
        }
        return;
      }
      observer=new IntersectionObserver((entries)=>{
        if(motion.matches)return;
        for(const {target,isIntersecting} of entries){
          if(!isIntersecting||!root.contains(target)||!(target instanceof HTMLElement))continue;
          const rect=target.getBoundingClientRect();
          if(rect.bottom<=0||rect.top>=window.innerHeight)continue;
          observer?.unobserve(target);
          if(target.contains(document.activeElement))target.dataset.discoverMotionStatic="true";
          target.dataset.discoverRevealed="true";
        }
      },{threshold:0.12});
      for(const card of root.children){
        if(card instanceof HTMLElement&&!card.dataset.discoverRevealed)observer.observe(card);
      }
    }
    observe();
    motion.addEventListener("change",observe);
    return()=>{observer?.disconnect();motion.removeEventListener("change",observe);};
  },[children]);

  return <div ref={grid} className={`sq-results ${styles.grid}`} onFocus={event=>{
    const card=event.target.closest<HTMLElement>(".wf-business");
    if(card?.parentElement===event.currentTarget)card.dataset.discoverMotionStatic="true";
  }}>{children}</div>;
}

export function DiscoverResultCard({children,onFocusLost}:{children:ReactNode;onFocusLost:()=>void}){
  const trackFocus=useCallback((card:HTMLElement|null)=>{
    if(!card)return;
    return ()=>{
      // Do not redirect someone who has already moved to another result or filter.
      if(card.contains(card.ownerDocument.activeElement))onFocusLost();
    };
  },[onFocusLost]);
  return <article ref={trackFocus} className="sq-result wf-business">{children}</article>;
}
