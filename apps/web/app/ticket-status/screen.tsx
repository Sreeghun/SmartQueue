"use client";

import { useEffect, useState } from "react";
import { apiBase, tokenLabel } from "../../lib/schedule-api";

const statusText = {
  waiting: ["Waiting", "Keep your ticket. Watch for your number to be called."],
  called: ["Called", "Follow the waiting-room display or reception’s directions."],
  serving: ["In service", "Your ticket is being served."],
  completed: ["Completed", "Your visit has been marked complete."],
  skipped: ["Missed call", "Ask reception if you can rejoin the queue."],
  cancelled: ["Cancelled", "This ticket is no longer in the queue."],
} as const;

type TicketStatus = keyof typeof statusText;
type Ticket = { token_number: number; business_date: string; status: TicketStatus };
type View = { phase: "loading" | "closed" | "offline" } | { phase: "ticket"; ticket: Ticket };
const api = apiBase.replace(/\/$/, "") + "/api/v1/ticket-status";

function readTicket(value: unknown): Ticket | null {
  if (!value || typeof value !== "object") return null;
  const fields = value as Partial<Ticket>;
  if (typeof fields.token_number !== "number" || !Number.isSafeInteger(fields.token_number) || fields.token_number < 1 ||
    typeof fields.business_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fields.business_date) ||
    typeof fields.status !== "string" || !Object.hasOwn(statusText, fields.status)) return null;
  return { token_number: fields.token_number, business_date: fields.business_date, status: fields.status };
}

export function TicketStatusScreen() {
  const [view, setView] = useState<View>({ phase: "loading" });
  useEffect(() => {
    let epoch = 0;
    let repeat: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | undefined;
    const start = () => {
      const version = ++epoch;
      clearTimeout(repeat);
      active?.abort();
      // A fragment never travels in the page request; send the reference only
      // in this first-party API header, never with the staff session.
      const reference = window.location.hash.slice(1);
      if (!/^[A-Za-z0-9_-]{43}$/.test(reference)) {
        setView({ phase: "closed" });
        return;
      }
      setView({ phase: "loading" });
      if (document.hidden) return;
      const poll = async () => {
        const controller = new AbortController();
        active = controller;
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
          const response = await fetch(api, {
            headers: { Authorization: "Ticket " + reference },
            signal: controller.signal, credentials: "omit", cache: "no-store",
            redirect: "error", referrerPolicy: "no-referrer",
          });
          if (version !== epoch) return;
          if ([401, 403, 404, 410].includes(response.status)) {
            setView({ phase: "closed" });
            return;
          }
          if (!response.ok) throw new Error("Unavailable");
          const ticket = readTicket(await response.json());
          if (!ticket) throw new Error("Invalid response");
          if (version === epoch) setView({ phase: "ticket", ticket });
        } catch {
          if (version === epoch) setView({ phase: "offline" });
        } finally {
          clearTimeout(timeout);
        }
        if (version === epoch) repeat = setTimeout(() => void poll(), 5000);
      };
      void poll();
    };
    const initial = setTimeout(start, 0);
    window.addEventListener("hashchange", start);
    document.addEventListener("visibilitychange", start);
    return () => {
      epoch++;
      clearTimeout(initial); clearTimeout(repeat);
      active?.abort();
      window.removeEventListener("hashchange", start);
      document.removeEventListener("visibilitychange", start);
    };
  }, []);

  return <main className="wf-ticket-status" id="wf-main" tabIndex={-1}>
    <header>
      <p className="sq-kicker">WINTERFELL / WALK-IN</p>
      <h1>Ticket status</h1>
    </header>
    <section aria-label="Your walk-in ticket" aria-live="polite" aria-atomic="true" className="wf-ticket-status-card">
      {view.phase === "ticket" ? <>
        <p>Walk-in ticket</p>
        <strong className="wf-ticket-status-number">{tokenLabel(view.ticket.token_number)}</strong>
        <p className="wf-ticket-status-state">{statusText[view.ticket.status][0]}</p>
        <p>{statusText[view.ticket.status][1]}</p>
        <p className="wf-ticket-status-date">Business date <time dateTime={view.ticket.business_date}>{view.ticket.business_date}</time></p>
      </> : <p>{{
        loading: "Checking your ticket.",
        closed: "This ticket link is unavailable. Ask reception for help.",
        offline: "Connection interrupted. Checking again shortly.",
      }[view.phase]}</p>}
    </section>
  </main>;
}
