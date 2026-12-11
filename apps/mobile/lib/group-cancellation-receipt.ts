import type {groupCancellationInput} from "../../../packages/schedule-client/group-cancellation.ts";

type Intent=NonNullable<ReturnType<typeof groupCancellationInput>>;

export function matchesGroupCancellationReceipt(payload:unknown,groupId:string,intent:Intent):boolean{
  if(!payload||typeof payload!=="object"||Array.isArray(payload))return false;
  const {id,items}=payload as Record<string,unknown>;
  if(id!==groupId||!Array.isArray(items)||items.length!==intent.members.length)return false;
  const expected=new Map(intent.members.map(row=>[row.booking_id,row.expected_version+1]));
  if(expected.size!==items.length)return false;
  return items.every((item:unknown)=>{
    if(!item||typeof item!=="object"||Array.isArray(item))return false;
    const {id,version,status}=item as Record<string,unknown>;
    if(typeof id!=="string"||!expected.has(id)||version!==expected.get(id)||status!=="cancelled")return false;
    expected.delete(id);
    return true;
  });
}
