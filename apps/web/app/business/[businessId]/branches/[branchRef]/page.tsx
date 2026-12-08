import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BranchProfile } from "../../public-profile";
import { branchNameForRef, isBusinessId } from "../../profile-data";

export const metadata: Metadata = {title:"Branch profile | WINTERFELL"};

export default async function BranchProfilePage({params}:{
  params:Promise<{businessId:string;branchRef:string}>;
}){
  const {businessId,branchRef}=await params;
  const name=branchNameForRef(branchRef);
  if(!isBusinessId(businessId)||!name)notFound();
  const business=businessId.toLowerCase();
  return <BranchProfile key={business+":"+branchRef} businessId={business} branchName={name}/>;
}
