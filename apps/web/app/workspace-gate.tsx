"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { useSession } from "./session-provider";
import { SignIn } from "./book/auth";

export function WorkspaceGate({ kind, children, signedOutNotice }: { kind: "operations" | "queue"; children: ReactNode; signedOutNotice?: string }) {
  const { session, checking, unavailable, logoutPending, setSession, signOut } = useSession();
  if (session && !checking && !unavailable && !logoutPending && (kind === "operations" ? session.can_use_operations : session.can_use_queue)) return children;
  return <div className="sq-shell" data-theme="dark"><main id="wf-main" className="sq-main wf-workspace-gate" tabIndex={-1}>
    <div className="sq-panel wf-auth-gate-card"><p className="sq-kicker"><ShieldCheck size={18} aria-hidden="true"/> WINTERFELL · STAFF ACCESS</p>
      <h1>{checking ? "Checking your session" : unavailable ? "Secure session unavailable" : logoutPending ? "Completing sign out" : session ? "Business access required" : "Enter your workspace"}</h1>
      {session && !checking && !unavailable && !logoutPending && <p role="alert">Your account has no active membership for this workspace. Contact an authorised business owner for access.</p>}
      {!checking && !unavailable && !logoutPending && !session && <>{signedOutNotice && <p role="status">{signedOutNotice}</p>}<SignIn onSession={setSession}/></>}
      {checking && <p role="status">Verifying your account securely…</p>}
      <div className="sq-actions"><Link href="/book" className="sq-outline">Customer view</Link>{session && <button className="sq-outline" onClick={() => signOut(session.session_id)}>Sign out</button>}</div>
    </div>
  </main></div>;
}
