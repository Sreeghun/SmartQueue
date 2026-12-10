import Link from "next/link";
import "./public-queue-editorial.css";

export default function NotFound() {
  return <div className="sq-shell wf-missing-page wf-public-queue" data-theme="dark"><main id="wf-main" tabIndex={-1} className="sq-main wf-workspace-gate"><section className="sq-panel wf-auth-gate-card"><p className="sq-kicker wf-floor-brand">WINTERFELL · 404</p><h1>Page not found</h1><p>This page may have moved or is no longer available.</p><Link href="/book" className="sq-primary">Return to customer view</Link></section></main></div>;
}
