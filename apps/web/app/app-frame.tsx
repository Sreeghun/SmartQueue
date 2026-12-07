"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { BrandIntro } from "./brand-intro";
import { SessionProvider } from "./session-provider";

export function AppFrame({children}:{children:ReactNode}){
  // An unattended waiting-room screen never restores a staff session.
  if(usePathname()==="/waiting-room")return children;
  return <><SessionProvider>{children}</SessionProvider><BrandIntro/></>;
}
