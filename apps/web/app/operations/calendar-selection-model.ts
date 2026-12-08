/** A UI-only selection. References are opaque IDs, never appointment timestamps. */
export type CalendarSource={id:string;version:number;label:string};
export type CalendarCandidate={id:string;revision:string;label:string;selectable:boolean};
export type CalendarSelection={sourceId:string;sourceVersion:number;candidateId:string;candidateRevision:string};

export function selectCalendarCandidate(source:CalendarSource,candidates:CalendarCandidate[],id:string):CalendarSelection|null{
  const matches=candidates.filter(candidate=>candidate.id===id);
  if(matches.length!==1||!matches[0].selectable||!source.id||!id||!matches[0].revision
    ||!Number.isSafeInteger(source.version)||source.version<1)return null;
  return {sourceId:source.id,sourceVersion:source.version,candidateId:id,candidateRevision:matches[0].revision};
}

export function currentCalendarCandidate(source:CalendarSource,candidates:CalendarCandidate[],selection:CalendarSelection|null):CalendarCandidate|null{
  if(!selection||source.id!==selection.sourceId||source.version!==selection.sourceVersion)return null;
  const current=selectCalendarCandidate(source,candidates,selection.candidateId);
  if(!current||current.candidateRevision!==selection.candidateRevision)return null;
  return candidates.find(candidate=>candidate.id===current.candidateId)??null;
}
