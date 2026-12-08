import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProfessionalProfile } from "../../public-profile";
import { isBusinessId } from "../../profile-data";

export const metadata: Metadata = {title:"Professional profile | WINTERFELL"};

export default async function ProfessionalProfilePage({params}:{
  params:Promise<{businessId:string;professionalId:string}>;
}){
  const {businessId,professionalId}=await params;
  if(!isBusinessId(businessId)||!isBusinessId(professionalId))notFound();
  const business=businessId.toLowerCase();
  const professional=professionalId.toLowerCase();
  return <ProfessionalProfile key={business+":"+professional} businessId={business} professionalId={professional}/>;
}
