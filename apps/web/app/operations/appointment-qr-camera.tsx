"use client";

import {useEffect,useEffectEvent,useRef,useState} from "react";
import styles from "./appointment-check-in.module.css";

export const appointmentCode=/^Appointment [A-Za-z0-9_-]{43}$/;

export function AppointmentQrCamera({onCode,onClose}:{onCode:(code:string)=>void;onClose:(reason?:string)=>void}){
  const closeButton=useRef<HTMLButtonElement>(null);
  const video=useRef<HTMLVideoElement>(null);
  const [ready,setReady]=useState(false);
  const [sawOtherCode,setSawOtherCode]=useState(false);
  const decoded=useEffectEvent(onCode);
  const close=useEffectEvent(onClose);
  useEffect(()=>{
    const frame=window.requestAnimationFrame(()=>{
      if(document.activeElement===document.body)closeButton.current?.focus();
    });
    return ()=>window.cancelAnimationFrame(frame);
  },[]);
  useEffect(()=>{
    let active=true,stream:MediaStream|undefined,timer:number|undefined;
    const target=video.current;
    function stop(){
      active=false;window.clearInterval(timer);window.clearTimeout(timeout);
      stream?.getTracks().forEach(track=>track.stop());
      if(target)target.srcObject=null;
    }
    function finish(reason:string){stop();close(reason);}
    function visibility(){if(document.hidden)finish("Camera paused. Open it again to scan.");}
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pagehide",stop);
    const timeout=window.setTimeout(()=>finish("Camera closed after two minutes. Open it again to scan."),120_000);
    async function begin(){
      if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){
        finish("Live scanning needs a secure connection and a supported camera. Enter the code instead.");return;
      }
      try{
        stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:960}}});
        if(!active||!target){stream.getTracks().forEach(track=>track.stop());return;}
        for(const track of stream.getVideoTracks())track.onended=()=>{if(active)finish("Camera disconnected. Enter the code or reopen the camera.");};
        target.srcObject=stream;
        const {default:decode}=await import("jsqr");
        if(!active)return;
        await target.play();
        if(!active)return;
        const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});
        if(!ctx){finish("Live scanning is unavailable. Enter the code instead.");return;}
        setReady(true);
        timer=window.setInterval(()=>{
          if(target.readyState<2||!target.videoWidth||!target.videoHeight)return;
          const scale=Math.min(1,800/Math.max(target.videoWidth,target.videoHeight));
          const width=Math.max(1,Math.round(target.videoWidth*scale)),height=Math.max(1,Math.round(target.videoHeight*scale));
          if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
          try{
            ctx.drawImage(target,0,0,width,height);
            const qr=decode(ctx.getImageData(0,0,width,height).data,width,height,{inversionAttempts:"dontInvert"});
            if(!qr)return;
            if(appointmentCode.test(qr.data)){stop();decoded(qr.data);return;}
            // Never look up, show, or retain the contents of an unrelated code.
            setSawOtherCode(true);
          }catch{finish("Could not read the camera. Reopen it or enter the code.");}
        },180);
      }catch(e){
        if(active)finish(e instanceof DOMException&&e.name==="NotAllowedError"
          ?"Camera permission was denied. Allow it in your browser or enter the code."
          :"Could not open the camera. Reopen it or enter the code.");
      }
    }
    void begin();
    return ()=>{document.removeEventListener("visibilitychange",visibility);window.removeEventListener("pagehide",stop);stop();};
  },[]);
  return <div className={styles.camera}>
    <div className={styles.viewfinder}><video ref={video} muted playsInline aria-label="Live QR camera preview"/>
      {ready&&<span aria-hidden="true"/>}</div>
    <p role="status">{sawOtherCode
      ?"That wasn’t an appointment QR. Scan the QR from the customer’s booking, or close the camera to enter the code."
      :ready?"Keep the full QR in the guide.":"Waiting for camera permission…"}</p>
    <button type="button" ref={closeButton} className="sq-outline" onClick={()=>onClose()}>Close camera</button>
    <small>Only the QR code is sent. Camera frames stay on this device.</small>
  </div>;
}
