"use client";
import staffStyles from "./staff-access.module.css";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";

type Purpose = "enroll" | "reverify" | "recover";
type Challenge = { challenge_id: string; expires_at: string };
type Proof = {
  verified_until: string;
  setup_key?: string;
  algorithm?: string;
  digits?: string;
  period?: string;
};
type Flow =
  | { stage: "idle" }
  | { stage: "identity"; purpose: Purpose; challenge: Challenge }
  | { stage: "authenticator"; challenge: Challenge; until: number; setupKey: string; replacement?: boolean }
  | { stage: "recovery-code"; challenge: Challenge; until: number }
  | { stage: "recovery-setup"; challenge: Challenge; until: number }
  | { stage: "enrolled" }
  | { stage: "backup"; codes: string[]; until: number }
  | { stage: "verified"; until: number };

type Scope = { tenant: string; sessionRef: string; onRecovered: (reference: string) => void };
type Step = "start" | "identity" | "authenticator" | "recovery" | "replacement";
const prefix = "/privileged-mfa";
const enabled = process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_PRIVILEGED_MFA_TEST === "true";

function failure(error: unknown, step: Step): string {
  if (error instanceof ApiFailure) {
    if ([404, 503].includes(error.status)) return "Test verification is not available in this environment.";
    if (error.status === 403) return "Only an active owner of this business can use this panel.";
    if (error.status === 429) return "Too many requests. Wait before starting a new verification.";
    if (error.status === 409) return step === "start"
      ? "This test account already has an authenticator. To replace it, start test recovery with an unused backup code."
      : "Authenticator setup changed. Close private setup and start a new verification.";
    if (error.status === 401) return step === "start"
      ? "Your session may have ended. Sign in again before continuing."
      : "That code or challenge was not accepted. Check the code or start again.";
  }
  if (step === "replacement") return "Replacement could not be confirmed. Check whether you are still signed in before retrying.";
  return step === "identity"
    ? "Verification response unavailable. If a setup key was already issued, it cannot be retrieved. Close and start again."
    : "Verification could not be completed. No change to your sign-in requirements was made.";
}

export function PrivilegedMfaPanel({ tenant, sessionRef, onRecovered }: Scope) {
  return <section className="sq-panel" aria-label="Owner account protection">
    <div className={`sq-section-head ${staffStyles.heading}`}><div>
      <p className="sq-kicker">People / security</p>
      <h3>Owner account protection</h3>
    </div><span className="sq-kicker">{enabled ? "Test only" : "Unavailable"}</span></div>
    <p>Try authenticator setup or confirm your account identity again. Existing sign-in and staff permissions stay unchanged.</p>
    {!enabled ? <p>Test verification is disabled in this environment. Production enrollment and recovery are not available.</p>
      : <MfaFlow key={tenant + ":" + sessionRef} tenant={tenant} sessionRef={sessionRef} onRecovered={onRecovered}/>}
  </section>;
}

function MfaFlow({ tenant, sessionRef, onRecovered }: Scope) {
  const [flow, setFlow] = useState<Flow>({ stage: "idle" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inflight = useRef<AbortController | null>(null);
  const scope = useRef<HTMLDivElement>(null);
  const stageFocus = useRef<HTMLElement | null>(null);
  function focusTarget(node: HTMLElement | null) { if (node) stageFocus.current = node; }
  const returnPurpose = useRef<Purpose>("enroll");
  const previousStage = useRef<Flow["stage"]>("idle");

  useLayoutEffect(() => {
    if (previousStage.current === flow.stage) return;
    previousStage.current = flow.stage;
    // A completed private request must not pull focus back from another control.
    if (document.hidden || !document.hasFocus()) return;
    const active = document.activeElement;
    if (active === document.body || scope.current?.contains(active)) {
      const target = flow.stage === "idle"
        ? scope.current?.querySelector<HTMLButtonElement>(`[data-mfa-start="${returnPurpose.current}"]`)
        : stageFocus.current;
      target?.focus();
    }
  }, [flow.stage]);
  const deadline = flow.stage === "identity" ? Date.parse(flow.challenge.expires_at)
    : "until" in flow ? flow.until : null;

  function reset() {
    inflight.current?.abort();
    inflight.current = null;
    setFlow({ stage: "idle" });
    setError("");
    setBusy(false);
  }

  useEffect(() => {
    function onVisibility() { if (document.hidden) reset(); }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", reset);
    return () => {
      inflight.current?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", reset);
    };
  }, []);

  useEffect(() => {
    if (deadline === null) return;
    const timer = window.setTimeout(() => {
      if (flow.stage === "backup") setFlow({ stage: "enrolled" });
      else {
        reset();
        setError("This verification expired. Start again.");
      }
    }, Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [deadline, flow.stage]);

  async function post<T>(
    step: Step, path: string, body: unknown,
    success: (data: T) => void,
  ) {
    if (inflight.current || document.hidden) return;
    const current = new AbortController();
    inflight.current = current;
    setBusy(true);
    setError("");
    try {
      const data = await request<T>(apiBase, prefix + path, {
        body, method: "POST", sessionRef, tenant, signal: current.signal,
      });
      if (!current.signal.aborted && !document.hidden) success(data);
    } catch (err) {
      if (!current.signal.aborted) setError(failure(err, step));
    } finally {
      if (inflight.current === current) {
        inflight.current = null;
        setBusy(false);
      }
    }
  }

  function start(purpose: Purpose) {
    returnPurpose.current = purpose;
    void post<Challenge>("start", "/challenges", { purpose: purpose === "recover" ? "reverify" : purpose }, (challenge) => {
      if (!challenge.challenge_id || !(Date.parse(challenge.expires_at) > Date.now())) {
        setError("A valid verification challenge was not received.");
        return;
      }
      setFlow({ stage: "identity", purpose, challenge });
    });
  }

  function startReplacement() {
    if (flow.stage !== "recovery-setup" || flow.until <= Date.now()) return;
    const { challenge, until: proofExpiry } = flow;
    // Never repeat this request after success: the key is returned once.
    void post<Proof & { expires_at: string }>("recovery", "/replacement-setup",
      { challenge_id: challenge.challenge_id }, (setup) => {
        const until = Math.min(proofExpiry, Date.parse(setup.expires_at));
        if (!(until > Date.now()) || typeof setup.setup_key !== "string" || !/^[A-Z2-7]{32}$/.test(setup.setup_key)
          || setup.algorithm !== "SHA1" || setup.period !== "30" || setup.digits !== "6") {
          reset();
          setError("No valid replacement setup was returned. Start again.");
          return;
        }
        setFlow({ stage: "authenticator", challenge, until, setupKey: setup.setup_key, replacement: true });
      });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = new FormData(form).get("code");
    form.reset();
    const isBackup = flow.stage === "recovery-code";
    if (typeof code !== "string" || (isBackup
      ? code.length !== 39 || !/^[0-9A-Fa-f]{4}(?:-[0-9A-Fa-f]{4}){7}$/.test(code)
      : !/^[0-9]{6}$/.test(code))) {
      setError(isBackup ? "Enter one unused backup code, including the hyphens." : "Enter a six-digit code.");
      return;
    }
    if (deadline === null || deadline <= Date.now()) {
      reset();
      setError("This verification expired. Start again.");
      return;
    }
    if (flow.stage === "identity") {
      const { challenge, purpose } = flow;
      void post<Proof>("identity", "/identity", { challenge_id: challenge.challenge_id, code }, (proof) => {
        const until = Math.min(Date.parse(challenge.expires_at), Date.parse(proof.verified_until));
        if (!(until > Date.now())) {
          reset();
          setError("Verification expired. Start again.");
        } else if (purpose === "recover") {
          setFlow({ stage: "recovery-code", challenge, until });
        } else if (purpose === "reverify") {
          setFlow({ stage: "verified", until });
        } else if (typeof proof.setup_key === "string" && /^[A-Z2-7]{32}$/.test(proof.setup_key)
          && proof.algorithm === "SHA1" && proof.period === "30" && proof.digits === "6") {
          setFlow({ stage: "authenticator", challenge, until, setupKey: proof.setup_key });
        } else {
          reset();
          setError("No compatible setup key was returned. Start again.");
        }
      });
    } else if (flow.stage === "recovery-code") {
      const { challenge, until } = flow;
      void post<{ status: string }>("recovery", "/recover-proof",
        { challenge_id: challenge.challenge_id, code }, (result) => {
          if (result.status === "replacement_authorized") setFlow({ stage: "recovery-setup", challenge, until });
          else { reset(); setError("Recovery authorization could not be confirmed."); }
        });
    } else if (flow.stage === "authenticator") {
      if (flow.replacement) {
        void post<{ status: string; sign_in_required?: boolean }>("replacement", "/replacement-confirm",
          { challenge_id: flow.challenge.challenge_id, code }, (result) => {
            if (result.status === "replaced" && result.sign_in_required === true) {
              reset();
              onRecovered(sessionRef);
            } else { reset(); setError("Replacement could not be confirmed. Check your session."); }
          });
        return;
      }
      void post<{ status: string; backup_codes?: unknown }>("authenticator", "/confirm",
        { challenge_id: flow.challenge.challenge_id, code },
        (result) => {
          if (result.status === "enrolled") {
            const codes = result.backup_codes;
            const until = Math.min(deadline, Date.now() + 90_000);
            if (until > Date.now() && Array.isArray(codes) && codes.length === 8 &&
              codes.every((code): code is string => typeof code === "string" && code.length === 39 && /^[0-9A-F]{4}(?:-[0-9A-F]{4}){7}$/.test(code)) &&
              new Set(codes).size === codes.length) {
              setFlow({ stage: "backup", codes, until });
            } else {
              setFlow({ stage: "enrolled" });
            }
          } else {
            reset();
            setError("Enrollment could not be confirmed.");
          }
        });
    }
  }

  return <div ref={scope}>
    {flow.stage === "idle" && <div>
      <p>Use only a disposable owner account. No real verification code is sent.</p>
      <div className="sq-actions">
        <button type="button" className="sq-primary" disabled={busy} data-mfa-start="enroll" onClick={() => start("enroll")}>Start authenticator setup</button>
        <button type="button" className="sq-outline" disabled={busy} data-mfa-start="reverify" onClick={() => start("reverify")}>Verify identity again</button>
        <button type="button" className="sq-outline" disabled={busy} data-mfa-start="recover" onClick={() => start("recover")}>Recover test authenticator</button>
      </div>
    </div>}
    {flow.stage === "recovery-setup" && <div className="sq-actions">
      <button type="button" className="sq-primary" disabled={busy} ref={focusTarget} onClick={startReplacement}>Show replacement setup key</button>
      <button type="button" className="sq-outline" onClick={reset}>Close private setup</button>
    </div>}
    {(flow.stage === "identity" || flow.stage === "authenticator" || flow.stage === "recovery-code") && <>
      {flow.stage === "identity" && <p>Enter the synthetic identity code configured for this test server.</p>}
      {flow.stage === "authenticator" && <>
        <p>In an authenticator app, add a time-based account with this setup key. Keep it private. It will disappear when you close this panel or leave this tab.</p>
        {flow.replacement && <p>Confirming the new authenticator invalidates old backup codes and signs this test account out on all devices.</p>}
        {flow.setupKey && <div className="sq-panel" role="group" aria-label="One-time setup key">
          <p><code>{flow.setupKey}</code></p>
          <button type="button" className="sq-outline" onClick={() => setFlow({ ...flow, setupKey: "" })}>Hide setup key</button>
        </div>}
      </>}
      <form key={flow.stage} className="sq-form" onSubmit={submit} autoComplete="off">
        <label>{flow.stage === "identity" ? "Synthetic identity code" : flow.stage === "recovery-code" ? "Unused backup code" : flow.replacement ? "New authenticator code" : "Authenticator code"}
          <input ref={focusTarget} name="code" type="password" inputMode={flow.stage === "recovery-code" ? "text" : "numeric"}
            pattern={flow.stage === "recovery-code" ? undefined : "[0-9]{6}"} maxLength={flow.stage === "recovery-code" ? 39 : 6}
            autoComplete="off" spellCheck={false} required/>
        </label>
        <div className="sq-actions">
          <button type="submit" className="sq-primary" disabled={busy}>{flow.stage === "identity" ? "Confirm identity" : flow.stage === "recovery-code" ? "Verify backup code" : flow.replacement ? "Confirm replacement and sign out" : "Confirm authenticator"}</button>
          <button type="button" className="sq-outline" onClick={reset}>Close private setup</button>
        </div>
      </form>
    </>}
    {(flow.stage === "enrolled" || flow.stage === "backup") && <p role="status">Authenticator enrolled for this test account. Login rules are unchanged.</p>}
    {flow.stage === "backup" && <div className="sq-panel" role="group" aria-label="One-time test backup codes">
      <p>These codes are shown once for this disposable account. They are only for this test recovery flow, not for production sign-in or account recovery.</p>
      <ul>{flow.codes.map(code => <li key={code}><code style={{ overflowWrap: "anywhere" }}>{code}</code></li>)}</ul>
      <button type="button" className="sq-outline" ref={focusTarget} onClick={() => setFlow({ stage: "enrolled" })}>Hide backup codes</button>
    </div>}
    {flow.stage === "verified" && <p role="status">Identity verified for this business and session. No authenticator setup or permission change was made.</p>}
    {(flow.stage === "enrolled" || flow.stage === "verified") && <button type="button" className="sq-outline" ref={focusTarget} onClick={reset}>Done</button>}
    {error && <p className="sq-error" role="alert">{error}</p>}
  </div>;
}
