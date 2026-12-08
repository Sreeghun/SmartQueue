import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BusinessProfile } from "./public-profile";
import { isBusinessId } from "./profile-data";

export const metadata: Metadata = {title:"Business profile | WINTERFELL"};

export default async function BusinessProfilePage({params}:{params:Promise<{businessId:string}>}){
  const {businessId}=await params;
  if(!isBusinessId(businessId))notFound();
  const id=businessId.toLowerCase();
  return <BusinessProfile key={id} businessId={id}/>;
}
