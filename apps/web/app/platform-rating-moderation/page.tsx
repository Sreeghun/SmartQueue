import {notFound} from "next/navigation";
import {RatingModerationWorkspace} from "./workspace";

export const metadata={title:"Test rating moderation | WINTERFELL",robots:{index:false,follow:false}};

export default function Page(){
  if(process.env.NODE_ENV!=="development" ||
    process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_RATING_MODERATION_TEST!=="true")notFound();
  return <RatingModerationWorkspace/>;
}
