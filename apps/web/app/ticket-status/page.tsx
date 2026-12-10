import type { Metadata } from "next";
import { TicketStatusScreen } from "./screen";
import "./ticket-status.css";

import "../public-queue-editorial.css";

export const metadata: Metadata = {
  title: "WINTERFELL | Walk-in ticket status",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function TicketStatusPage() {
  return <TicketStatusScreen />;
}
