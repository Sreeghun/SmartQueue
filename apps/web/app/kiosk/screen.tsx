"use client";

import { useEffect, useRef, useState } from "react";
import { apiBase, tokenLabel } from "../../lib/schedule-api";
import "./kiosk.css";
import { TicketQr } from "../queue/ticket-qr";

type Ticket = { token_number: number; business_date: string; reference?: string };
type State = { phase: "loading" | "ready" | "paused" | "closed" | "sending" | "retry" | "done" | "offline"; ticket?: Ticket };
const base = apiBase.replace(/\/$/, "") + "/api/v1/kiosk";

export function KioskScreen() {
  const [state, setState] = useState<State>({ phase: "loading" });
  const key = useRef("");
  const attempt = useRef("");
  const generation = useRef(0);
  const active = useRef<AbortController | null>(null);
  const clearTicket = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function startRequest() {
    const controller = new AbortController();
    active.current = controller;
    return { controller, timeout: setTimeout(() => controller.abort(), 8000) };
  }
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    const advance = () => ++generation.current;
    const load = () => {
      const version = advance();
      active.current?.abort();
      clearTimeout(clearTicket.current);
      attempt.current = "";
      key.current = window.location.hash.slice(1);
      if (!/^[A-Za-z0-9_-]{43}$/.test(key.current)) {
        setState({ phase: "closed" });
        return;
      }
      setState({ phase: "loading" });
      const { controller, timeout } = startRequest();
      void (async () => {
        try {
          const response = await fetch(base, {
            headers: { Authorization: "Kiosk " + key.current }, signal: controller.signal,
            credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
          });
          if (version !== generation.current) return;
          if ([401, 403, 404, 410].includes(response.status)) {
            setState({ phase: "closed" });
            return;
          }
          if (!response.ok) throw new Error("Unavailable");
          const ready = await response.json() as { accepting_walk_ins?: boolean };
          if (version === generation.current) setState({ phase: ready.accepting_walk_ins === true ? "ready" : "paused" });
        } catch {
          if (version === generation.current) setState({ phase: "offline" });
        } finally {
          clearTimeout(timeout);
          if (active.current === controller) active.current = null;
        }
      })();
    };
    refresh.current = load;
    const initial = setTimeout(load, 0);
    window.addEventListener("hashchange", load);
    return () => {
      advance();
      clearTimeout(initial);
      clearTimeout(clearTicket.current);
      active.current?.abort();
      window.removeEventListener("hashchange", load);
    };
  }, []);

  async function checkIn() {
    if (active.current || !key.current || (state.phase !== "ready" && state.phase !== "retry")) return;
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
        setState({ phase: "closed" });
        return;
      }
      if (!response.ok) throw new Error("Unavailable");
      const ticket = await response.json() as Ticket;
      if (version !== generation.current) return;
      if (!Number.isSafeInteger(ticket.token_number) || ticket.token_number < 1 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(ticket.business_date) ||
        new Date(ticket.business_date).toString() === "Invalid Date") throw new Error("Invalid ticket");
      setState({ phase: "done", ticket });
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

  return <main id="wf-main" tabIndex={-1} className="wf-kiosk">
    <p className="sq-kicker">WINTERFELL / SERVICE FLOOR</p>
    <h1>Walk-in check-in</h1>
    <div className="wf-kiosk-card">
      <div aria-live="polite" aria-atomic="true">
        {state.phase === "done" && state.ticket ? <>
          <p>Checked in. Your ticket is</p>
          <strong className="wf-kiosk-number">{tokenLabel(state.ticket.token_number)}</strong>
          <p>Wait for your ticket to be called. This is not an appointment.</p>
          {state.ticket.reference&&<TicketQr reference={state.ticket.reference}/>}
        </> : <p>{{
          loading: "Connecting to reception…", ready: "Tap once to get a walk-in ticket.",
          paused: "This queue is not accepting walk-ins right now. Ask reception for help.",
          closed: "This kiosk link is unavailable. Ask reception for a new link.",
          sending: "Checking you in…",
          retry: "We couldn’t confirm your ticket. Try again to recover the same check-in, or ask reception for help.",
          offline: "Connection interrupted. Check the connection or ask reception for help.",
          done: "",
        }[state.phase]}</p>}
      </div>
      {(state.phase === "ready" || state.phase === "sending" || state.phase === "retry") &&
        <button type="button" className="sq-primary" disabled={state.phase === "sending"} onClick={() => void checkIn()}>
          {state.phase === "retry" ? "Try again" : "Get a walk-in ticket"}
        </button>}
      {state.phase === "done" && <button type="button" className="sq-primary" onClick={() => refresh.current()}>Done · next visitor</button>}
      {(state.phase === "paused" || state.phase === "offline") && <button type="button" className="sq-outline"
        onClick={() => refresh.current()}>Check again</button>}
    </div>
  </main>;
}
