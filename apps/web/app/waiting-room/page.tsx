import type { Metadata } from "next";
import { WaitingRoom } from "./screen";
import "./display.css";

import "../public-queue-editorial.css";

export const metadata: Metadata = {
  title:"WINTERFELL | Waiting room",
  robots:{index:false,follow:false},
  referrer:"no-referrer",
};

export default function WaitingRoomPage(){
  return <WaitingRoom/>;
}
