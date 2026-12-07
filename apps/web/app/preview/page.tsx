"use client";

import { dark, light, status } from "@smartqueue/design-tokens";
import { Clock3, Layers3, Moon, Search, Sun } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { filterTokens, formatEstimate, mockTokens } from "../../lib/mock-queue";
import type { MockState } from "../../lib/mock-queue";

const mockStates: Record<MockState, string> = {
  ready: "Ready",
  loading: "Loading",
  empty: "Empty",
  error: "Error",
  unauthorized: "Unauthorized",
};

const stateMessages = {
  loading: "Loading queue…",
  empty: "There are no tokens in this queue.",
  error: "The queue is unavailable.",
  unauthorized: "You don’t have access to this queue.",
};

export default function Dashboard() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [state, setState] = useState<MockState>("ready");
  const [query, setQuery] = useState("");
  const palette = theme === "dark" ? dark : light;
  const cssVariables = Object.fromEntries(Object.entries(palette).map(([key, value]) => [`--${key}`, value])) as CSSProperties;
  const visibleTokens = filterTokens(mockTokens, query);

  return (
    <div className="workspace" data-theme={theme} style={cssVariables}>
      <a className="skip-link" href="#main">Skip to main content</a>
      <header className="surface">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 max-w-6xl mx-auto">
          <div className="flex items-center gap-2 font-semibold"><Layers3 size={20} aria-hidden="true" /> SmartQueue AI</div>
          <button className="action" type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="max-w-6xl mx-auto px-5 py-7 space-y-6">
        <div>
          <div className="flex flex-wrap gap-3 mb-4"><Link className="action" href="/book">Customer booking</Link><Link className="action" href="/operations">Appointment operations</Link></div>
          <h1 className="text-3xl font-semibold">Staff workspace</h1>
          <p className="muted mt-1">Mock data from a synthetic queue</p>
        </div>
        <dl className="grid gap-3 sm:grid-cols-3">
          {(["waiting", "serving", "completed"] as const).map((item) => (
            <div key={item} className="surface rounded-xl p-4">
              <dt className="muted capitalize">{item}</dt>
              <dd className="text-2xl mt-1 tabular-nums">{state === "ready" ? mockTokens.filter((token) => token.status === item).length : "—"}</dd>
            </div>
          ))}
        </dl>
        <section className="surface rounded-xl" aria-labelledby="queue-heading">
          <div className="flex flex-wrap items-end justify-between gap-4 p-5">
            <h2 id="queue-heading" className="text-xl font-semibold">Live queue</h2>
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-sm">
                Mock state
                <select className="action" value={state} onChange={(event) => setState(event.target.value as MockState)}>
                  {Object.entries(mockStates).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              {state === "ready" && (
                <label className="grid gap-1 text-sm">
                  Find token
                  <span className="action">
                    <Search size={16} aria-hidden="true" />
                    <input className="w-28" type="search" placeholder="e.g. A039" value={query} onChange={(event) => setQuery(event.target.value)} />
                  </span>
                </label>
              )}
            </div>
          </div>
          {state !== "ready" ? <p role="status" className="muted px-5 pb-5">{stateMessages[state]}</p> : (
            visibleTokens.length === 0 ? <p role="status" className="muted px-5 pb-5">No matching token.</p> : (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Queue table">
                <table>
                  <caption className="sr-only">Synthetic queue tokens</caption>
                  <thead><tr><th scope="col">Token</th><th scope="col">Status</th><th scope="col">Position</th><th scope="col">Estimated wait</th></tr></thead>
                  <tbody>
                    {visibleTokens.map((token) => (
                      <tr key={token.id}>
                        <th scope="row">{token.display_number}</th>
                        <td><span className="inline-block rounded-full w-2 h-2 mr-2" style={{ backgroundColor: status[token.status] }} aria-hidden="true" /><span className="capitalize">{token.status}</span></td>
                        <td>{token.position ?? "—"}</td>
                        <td><span className="inline-flex items-center gap-2"><Clock3 size={15} aria-hidden="true" />{formatEstimate(token)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </section>
      </main>
    </div>
  );
}
