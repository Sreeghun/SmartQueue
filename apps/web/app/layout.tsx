import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { AppFrame } from "./app-frame";

export const metadata: Metadata = {
  title: "WINTERFELL | Intelligent Booking",
  description: "Discover services and reserve your time.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <html lang="en"><body><a className="wf-global-skip" href="#wf-main">Skip to main content</a><AppFrame>{children}</AppFrame></body></html>;
}
