import { notFound } from "next/navigation";
import { VerificationReviewWorkspace } from "./workspace";

export const metadata = {
  title: "Test verification review | WINTERFELL",
  robots: { index: false, follow: false },
};

export default function Page() {
  if (process.env.NODE_ENV !== "development"
      || process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST !== "true") notFound();
  return <VerificationReviewWorkspace/>;
}
