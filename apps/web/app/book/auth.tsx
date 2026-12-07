"use client";
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Session } from "../../lib/schedule-api";

type Challenge = { challenge_id: string; resend_after: string; expires_at: string };
export function SignIn({ onSession }: { onSession: (s: Session) => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(0);
  const [expiry, setExpiry] = useState(0);
  const cooldown = Math.max(0, Math.ceil((Math.max(resendAt, retryAt) - now) / 1000));
  const verifyCooldown = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const expired = expiry > 0 && now >= expiry;
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const initial = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, 1000);
    return () => { window.clearTimeout(initial); window.clearInterval(interval); };
  }, []);
  function handleError(e: unknown) {
    if (e instanceof ApiFailure && e.status === 429) {
      const time = Date.now();
      setNow(time);
      setRetryAt(time + (e.retryAfter ?? 30) * 1000);
    }
    setError(e instanceof Error ? e.message : "Could not sign in.");
  }
  async function requestCode() {
    if (busy || cooldown > 0) return;
    setBusy(true);
    setError("");
    try {
      const r = await request<Challenge>(apiBase, `/auth/${mode}`, { method: "POST", body: { channel: "email", identifier: email } });
      const time = Date.now();
      setNow(time);
      setChallenge(r.challenge_id);
      setCode("");
      setResendAt(Number.isFinite(Date.parse(r.resend_after)) ? Date.parse(r.resend_after) : time + 30000);
      setExpiry(Number.isFinite(Date.parse(r.expires_at)) ? Date.parse(r.expires_at) : time + 300000);
    } catch (e) { handleError(e); } finally { setBusy(false); }
  }
  return <form className="sq-form wf-auth-form" onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    if (!challenge) { await requestCode(); return; }
    if (verifyCooldown > 0 || expired) return;
    setBusy(true); setError("");
    try {
      onSession(await request<Session>(apiBase, "/auth/web/verify-otp", { method: "POST", body: { challenge_id: challenge, code } }));
    } catch (e) { handleError(e); } finally { setBusy(false); }
  }}>
    <div className="wf-auth-heading"><ShieldCheck size={22} aria-hidden="true"/><span>PRIVATE · SECURE ACCESS</span></div>
    <h3>{challenge ? "Verify your email" : mode === "login" ? "Welcome back" : "Create account"}</h3>
    {challenge ? <>
      <label>Verification code<input autoComplete="one-time-code" inputMode="numeric" required pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value)}/></label>
      {expired && <p role="status">This code has expired. Request a new code.</p>}
      <button type="button" className="sq-outline" disabled={busy || cooldown > 0} onClick={() => void requestCode()}>{cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}</button>
      <button type="button" className="sq-text" disabled={busy} onClick={() => { setChallenge(""); setCode(""); setError(""); }}>Use another email</button>
    </> : <>
      <label>Email<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)}/></label>
      <button type="button" className="sq-text" disabled={busy} onClick={() => setMode(mode === "login" ? "register" : "login")}>{mode === "login" ? "Create an account instead" : "Already registered? Sign in"}</button>
    </>}
    {error && <p role="alert" className="sq-error">{error}</p>}
    {verifyCooldown > 0 && <p role="status">Try again in {verifyCooldown} seconds.</p>}
    <button className="sq-primary" disabled={busy || (challenge ? verifyCooldown > 0 || expired : cooldown > 0)}>{busy ? "Please wait…" : challenge ? "Verify code" : cooldown > 0 ? `Request code in ${cooldown}s` : "Request code"}</button>
    {process.env.NODE_ENV !== "production" && <small>Local development uses the configured test OTP. Real OTP delivery is not connected.</small>}
  </form>;
}
