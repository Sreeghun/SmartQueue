"use client";
import { useState } from "react";
import { apiBase, request } from "../../lib/schedule-api";
import type { Session } from "../../lib/schedule-api";
export function SignIn({onSession}:{onSession:(s:Session)=>void}){
  const [email,setEmail]=useState("");const [code,setCode]=useState("");const [challenge,setChallenge]=useState("");const [mode,setMode]=useState<"login"|"register">("login");const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  return <form className="sq-form" onSubmit={async e=>{e.preventDefault();setBusy(true);setError("");try{if(challenge){onSession(await request<Session>(apiBase,"/auth/verify-otp",{method:"POST",body:{challenge_id:challenge,code}}));}else{const r=await request<{challenge_id:string}>(apiBase,`/auth/${mode}`,{method:"POST",body:{channel:"email",identifier:email}});setChallenge(r.challenge_id);}}catch(e){setError(e instanceof Error?e.message:"Could not sign in.");}finally{setBusy(false);}}}>
    <h3>{challenge?"Verify your email":mode==="login"?"Sign in":"Create account"}</h3>
    {challenge?<><label>Verification code<input autoComplete="one-time-code" inputMode="numeric" required pattern="[0-9]{6}" value={code} onChange={e=>setCode(e.target.value)}/></label><button type="button" className="sq-text" onClick={()=>{setChallenge("");setCode("");}}>Use another email</button></>:<><label>Email<input type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><button type="button" className="sq-text" onClick={()=>setMode(mode==="login"?"register":"login")}>{mode==="login"?"Create an account instead":"Already registered? Sign in"}</button></>}
    {error&&<p role="alert" className="sq-error">{error}</p>}<button className="sq-primary" disabled={busy}>{busy?"Please wait…":challenge?"Verify code":"Request code"}</button><small>Local development uses the configured test OTP. Real OTP delivery is not connected.</small>
  </form>;
}
