import type { Metadata } from "next";
import { KioskScreen } from "./screen";

import "../public-queue-editorial.css";

export const metadata: Metadata = {
  title: "WINTERFELL | Walk-in check-in",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function KioskPage() {
  return <KioskScreen />;
}
