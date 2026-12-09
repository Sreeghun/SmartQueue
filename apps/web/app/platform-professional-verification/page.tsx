import {notFound} from "next/navigation";
import {ProfessionalReviewerWorkspace} from "./workspace";

export const metadata={title:"Test professional request queue | WINTERFELL",robots:{index:false,follow:false}};

export default function Page(){
  if(process.env.NODE_ENV!=="development"||
    process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION!=="true")notFound();
  return <ProfessionalReviewerWorkspace/>;
}
