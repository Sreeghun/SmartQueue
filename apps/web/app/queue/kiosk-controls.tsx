"use client";

import { useRef, useState } from "react";
import { apiBase, formatTime, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type KioskGrant = { enabled: boolean; expires_at: string | null; kiosk_key?: string };

export function KioskControls({ session, tenant, laneId, disabled }: {
  session: Session; tenant: Tenant; laneId: string; disabled: boolean;
}) {
  const [grant, setGrant] = useState<KioskGrant | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const acting = useRef(false);
  const path = "/queue/sessions/" + encodeURIComponent(laneId) + "/kiosk";

  async function update(method: "GET" | "POST" | "DELETE") {
    if (disabled || acting.current) return;
    if (method === "POST" && grant?.enabled &&
      !window.confirm("Replace the kiosk link? The current kiosk will stop accepting check-ins.")) return;
    acting.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await request<KioskGrant>(apiBase, path, {
        method, sessionRef: session.session_id, tenant: tenant.id,
      });
      setGrant({ enabled: result.enabled, expires_at: result.expires_at });
      if (method === "POST" && result.kiosk_key && /^[A-Za-z0-9_-]{43}$/.test(result.kiosk_key)) {
        setLink(window.location.origin + "/kiosk#" + result.kiosk_key);
        setMessage("The kiosk link is ready.");
      } else {
        // GET deliberately returns no key. Do not keep a potentially rotated link open.
        setLink("");
        if (method === "DELETE") setMessage("Kiosk check-in stopped.");
      }
    } catch (cause) {
      setLink("");
      setError(cause instanceof Error ? cause.message : "Unable to update the kiosk.");
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }

  return <details>
    <summary>Walk-in kiosk</summary>
    <div className="sq-form">
      <p>Allow one shared device to issue walk-in tickets for this queue. Anyone with this link can check in, so only open it on a supervised device.</p>
      {error && <p className="sq-error" role="alert">{error}</p>}
      {message && <p className="sq-positive" role="status">{message}</p>}
      {grant?.expires_at && <p>Link expires {formatTime(grant.expires_at, tenant.timezone)}</p>}
      <div className="sq-actions">
        <button type="button" className="sq-outline" onClick={() => void update("GET")} disabled={disabled || busy}>Check kiosk</button>
        <button type="button" className="sq-primary" onClick={() => void update("POST")} disabled={disabled || busy || !grant}>
          {grant?.enabled ? "Replace kiosk link" : "Enable kiosk"}
        </button>
        {grant?.enabled && <button type="button" className="sq-outline" onClick={() => void update("DELETE")}
          disabled={disabled || busy}>Stop kiosk</button>}
        {link && <a className="sq-outline" href={link} target="_blank" rel="noopener noreferrer">Open kiosk</a>}
      </div>
    </div>
  </details>;
}
