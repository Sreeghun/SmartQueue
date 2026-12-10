import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarDays, ClipboardList, Store } from "lucide-react";
import { BusinessOnboardingChecklist } from "./onboarding-checklist";
import styles from "./business-landing.module.css";

export const metadata: Metadata = {
  title: "WINTERFELL | For Businesses",
  description: "Explore the WINTERFELL business subscription and preview the setup checklist.",
};

export default function BusinessLanding() {
  return <div className={`sq-shell ${styles.shell}`} data-theme="dark">
    <header className={styles.header}>
      <Link href="/business" className={styles.brand} aria-label="WINTERFELL for businesses">WINTERFELL <span>FOR BUSINESSES</span></Link>
      <nav aria-label="Business pages">
        <Link href="/book">Customer booking <ArrowRight size={17} aria-hidden="true"/></Link>
      </nav>
    </header>
    <main id="wf-main" className={styles.main} tabIndex={-1}>
      <section className={styles.hero} aria-labelledby="business-title">
        <div className={styles.intro}>
          <p className={styles.kicker}><Store size={18} aria-hidden="true"/> For business owners</p>
          <h1 id="business-title">A calmer way to run your appointments.</h1>
          <p>Bring appointments, walk-ins and reception into one workspace. This page is for setting up a business, not booking a visit.</p>
          <a className={styles.primary} href="#setup-checklist">Review setup checklist <ArrowRight size={17} aria-hidden="true"/></a>
        </div>
        <section className={styles.plan} aria-labelledby="business-plan">
          <p className={styles.kicker}>Plan preview</p>
          <h2 id="business-plan">Business subscription</h2>
          <p className={styles.price}>₹999 <span>per month</span></p>
          <p className={styles.grace}><CalendarDays size={20} aria-hidden="true"/> Three-day grace period after a missed renewal.</p>
          <p className={styles.planNote}>This is the fee paid by the business. How customers pay your business is separate and isn’t live in this preview.</p>
          <div className={styles.checkout}>
            <button className={styles.disabled} type="button" disabled aria-describedby="checkout-preview">Checkout unavailable</button>
            <p id="checkout-preview">Payments aren’t live. Nothing here charges you, starts a subscription, or grants business access.</p>
          </div>
        </section>
      </section>
      <section id="setup-checklist" className={styles.setup} aria-labelledby="setup-heading" tabIndex={-1}>
        <p className={styles.kicker}><ClipboardList size={18} aria-hidden="true"/> Business setup</p>
        <h2 id="setup-heading">Prepare for registration</h2>
        <BusinessOnboardingChecklist/>
      </section>
    </main>
    <footer className={styles.footer}>
      <span>WINTERFELL</span>
      <Link href="/book">Looking for an appointment? Browse customer booking.</Link>
    </footer>
  </div>;
}
