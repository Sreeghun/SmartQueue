"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { apiBase, tokenLabel } from "../../lib/schedule-api";
import "./kiosk.css";
import { kioskCopy, kioskLanguages } from "./copy";
import { TicketQr } from "../queue/ticket-qr";

type Ticket = { token_number: number; business_date: string; reference: string };
type State = { phase: "loading" | "refreshing" | "ready" | "paused" | "closed" | "sending" | "cooldown" | "retryReady" | "retry" | "done" | "offline" | "unverified"; ticket?: Ticket };
const base = apiBase.replace(/\/$/, "") + "/api/v1/kiosk";

export function KioskScreen() {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [language, setLanguage] = useState<keyof typeof kioskLanguages>("en");
  const copy = kioskCopy[language];
  const key = useRef("");
  const attempt = useRef("");
  const generation = useRef(0);
  const active = useRef<AbortController | null>(null);
  const cooldown = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearTicket = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const issue = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const recheck = useRef<HTMLButtonElement>(null);
  const focusAfterRecheck = useRef(false);
  const focusAfterIssue = useRef(false);

  useLayoutEffect(() => {
    if (focusAfterRecheck.current) {
      focusAfterRecheck.current = false;
      if (document.activeElement === document.body) {
        (state.phase === "ready" ? issue.current : heading.current)?.focus();
      }
    }
    if (!focusAfterIssue.current) return;
    focusAfterIssue.current = false;
    if (document.activeElement !== document.body && document.activeElement !== issue.current) return;
    (state.phase === "done" ? next.current : heading.current)?.focus();
  }, [state.phase]);


  function startRequest() {
    const controller = new AbortController();
    active.current = controller;
    return { controller, timeout: setTimeout(() => controller.abort(), 8000) };
  }
  const refresh = useRef<(rechecking?: boolean) => void>(() => {});

  useEffect(() => {
    const advance = () => ++generation.current;
    const load = (rechecking = false) => {
      if (rechecking && active.current) return;
      if (!rechecking && card.current?.contains(document.activeElement)) {
        heading.current?.focus();
      }
      const version = advance();
      active.current?.abort();
      clearTimeout(clearTicket.current);
      clearTimeout(cooldown.current);
      attempt.current = "";
      key.current = window.location.hash.slice(1);
      if (!/^[A-Za-z0-9_-]{43}$/.test(key.current)) {
        setState({ phase: "closed" });
        return;
      }
      setState({ phase: rechecking ? "refreshing" : "loading" });
      const transferRecheckFocus = () => {
        focusAfterRecheck.current = rechecking && recheck.current === document.activeElement;
      };
      const { controller, timeout } = startRequest();
      void (async () => {
        try {
          const response = await fetch(base, {
            headers: { Authorization: "Kiosk " + key.current }, signal: controller.signal,
            credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
          });
          if (version !== generation.current) return;
          if ([401, 403, 404, 410].includes(response.status)) {
            transferRecheckFocus();
            setState({ phase: "closed" });
            return;
          }
          if (!response.ok) throw new Error("Unavailable");
          const ready: unknown = await response.json().catch(() => null);
          if (version !== generation.current) return;
          if (!ready || typeof ready !== "object" || !("accepting_walk_ins" in ready) ||
              typeof ready.accepting_walk_ins !== "boolean") {
            setState({ phase: "unverified" });
            return;
          }
          if (ready.accepting_walk_ins) transferRecheckFocus();
          setState({ phase: ready.accepting_walk_ins ? "ready" : "paused" });
        } catch {
          if (version === generation.current) setState({ phase: "offline" });
        } finally {
          clearTimeout(timeout);
          if (active.current === controller) active.current = null;
        }
      })();
    };
    refresh.current = load;
    const reload = () => load();
    const initial = setTimeout(reload, 0);
    window.addEventListener("hashchange", reload);
    return () => {
      advance();
      clearTimeout(initial);
      clearTimeout(clearTicket.current);
      clearTimeout(cooldown.current);
      active.current?.abort();
      window.removeEventListener("hashchange", reload);
    };
  }, []);

  async function checkIn() {
    if (active.current || !key.current || !["ready", "retry", "retryReady"].includes(state.phase)) return;
    if (!attempt.current) attempt.current = crypto.randomUUID();
    const version = generation.current;
    const { controller, timeout } = startRequest();
    setState({ phase: "sending" });
    try {
      const response = await fetch(base + "/check-in", {
        method: "POST", body: "{}", credentials: "omit", cache: "no-store", redirect: "error",
        referrerPolicy: "no-referrer", signal: controller.signal,
        headers: { Authorization: "Kiosk " + key.current, "Idempotency-Key": attempt.current, "Content-Type": "application/json" },
      });
      if (version !== generation.current) return;
      if ([401, 403, 404, 410].includes(response.status)) {
        focusAfterIssue.current = document.activeElement === issue.current;
        setState({ phase: "closed" });
        return;
      }
      if (response.status === 429) {
        const reason = await response.json() as { code?: string };
        if (version !== generation.current) return;
        const wait = response.headers.get("Retry-After");
        if (reason.code === "KIOSK_COOLDOWN" && wait && /^[1-9]\d?$/.test(wait)) {
          setState({ phase: "cooldown" });
          cooldown.current = setTimeout(() => {
            if (version === generation.current) setState({ phase: "retryReady" });
          }, Number(wait) * 1000);
          return;
        }
      }
      if (response.status !== 201) throw new Error("Unavailable");
      const ticket = await response.json() as Partial<Ticket> | null;
      if (version !== generation.current) return;
      if (!ticket || typeof ticket !== "object" ||
        typeof ticket.token_number !== "number" || !Number.isSafeInteger(ticket.token_number) || ticket.token_number < 1 ||
        typeof ticket.business_date !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(ticket.business_date) ||
        typeof ticket.reference !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ticket.reference)) throw new Error("Invalid ticket");
      const date = new Date(ticket.business_date + "T00:00:00Z");
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== ticket.business_date ||
        ticket.business_date.startsWith("0000-")) throw new Error("Invalid ticket");
      focusAfterIssue.current = document.activeElement === issue.current;
      setState({ phase: "done", ticket: { token_number: ticket.token_number, business_date: ticket.business_date, reference: ticket.reference } });
      clearTicket.current = setTimeout(() => {
        if (version === generation.current) refresh.current();
      }, 30000);
    } catch {
      // Delivery may have succeeded. Retrying uses the same key.
      if (version === generation.current) setState({ phase: "retry" });
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) active.current = null;
    }
  }

  return <main id="wf-main" tabIndex={-1} className="wf-kiosk wf-public-queue" lang={language}>
    <p className="sq-kicker wf-floor-brand" lang="en">WINTERFELL / SERVICE FLOOR</p>
    <div className="wf-kiosk-languages" role="group" aria-label="Language" lang="en">
      {(Object.keys(kioskLanguages) as Array<keyof typeof kioskLanguages>).map(option=>
        <button key={option} type="button" className="sq-outline" lang={option}
          aria-pressed={language===option} onClick={()=>setLanguage(option)}>{kioskLanguages[option]}</button>)}
    </div>
    <h1 ref={heading} tabIndex={-1}>{copy.heading}</h1>
    <div ref={card} className="wf-kiosk-card">
      <div aria-live="polite" aria-atomic="true">
        {state.phase === "done" && state.ticket ? <>
          <p>{copy.issued}</p>
          <strong className="wf-kiosk-number">{tokenLabel(state.ticket.token_number)}</strong>
          <p>{copy.wait}</p>
          <TicketQr reference={state.ticket.reference} language={language}
            labels={{qr:copy.qr, scan:copy.scan, link:copy.statusLink}}/>
        </> : <p>{state.phase === "done" ? "" : copy[state.phase === "refreshing" ? "loading" : state.phase]}</p>}
      </div>
      {["ready", "sending", "cooldown", "retryReady", "retry"].includes(state.phase) &&
        <button ref={issue} type="button" className="sq-primary" aria-disabled={state.phase === "sending" || state.phase === "cooldown"}
          onKeyDown={event=>{if(event.repeat&&(event.key==="Enter"||event.key===" "))event.preventDefault();}}
          onClick={() => void checkIn()}>
          {state.phase === "cooldown" || state.phase === "retryReady" || state.phase === "retry" ? copy.again : copy.get}
        </button>}
      {state.phase === "done" && <button ref={next} type="button" className="sq-primary"
        onKeyDown={event=>{if(event.repeat&&(event.key==="Enter"||event.key===" "))event.preventDefault();}}
        onClick={() => refresh.current()}>{copy.done}</button>}
      {(state.phase === "paused" || state.phase === "offline" || state.phase === "unverified" || state.phase === "refreshing") &&
        <button ref={recheck} type="button" className="sq-outline" aria-disabled={state.phase === "refreshing"}
          onClick={() => { if (state.phase !== "refreshing") refresh.current(true); }}>{copy.refresh}</button>}
    </div>
  </main>;
}
