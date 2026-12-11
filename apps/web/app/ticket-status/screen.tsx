"use client";

import { useEffect, useRef, useState } from "react";
import { apiBase, tokenLabel } from "../../lib/schedule-api";

import { kioskLanguages, type KioskLanguage } from "../kiosk/copy";
import { ticketText, type TicketStatus } from "./copy";

type Ticket = { token_number: number; business_date: string; status: TicketStatus };
type View = { phase: "loading" | "closed" | "offline" | "unverified" } | { phase: "ticket"; ticket: Ticket };
const api = apiBase.replace(/\/$/, "") + "/api/v1/ticket-status";

function readTicket(value: unknown): Ticket | null {
  if (!value || typeof value !== "object") return null;
  const fields = value as Partial<Ticket>;
  if (typeof fields.token_number !== "number" || !Number.isSafeInteger(fields.token_number) || fields.token_number < 1 ||
    typeof fields.business_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fields.business_date) ||
    typeof fields.status !== "string" || !Object.hasOwn(ticketText.en.states, fields.status)) return null;
  const civilDate = Date.parse(fields.business_date + "T00:00:00Z");
  if (!Number.isFinite(civilDate) || new Date(civilDate).toISOString().slice(0, 10) !== fields.business_date) return null;
  return { token_number: fields.token_number, business_date: fields.business_date, status: fields.status };
}

export function TicketStatusScreen() {
  const [language, setLanguage] = useState<KioskLanguage>("en");
  const copy = ticketText[language];
  const [view, setView] = useState<View>({ phase: "loading" });
  const heading = useRef<HTMLHeadingElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const retry = useRef<(() => void) | null>(null);
  useEffect(() => {
    let epoch = 0;
    let repeat: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | undefined;
    let reference = "";
    let ticketIdentity: Pick<Ticket, "token_number" | "business_date"> | null = null;
    const closedReferences = new Set<string>();
    let phase: View["phase"] = "loading";

    function show(next: View) {
      if (next.phase !== "offline" && next.phase !== "unverified" && retryButton.current && document.activeElement === retryButton.current) {
        // The removed retry control may be well below the heading at large text sizes.
        const title = heading.current;
        if (title) {
          title.focus({ preventScroll: true });
          const { top, bottom } = title.getBoundingClientRect();
          if (top < 8 || bottom > window.innerHeight - 8) {
            title.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
          }
        }
      }
      phase = next.phase;
      setView(next);
    }
    async function poll() {
      if (active || document.hidden || phase === "closed") return;
      clearTimeout(repeat);
      const version = epoch;
      const controller = new AbortController();
      active = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        // Only transmit the fragment reference in this first-party API header.
        const response = await fetch(api, {
          headers: { Authorization: "Ticket " + reference },
          signal: controller.signal, credentials: "omit", cache: "no-store",
          redirect: "error", referrerPolicy: "no-referrer",
        });
        if (version !== epoch) return;
        if ([401, 403, 404, 410].includes(response.status)) {
          closedReferences.add(reference);
          show({ phase: "closed" });
          return;
        }
        if (!response.ok) throw new Error("Unavailable");
        const ticket = readTicket(await response.json().catch(() => null));
        if (version !== epoch) return;
        if (!ticket || (ticketIdentity && (ticketIdentity.token_number !== ticket.token_number ||
            ticketIdentity.business_date !== ticket.business_date))) {
          show({ phase: "unverified" });
        } else {
          ticketIdentity = { token_number: ticket.token_number, business_date: ticket.business_date };
          show({ phase: "ticket", ticket });
        }
      } catch {
        if (version === epoch) show({ phase: "offline" });
      } finally {
        clearTimeout(timeout);
        if (active === controller) active = undefined;
      }
      if (version === epoch) repeat = setTimeout(() => void poll(), 5000);
    }
    function start() {
      epoch++;
      clearTimeout(repeat);
      active?.abort();
      active = undefined;
      const nextReference = window.location.hash.slice(1);
      if (nextReference !== reference) ticketIdentity = null;
      reference = nextReference;
      if (!/^[A-Za-z0-9_-]{43}$/.test(reference) || closedReferences.has(reference)) {
        show({ phase: "closed" });
        return;
      }
      show({ phase: "loading" });
      void poll();
    }
    function recover() {
      if ((phase !== "offline" && phase !== "unverified") || active || document.hidden || window.location.hash.slice(1) !== reference) return;
      show({ phase: "loading" });
      void poll();
    }

    retry.current = recover;
    const initial = setTimeout(() => {
      const chosen = new URLSearchParams(window.location.search).get("lang");
      if (chosen === "te" || chosen === "hi") setLanguage(chosen);
      start();
    }, 0);
    window.addEventListener("hashchange", start);
    window.addEventListener("online", recover);
    document.addEventListener("visibilitychange", start);
    return () => {
      epoch++;
      retry.current = null;
      clearTimeout(initial);
      clearTimeout(repeat);
      active?.abort();
      window.removeEventListener("hashchange", start);
      window.removeEventListener("online", recover);
      document.removeEventListener("visibilitychange", start);
    };
  }, []);

  return <main className="wf-ticket-status wf-public-queue" id="wf-main" tabIndex={-1} lang={language}>
    <header>
      <p className="sq-kicker wf-floor-brand" lang="en">WINTERFELL / WALK-IN</p>
      <nav className="wf-ticket-languages" aria-label={copy.language}>
        {(Object.keys(kioskLanguages) as KioskLanguage[]).map(option=>
          <button type="button" className="sq-outline" key={option} lang={option}
            aria-pressed={language===option} onClick={()=>setLanguage(option)}>{kioskLanguages[option]}</button>)}
      </nav>
      <h1 ref={heading} tabIndex={-1}>{copy.heading}</h1>
    </header>
    <section aria-label={copy.yours} className="wf-ticket-status-card">
      {view.phase === "ticket" && <>
        <p>{copy.ticket}</p>
        <strong className="wf-ticket-status-number">{tokenLabel(view.ticket.token_number)}</strong>
      </>}
      <div role="status" aria-atomic="true">
        {view.phase === "ticket" ? <>
          <p className="wf-ticket-status-state">{copy.states[view.ticket.status][0]}</p>
          <p>{copy.states[view.ticket.status][1]}</p>
        </> : <p>{copy.messages[view.phase]}</p>}
      </div>
      {view.phase === "ticket" && <p className="wf-ticket-status-date">{copy.date} <time dateTime={view.ticket.business_date}>{view.ticket.business_date}</time></p>}
      {(view.phase === "offline" || view.phase === "unverified") && <button ref={retryButton} type="button" className="sq-outline wf-ticket-retry"
        onClick={() => retry.current?.()}>{copy.retry}</button>}
    </section>
  </main>;
}
