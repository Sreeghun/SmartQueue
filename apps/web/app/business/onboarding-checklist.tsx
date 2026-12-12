"use client";

import Link from "next/link";
import {useEffect,useId,useRef,useState} from "react";
import styles from "./onboarding-checklist.module.css";

const steps=[
  {
    title:"Business details",
    summary:"Decide how customers should identify and contact your business.",
    items:["Business display name","Business category","Customer-facing contact channel"],
    prepare:"For the business application, prepare a display name, a short business identifier, your business category and the business timezone. Decide separately which contact details you eventually want customers to see.",
  },
  {
    title:"Branch and hours",
    summary:"Plan the first location and its regular opening hours in the branch’s local time.",
    items:["Branch name and customer-facing location","Local timezone and opening hours","Breaks, closed days and holiday exceptions"],
    prepare:"Start with one location. Plan the timezone, a normal week of hours, and any dates when you cannot accept appointments. Opening hours describe the branch; bookable times are set separately.",
  },
  {
    title:"Services and prices",
    summary:"Decide what customers can book and how much time to reserve for each service.",
    items:["Service names and descriptions","Price or availability on request","Duration and any cleanup or setup time"],
    prepare:"Pick a service customers can recognise. Plan a normal visit length plus any setup or cleanup buffer, and whether to show a price. A listed price is not a customer payment or receipt.",
  },
  {
    title:"Staff and capacity",
    summary:"Plan who can deliver each service and how many visits the business can handle.",
    items:["Professionals and services they offer","Staff schedules and usable resources","Appointment and walk-in capacity"],
    prepare:"List which professionals can offer each service and what rooms or equipment they need. Decide which staff need reception or counter access, and which capacity to reserve for walk-ins.",
  },
  {
    title:"Payment setup",
    summary:"Plan how to receive customer payments. This is separate from paying for the ₹999 WINTERFELL subscription.",
    items:["Your business’s payment QR or UPI ID","Bank details for receiving payments, private by default","A verified payment record before marking a booking paid"],
    note:"Showing a QR or UPI ID does not verify a payment or mark a booking paid. Do not enter financial details here.",
    prepare:"Keep the ₹999 monthly WINTERFELL platform subscription separate from any customer payment you may accept later. This preview does not connect a payment provider, collect bank details, or confirm either kind of payment.",
  },
  {
    title:"Review and publish",
    summary:"Check what customers could see and what needs verification before deciding to publish.",
    items:["Review public business, branch and service details","Review verification requirements","Publish only after an explicit review and confirmation"],
    note:"This is the last step of the preview. The business is not verified or published.",
    prepare:"When you’re ready to apply, sign in and open the business application in Account. Submitting the application does not grant workspace access, verify the business or publish a listing.",
  },
] as const;

export function BusinessOnboardingChecklist(){
  const [active,setActive]=useState(0);
  const [reviewed,setReviewed]=useState<ReadonlySet<number>>(()=>new Set([0]));
  const [expanded,setExpanded]=useState<ReadonlySet<number>>(()=>new Set());
  const id=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  const stepButtons=useRef<(HTMLButtonElement|null)[]>([]);
  const focusAfterChange=useRef(false);
  const step=steps[active];
  const remaining=steps.slice(0,-1).map((item,index)=>({item,index})).filter(({index})=>!reviewed.has(index));
  useEffect(()=>{
    if(focusAfterChange.current){
      focusAfterChange.current=false;
      heading.current?.focus();
    }
  },[active]);

  function select(index:number){
    if(index===active){
      // Center the current preview so the sticky header cannot cover it.
      heading.current?.focus({preventScroll:true});
      heading.current?.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
      return;
    }
    focusAfterChange.current=true;
    setActive(index);
    setReviewed(previous=>previous.has(index)?previous:new Set([...previous,index]));
  }

  function rememberDisclosure(index:number,open:boolean){
    setExpanded(previous=>{
      if(previous.has(index)===open)return previous;
      const next=new Set(previous);
      if(open)next.add(index);else next.delete(index);
      return next;
    });
  }

  function advance(){
    if(active===steps.length-1){
      setExpanded(new Set());
      select(0);
      setReviewed(new Set([0]));
    }else select(active+1);
  }

  return <section className={styles.checklist} aria-labelledby={id+"-title"}>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Owner setup preview</p>
      <h2 id={id+"-title"}>Business onboarding checklist</h2>
      <p>Walk through what you’ll need. Revisit steps freely. Open guidance stays open while you use this preview. No details are saved or published, and no payment is taken.</p>
    </header>
    <div className={styles.layout}>
      <nav aria-label="Business onboarding steps">
        <ol className={styles.steps}>
          {steps.map((item,index)=><li key={item.title}><button
            className={styles.stepButton} type="button" aria-current={active===index?"step":undefined}
            aria-controls={id+"-preview"} ref={node=>{stepButtons.current[index]=node;}}
            onClick={()=>select(index)}>
            <span className={styles.number} aria-hidden="true">{String(index+1).padStart(2,"0")}</span>
            <span>{item.title}</span>
          </button></li>)}
        </ol>
      </nav>
      <div id={id+"-preview"} className={styles.preview}>
        <p className={styles.eyebrow} id={id+"-position"}>Step {active+1} of {steps.length} · Preview only</p>
        <h3 tabIndex={-1} aria-describedby={id+"-position"} ref={heading}>{step.title}</h3>
        <p>{step.summary}</p>
        <ul className={styles.details}>
          {step.items.map(item=><li key={item}>{item}</li>)}
        </ul>
        {"note" in step&&<p className={styles.note}>{step.note}</p>}
        <details key={step.title} className={styles.prepare} open={expanded.has(active)}
          onToggle={event=>rememberDisclosure(active,event.currentTarget.open)}>
          <summary>What to prepare</summary>
          <p>{step.prepare}</p>

        </details>
        {active===steps.length-1&&<section className={styles.reviewProgress} aria-labelledby={id+"-progress"}>
          <h4 id={id+"-progress"}>Before you apply</h4>
          <p>{steps.length-1-remaining.length} of {steps.length-1} preparation steps opened in this preview. Opening a step does not complete an application.</p>
          {remaining.length>0&&<ul>{remaining.map(({item,index})=><li key={item.title}>
            <button type="button" onClick={()=>select(index)}>Review {item.title}</button>
          </li>)}</ul>}
        </section>}
        {(active===0||active===steps.length-1)&&<section className={styles.handoff} aria-labelledby={id+"-account-heading"}>
          <h4 id={id+"-account-heading"}>What you can do today</h4>
          <dl className={styles.handoffOptions}>
            <div><dt>Starting an application?</dt>
              <dd>Sign in to apply. This won’t start a subscription or open the workspace.</dd></div>
            <div><dt>Already applied?</dt>
              <dd>Use the same account to check your application. If it’s pending, don’t apply again.</dd></div>
          </dl>
          <p>Verification and checkout aren’t live here. Don’t send money to activate access.</p>
          <Link className={styles.account} href="/account#business-application">Open business application in Account</Link>
        </section>}
        <div className={styles.actions}>
          {active>0&&<button type="button" onClick={()=>select(active-1)}>Previous step</button>}
          <button type="button" className={styles.next} onClick={advance}>
            {active===steps.length-1?"Restart preview":"Next step"}
          </button>
          <button type="button" onClick={()=>{
            const current=stepButtons.current[active];
            current?.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
            current?.focus({preventScroll:true});
          }}>Back to step list</button>
        </div>
      </div>
    </div>
  </section>;
}
