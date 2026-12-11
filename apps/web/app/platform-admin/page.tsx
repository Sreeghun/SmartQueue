import type { Metadata } from "next";
import { PlatformAdminWorkspace } from "./workspace";

export const metadata: Metadata = {
  title: "Platform administration | WINTERFELL",
  robots: { index: false, follow: false },
};

export default function PlatformAdminPage() {
  return <PlatformAdminWorkspace/>;
}
