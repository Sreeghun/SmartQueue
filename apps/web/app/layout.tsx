import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { BrandIntro } from "./brand-intro";

export const metadata: Metadata = {
  title: "WINTERFELL | Intelligent Booking",
  description: "Discover services and reserve your time.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <html lang="en"><body>{children}<BrandIntro/></body></html>;
}
