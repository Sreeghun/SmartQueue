"use client";

import {useEffect,useId,useRef,useState} from "react";
import styles from "./onboarding-checklist.module.css";

const steps=[
  {
    title:"Business details",
    summary:"Decide how customers should identify and contact your business.",
    items:["Business display name","Business category","Customer-facing contact channel"],
  },
  {
    title:"Branch and hours",
    summary:"Plan the first location and its regular opening hours in the branch’s local time.",
    items:["Branch name and customer-facing location","Local timezone and opening hours","Breaks, closed days and holiday exceptions"],
  },
  {
    title:"Services and prices",
    summary:"Decide what customers can book and how much time to reserve for each service.",
    items:["Service names and descriptions","Price or availability on request","Duration and any cleanup or setup time"],
  },
  {
    title:"Staff and capacity",
    summary:"Plan who can deliver each service and how many visits the business can handle.",
    items:["Professionals and services they offer","Staff schedules and usable resources","Appointment and walk-in capacity"],
  },
  {
    title:"Payment setup",
    summary:"Plan how to receive customer payments. This is separate from paying for the ₹999 WINTERFELL subscription.",
    items:["Your business’s payment QR or UPI ID","Bank details for receiving payments, private by default","A verified payment record before marking a booking paid"],
    note:"Showing a QR or UPI ID does not verify a payment or mark a booking paid. Do not enter financial details here.",
  },
  {
    title:"Review and publish",
    summary:"Check what customers could see and what needs verification before deciding to publish.",
    items:["Review public business, branch and service details","Review verification requirements","Publish only after an explicit review and confirmation"],
    note:"This is the last step of the preview. The business is not verified or published.",
  },
] as const;

export function BusinessOnboardingChecklist(){
  const [active,setActive]=useState(0);
  const id=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  const focusAfterChange=useRef(false);
  const step=steps[active];
  useEffect(()=>{
    if(focusAfterChange.current){
      focusAfterChange.current=false;
      heading.current?.focus();
    }
  },[active]);

  function select(index:number){
    if(index===active)return;
    focusAfterChange.current=true;
    setActive(index);
  }

  return <section className={styles.checklist} aria-labelledby={id+"-title"}>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Owner setup preview</p>
      <h2 id={id+"-title"}>Business onboarding checklist</h2>
      <p>Walk through what you’ll need. This preview does not collect, save or publish anything, and no payment is taken.</p>
    </header>
    <div className={styles.layout}>
      <nav aria-label="Business onboarding steps">
        <ol className={styles.steps}>
          {steps.map((item,index)=><li key={item.title}><button
            className={styles.stepButton} type="button" aria-current={active===index?"step":undefined}
            aria-controls={id+"-preview"} onClick={()=>select(index)}>
            <span className={styles.number} aria-hidden="true">{String(index+1).padStart(2,"0")}</span>
            <span>{item.title}</span>
          </button></li>)}
        </ol>
      </nav>
      <div id={id+"-preview"} className={styles.preview}>
        <p className={styles.eyebrow}>Step {active+1} of {steps.length}</p>
        <h3 tabIndex={-1} ref={heading}>{step.title}</h3>
        <p>{step.summary}</p>
        <ul className={styles.details}>
          {step.items.map(item=><li key={item}>{item}</li>)}
        </ul>
        {"note" in step&&<p className={styles.note}>{step.note}</p>}
        <div className={styles.actions}>
          {active>0&&<button type="button" onClick={()=>select(active-1)}>Previous step</button>}
          <button type="button" className={styles.next} onClick={()=>select(active===steps.length-1?0:active+1)}>
            {active===steps.length-1?"Restart preview":"Next step"}
          </button>
        </div>
      </div>
    </div>
  </section>;
}
