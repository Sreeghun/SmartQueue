"use client";
import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import type { Session } from "../../lib/schedule-api";
import { SignIn } from "../book/auth";
import { useSession } from "../session-provider";
import { MyInvitations } from "../operations/staff";
import { SavedBusinesses } from "../book/profile";
import { DependentProfiles } from "./dependent-profiles";
import styles from "./account.module.css";
import { BusinessApplication } from "./business-application";

import { ActiveSessions } from "./active-sessions";
export default function AccountPage() {
  const { session, checking, unavailable, logoutPending, setSession, signOut } = useSession();
  return <div className={"sq-shell "+styles.shell} data-theme="dark">
    <header className={"sq-nav "+styles.nav}>
      <Link className="sq-brand" href="/book">WINTERFELL</Link>
      <nav aria-label="Account navigation"><Link href="/book">Customer view</Link></nav>
      {session && <button className="sq-outline" onClick={() => signOut(session.session_id)}>Sign out</button>}
    </header>
    <main id="wf-main" tabIndex={-1} className={"sq-main "+styles.main}>
      <section className="sq-section" aria-labelledby="account-title">
        <div className={styles.intro}>
          <p className="sq-kicker">Your account</p>
          <h1 id="account-title">Identity &amp; access</h1>
          <p>Manage your sign-in, saved businesses and booking profiles.</p>
        </div>
        {checking || unavailable || logoutPending ? <p className={styles.status} role="status">Secure session check in progress or unavailable. Review the session notice above.</p>
          : session ? <AccountWorkspace key={session.session_id} session={session}/> : <AccountSignIn onSession={setSession}/>}
      </section>
    </main>
  </div>;
}

const businessApplicationHash=()=>window.location.hash==="#business-application";
const noServerHash=()=>false;
function subscribeToHash(update:()=>void){
  window.addEventListener("hashchange",update);
  return ()=>window.removeEventListener("hashchange",update);
}

function AccountSignIn({onSession}:{onSession:(session:Session)=>void}){
  const handoff=useSyncExternalStore(subscribeToHash,businessApplicationHash,noServerHash);
  useEffect(()=>{
    if(handoff)document.getElementById("business-application-title")?.focus();
  },[handoff]);
  return <div className="sq-auth" id="business-application">
    {handoff&&<h2 id="business-application-title" tabIndex={-1}>Sign in to manage your business application</h2>}
    <SignIn onSession={onSession}/>
  </div>;
}

function AccountWorkspace({ session }: { session: Session }) {
  const { expireSession, refreshSession } = useSession();
  return <div className="sq-ops-grid">
    <ActiveSessions sessionRef={session.session_id} onExpired={expireSession}/>
    <BusinessApplication sessionRef={session.session_id} onExpired={expireSession}/>
    <MyInvitations session={session} onAccepted={()=>void refreshSession()}/><SavedBusinesses session={session}/><DependentProfiles sessionRef={session.session_id} onExpired={()=>expireSession(session.session_id)}/>
  </div>;
}
