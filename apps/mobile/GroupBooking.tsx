import { ActionButton } from "./ActionButton";
import {appointmentStatus} from "../../packages/schedule-client/appointment-history";
import {isGroupReceiptList} from "../../packages/schedule-client/group-receipt-list";
import { useTheme } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { ApiFailure, bookingGroupsPath, formatTime, localDate, request, tokenLabel } from "../../packages/schedule-client/index";
import type { Dependent, GroupBookingPreview, GroupBookingReceipt, GroupBookingRequest, Slot } from "../../packages/schedule-client/index";
import { canAddGroupAppointment, groupBookingInput, maxGroupAppointments, readGroupBookingPreview } from "./lib/group-booking";
import type { GroupDraftItem } from "./lib/group-booking";

import { GroupCancellation } from "./GroupCancellation";
import type {GroupCancellationPhase,GroupCancellationLocks} from "./lib/group-cancellation-lock";
import { GroupReschedule } from "./GroupReschedule";
import {latestDeadlineAnchor,localDeadline} from "./lib/local-deadline";
import { groupCanMove } from "./lib/group-reschedule";

type CheckoutAttempt = { body: GroupBookingRequest; key: string; tenantId: string };

function isConfirmedCheckout(value: unknown, attempt: CheckoutAttempt): value is GroupBookingReceipt {
  const wrapped = [value];
  if (!isGroupReceiptList(wrapped)) return false;
  const receipt = wrapped[0];
  const requested = new Map(attempt.body.items.map(item => [item.slot_id, item.dependent_id ?? null]));
  const ids = new Set<string>();
  const numbers = new Set<number>();
  const receiptDeadline = receipt.deadline === null ? null : Date.parse(receipt.deadline);
  const expectedDeadline = attempt.body.deadline ? Date.parse(attempt.body.deadline) : null;
  if (receipt.items.length !== requested.size || receiptDeadline !== expectedDeadline) return false;
  for (const item of receipt.items) {
    if (!requested.has(item.slot.id) || requested.get(item.slot.id) !== (item.dependent?.id ?? null) ||
        (item.dependent != null && !item.dependent.id) || item.slot.tenant_id !== attempt.tenantId ||
        item.status !== "confirmed" || ids.has(item.id) || numbers.has(item.token_number)) return false;
    requested.delete(item.slot.id);
    ids.add(item.id);
    numbers.add(item.token_number);
  }
  return requested.size === 0;
}

function GroupButton({ label, onPress, disabled = false, busy = false, primary = false, selected, expanded, buttonRef, wrapLabel }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  primary?: boolean;
  selected?: boolean;
  expanded?: boolean;
  buttonRef?: React.Ref<View>;
  wrapLabel?: boolean;
}) {
  return <ActionButton secondary={!primary} onPress={onPress} disabled={disabled} busy={busy} selected={selected} expanded={expanded} buttonRef={buttonRef} wrapLabel={wrapLabel}>{label}</ActionButton>;
}

function AppointmentDetails({ slot, attendee }: { slot: Slot; attendee: string }) {
  const { colors } = useTheme();
  return <>
    <Text style={[styles.emphasis, { color: colors.text }]}>{slot.service} · {attendee}</Text>
    <Text style={{ color: colors.text }}>{formatTime(slot.starts_at, slot.timezone)} · {slot.professional}</Text>
    {slot.branch_name && <Text style={{ color: colors.text }}>{slot.branch_name}</Text>}
  </>;
}

function FinishEstimate({ preview, timezone }: {
  preview: Pick<GroupBookingPreview, "estimated_finish" | "upper_finish" | "deadline" | "risk">;
  timezone: string;
}) {
  const { colors } = useTheme();
  return <>
    <Text style={{ color: colors.text }}>Estimated group finish {formatTime(preview.estimated_finish, timezone)}</Text>
    <Text style={{ color: colors.text }}>With buffers {formatTime(preview.upper_finish, timezone)}</Text>
    {preview.deadline && <Text style={{ color: colors.text }}>
      Finish by {formatTime(preview.deadline, timezone)} · {preview.risk.replaceAll("_", " ")}
    </Text>}
  </>;
}

export function GroupReceiptDetails({ receipt }: { receipt: GroupBookingReceipt }) {
  const { colors } = useTheme();
  const first = receipt.items[0];
  return <>
    {first && <FinishEstimate preview={receipt} timezone={first.slot.timezone}/>}
    {receipt.items.map(booking => <View key={booking.id} style={[styles.item, { borderColor: colors.border }]}>
      <AppointmentDetails slot={booking.slot} attendee={booking.dependent?.name ?? "Myself"}/>
      <Text style={{ color: colors.text }}>{tokenLabel(booking.token_number)} · {booking.status.replaceAll("_", " ")}</Text>
    </View>)}
    <Text style={{ color: colors.text }}>Use the individual appointment cards in My Token to check in, cancel, or change a time.</Text>
  </>;
}

export function GroupBooking({ base, token, candidate, dependents, onWorking, onBooked, onDone, onExpired, entryHeadingRef }: {
  base: string;
  token: string;
  candidate?: GroupDraftItem;
  dependents: Dependent[] | null;
  onWorking: (working: boolean) => void;
  onBooked: () => void;
  onDone: () => void;
  onExpired: () => void;
  entryHeadingRef?: React.Ref<Text>;
}) {
  const { colors } = useTheme();
  const [items, setItems] = useState<GroupDraftItem[]>([]);
  const [deadlineInput, setDeadlineInput] = useState<{date:string;clock:string}|null>(null);
  const [preview, setPreview] = useState<GroupBookingPreview | null>(null);
  const [acceptRisk, setAcceptRisk] = useState(false);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [receipt, setReceipt] = useState<GroupBookingReceipt | null>(null);
  const pending = useRef<AbortController | null>(null);
  const attempt = useRef<CheckoutAttempt | null>(null);
  const reviewButton = useRef<View>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewFocus = useRef<Element | null>(null);
  useEffect(() => {
    if (Platform.OS !== "web" || !preview || !reviewFocus.current) return;
    const origin = reviewFocus.current;
    reviewFocus.current = null;
    if (document.activeElement === origin || document.activeElement === document.body) {
      reviewHeading.current?.focus();
    }
  }, [preview]);
  useEffect(() => () => pending.current?.abort(), []);

  const locked = working || uncertain;
  const risk = preview?.risk === "tight" || preview?.risk === "at_risk";
  const anchor = latestDeadlineAnchor(items.map(item => item.slot));
  const deadlineResult = deadlineInput && anchor
    ? localDeadline(anchor.starts_at, anchor.timezone, {kind:"custom",nextDay:false,...deadlineInput})
    : null;
  const validDeadline = !deadlineInput || deadlineResult?.ok === true;
  const deadline = deadlineResult?.ok ? deadlineResult.value : "";
  const attendeeName = (id?: string) => id ? dependents?.find(person => person.id === id)?.name ?? "Dependent" : "Myself";
  const existingCandidate=candidate&&items.find(item=>item.slot.id===candidate.slot.id);
  const updatingAttendee=!!candidate&&!!existingCandidate&&
    (existingCandidate.dependentId??null)!==(candidate.dependentId??null)&&
    canAddGroupAppointment(items.filter(item=>item!==existingCandidate),candidate);

  function resetReview() {
    setPreview(null);
    setAcceptRisk(false);
    setError("");
  }

  async function run(job: (signal: AbortSignal) => Promise<void>, previewOnly = false) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setWorking(true);
    onWorking(true);
    setError("");
    // A preview checks availability; it never sends the final checkout.
    const timer = previewOnly ? setTimeout(() => {
      if (pending.current !== controller || controller.signal.aborted) return;
      pending.current = null;
      controller.abort();
      reviewFocus.current = null;
      setWorking(false);
      onWorking(false);
      setError("Group availability is taking too long. Your draft is still here. Review availability again.");
    }, 12000) : undefined;
    try {
      await job(controller.signal);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiFailure && cause.status === 401) {
        onExpired();
        return;
      }
      setError(cause instanceof Error ? cause.message : "Could not reach the booking service. Try again.");
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) {
        pending.current = null;
        if (!controller.signal.aborted) {
          setWorking(false);
          onWorking(false);
        }
      }
    }
  }

  function review() {
    if (locked || items.length < 2 || !validDeadline) return;
    reviewFocus.current = Platform.OS === "web" &&
      document.activeElement === (reviewButton.current as unknown as Element)
      ? document.activeElement : null;
    void run(async signal => {
      resetReview();
      const body = groupBookingInput(items, deadline, false);
      const result=await request<unknown>(base,bookingGroupsPath+"/preview",{
        method:"POST",body,token,signal,
      });
      if(signal.aborted)return;
      const checked=readGroupBookingPreview(result,items,body.deadline);
      if(!checked)throw new Error("Could not verify the group availability. Review your draft and check again.");
      setPreview(checked);
    }, true);
  }

  function confirm() {
    if (!preview || !validDeadline || (risk && !acceptRisk)) return;
    void run(async signal => {
      const current = attempt.current ?? {
        body: groupBookingInput(items, deadline, acceptRisk),
        tenantId: items[0].slot.tenant_id,
        key: "group-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2),
      };
      attempt.current = current;
      try {
        const result = await request<unknown>(base, bookingGroupsPath, {
          method: "POST", body: current.body, key: current.key, token, signal,
        });
        if (signal.aborted) return;
        if (!isConfirmedCheckout(result, current)) throw new Error("Unconfirmed group receipt");
        attempt.current = null;
        setUncertain(false);
        setReceipt(result);
        onBooked();
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ApiFailure && cause.status < 500 && ![408, 429].includes(cause.status)) {
          attempt.current = null;
          setUncertain(false);
          resetReview();
          throw cause;
        }
        setUncertain(true);
        throw new Error("We couldn't confirm the result. Retry to recover the receipt, or check My Token before making another booking.");
      }
    });
  }

  const text = { color: colors.text };
  return <View style={[styles.panel, { borderColor: colors.border }]}>
    <Text ref={entryHeadingRef} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})}
      style={[styles.heading, text]}>{receipt ? "Group booking confirmed" : "Group booking"}</Text>
    {receipt ? <>
      <GroupReceiptDetails receipt={receipt}/>
      <GroupButton label="Done" onPress={onDone}/>
    </> : <>
      <Text style={text}>Choose a time and an attendee for each appointment. Book two to five appointments together at this business.</Text>
      <GroupButton label={candidate ? "Add " + candidate.slot.service + " to group" : "Add selected appointment"}
        disabled={locked || !canAddGroupAppointment(items, candidate)} onPress={() => {
          if (!candidate || !canAddGroupAppointment(items, candidate)) return;
          setItems(previous => canAddGroupAppointment(previous, candidate) ? [...previous, candidate] : previous);
          resetReview();
        }}/>
      {existingCandidate&&<Text accessibilityLiveRegion="polite" style={text}>
        This time is already in the group for {attendeeName(existingCandidate.dependentId)}.
        {updatingAttendee&&` Change the group attendee to ${attendeeName(candidate?.dependentId)}?`}
      </Text>}
      {updatingAttendee&&<GroupButton label="Update group attendee" disabled={locked} onPress={()=>{
        if(!candidate||!existingCandidate||locked)return;
        setItems(previous=>{
          const added=previous.find(item=>item.slot.id===candidate.slot.id);
          if(!added||!canAddGroupAppointment(previous.filter(item=>item!==added),candidate))return previous;
          return previous.map(item=>item===added?candidate:item);
        });
        resetReview();
      }}/>}
      {items.map(item => <View key={item.slot.id} style={[styles.item, { borderColor: colors.border }]}>
        <AppointmentDetails slot={preview?.slots.find(slot => slot.id === item.slot.id) ?? item.slot}
          attendee={attendeeName(item.dependentId)}/>
        <GroupButton label={`Remove ${item.slot.service} for ${attendeeName(item.dependentId)} at ${formatTime(item.slot.starts_at, item.slot.timezone)}`}
          disabled={locked} onPress={() => {
            setItems(previous => previous.filter(row => row.slot.id !== item.slot.id));
            resetReview();
          }}/>
      </View>)}
      <Text style={text}>{items.length} of {maxGroupAppointments} appointments added</Text>
      {items.length>=2&&anchor&&<>
        <Text style={[styles.emphasis,text]}>Need the whole group to finish by a certain time?</Text>
        <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
          <GroupButton label="No group deadline" disabled={locked} selected={!deadlineInput}
            onPress={()=>{setDeadlineInput(null);resetReview();}}/>
          <GroupButton label="Set group finish-by time" disabled={locked} selected={!!deadlineInput}
            onPress={()=>{
              if(!deadlineInput){
                setDeadlineInput({date:localDate(anchor.starts_at,anchor.timezone),clock:""});resetReview();
              }
            }}/>
        </View>
        {deadlineInput&&<>
          <Text style={text}>Use the local time of the last appointment ({anchor.timezone}).</Text>
          <Text style={text}>Finish-by date (YYYY-MM-DD)</Text>
          <TextInput accessibilityLabel="Group finish-by date" placeholder="YYYY-MM-DD" autoCapitalize="none"
            autoCorrect={false} maxLength={10} value={deadlineInput.date} editable={!locked}
            style={[styles.button,text,{borderColor:colors.border}]}
            onChangeText={date=>{setDeadlineInput({...deadlineInput,date});resetReview();}}/>
          <Text style={text}>Finish-by time (HH:MM)</Text>
          <TextInput accessibilityLabel="Group finish-by time" placeholder="14:30" autoCapitalize="none"
            autoCorrect={false} maxLength={5} value={deadlineInput.clock} editable={!locked}
            style={[styles.button,text,{borderColor:colors.border}]}
            onChangeText={clock=>{setDeadlineInput({...deadlineInput,clock});resetReview();}}/>
          {deadlineResult&&!deadlineResult.ok&&<Text accessibilityRole="alert" style={text}>{deadlineResult.message}</Text>}
        </>}
      </>}
      <GroupButton label="Review group availability" buttonRef={reviewButton} disabled={locked || items.length < 2 || !validDeadline} onPress={review}/>
      {preview && <>
        {Platform.OS === "web"
          ? <h3 ref={reviewHeading} tabIndex={-1} style={{ margin: 0, color: colors.text, fontSize: "1em" }}>Group availability review</h3>
          : <Text accessibilityRole="header" accessibilityLiveRegion="polite"
              style={[styles.emphasis, text]}>Group availability review</Text>}
        <FinishEstimate preview={preview} timezone={items[0].slot.timezone}/>
        {risk && <GroupButton label={acceptRisk ? "Deadline risk accepted" : "Accept estimated deadline risk"}
          disabled={locked} selected={acceptRisk} onPress={() => setAcceptRisk(value => !value)}/>}
        <GroupButton label={uncertain ? "Retry group confirmation" : "Confirm all appointments"}
          primary disabled={working || (risk && !acceptRisk)} onPress={confirm}/>
      </>}
      {working && <Text accessibilityLiveRegion="polite" style={text}>Checking group booking…</Text>}
      {error !== "" && <Text accessibilityRole="alert" style={text}>{error}</Text>}
      <GroupButton label="Close group booking" disabled={working} onPress={onDone}/>
    </>}
  </View>;
}

export function GroupReceipts({ base, token, focused, revision, onExpired, onChanged, cancelLocks, onCancelPhase, onReceipts }: {
  base: string;
  token: string;
  focused: boolean;
  revision: unknown;
  onExpired: () => void;
  onChanged: () => void;
  cancelLocks: GroupCancellationLocks;
  onCancelPhase:(receipt:GroupBookingReceipt,phase:GroupCancellationPhase|undefined)=>void;
  onReceipts:(receipts:GroupBookingReceipt[])=>void;
}) {
  const { colors } = useTheme();
  const [groups, setGroups] = useState<GroupBookingReceipt[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [move, setMove] = useState<{id:string;versions:string}|null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [checking,setChecking]=useState(false);
  const [manualCheck,setManualCheck]=useState(false);
  const pendingRead=useRef(false);
  const receiptToggles=useRef(new Map<string,View>());
  const bottomClose=useRef<View>(null);
  const restoreReceipt=useRef<{id:string;origin:Element}|null>(null);
  useEffect(()=>{
    const target=restoreReceipt.current;
    if(!target||open!==null||Platform.OS!=="web")return;
    restoreReceipt.current=null;
    if(focused&&(document.activeElement===target.origin||
      (!target.origin.isConnected&&document.activeElement===document.body))){
      const toggle=receiptToggles.current.get(target.id) as unknown as HTMLElement|undefined;
      toggle?.focus({preventScroll:true});
      toggle?.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  },[focused,open]);
  function closeReceipt(id:string){
    if(Platform.OS==="web"&&document.activeElement&&
      document.activeElement===(bottomClose.current as unknown as Element|null)){
      restoreReceipt.current={id,origin:document.activeElement};
    }
    setOpen(null);
  }
  useEffect(() => {
    if (focused) return;
    // Re-entry needs a fresh receipt before exposing any group actions.
    setGroups(null);setOpen(null);setMove(null);setNotice("");setError("");setChecking(false);setManualCheck(false);
  }, [focused]);
  useEffect(() => {
    if (!focused) return;
    const controller = new AbortController();
    pendingRead.current=true;
    setChecking(true);
    const clearReceipt=()=>{setGroups(null);setOpen(null);setMove(null);};
    const timeout=setTimeout(()=>{
      controller.abort();
      pendingRead.current=false;
      setChecking(false);
      clearReceipt();
      setError("Could not refresh private group receipts.");
    },12000);
    void request<unknown>(base, bookingGroupsPath, { token, signal: controller.signal })
      .then(rows => {
        if (controller.signal.aborted) return;
        if(!isGroupReceiptList(rows))throw new Error("Invalid group receipt response.");
        setGroups(rows);onReceipts(rows);
        setError("");
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        clearReceipt();
        if (cause instanceof ApiFailure && cause.status === 401) onExpired();
        else setError("Could not refresh private group receipts.");
      }).finally(()=>{
        clearTimeout(timeout);
        if(!controller.signal.aborted){
          pendingRead.current=false;
          setChecking(false);
        }
      });
    return () => {clearTimeout(timeout);controller.abort();pendingRead.current=false;};
  }, [base, focused, onExpired, onReceipts, reload, revision, token]);

  if (!focused || (groups?.length === 0 && !error&&!manualCheck&&!checking)) return null;
  const text = { color: colors.text };
  return <View style={[styles.panel, { borderColor: colors.border, backgroundColor: colors.card }]}>
    <Text accessibilityRole="header" style={[styles.heading, text]}>Group receipts</Text>
    {notice!==""&&<Text accessibilityLiveRegion="polite" style={text}>{notice}</Text>}
    {checking||(!error&&groups===null)
      ?<Text accessibilityLiveRegion="polite" style={text}>Loading private group receipts…</Text>
      :error?<Text accessibilityRole="alert" style={text}>{error}</Text>
      :manualCheck&&groups?.length===0?<Text accessibilityLiveRegion="polite" style={text}>No group receipts to show.</Text>:null}
    {(error||manualCheck)&&<GroupButton label={error?"Retry group receipts":"Refresh group receipts"}
      busy={checking} onPress={()=>{
        if(pendingRead.current)return;
        pendingRead.current=true;
        setManualCheck(true);setChecking(true);setGroups(null);setOpen(null);setMove(null);setNotice("");
        setReload(value=>value+1);
      }}/>}
    {groups?.map(receipt => {
      const first = receipt.items[0];
      const expanded = open === receipt.id;
      const cancelPhase=cancelLocks[receipt.id]?.phase;
      const versions=receipt.items.map(item=>item.id+":"+item.version).join("|");
      const statusCounts = new Map<string, number>();
      for(const item of receipt.items){
        const label = appointmentStatus(item.status).toLowerCase();
        statusCounts.set(label, (statusCounts.get(label) ?? 0) + 1);
      }
      const statusSummary = Array.from(statusCounts, ([label, count]) => `${count} ${label}`).join(" · ");
      const summary = first ? first.slot.business + " · " + tokenLabel(first.token_number) : "Group booking";
      return <View key={receipt.id} style={[styles.item, { borderColor: colors.border }]}>
        <GroupButton label={`${expanded ? "Hide" : "View"} receipt for ${summary}`} expanded={expanded} wrapLabel
          buttonRef={node=>{if(node)receiptToggles.current.set(receipt.id,node);else receiptToggles.current.delete(receipt.id);}}
          onPress={() => setOpen(expanded ? null : receipt.id)}/>
        <Text style={text}>{receipt.items.length} appointments in this receipt</Text>
        <Text style={[styles.receiptStatus, { color: colors.text }]}>{statusSummary}</Text>
        {expanded&&<GroupReceiptDetails receipt={receipt}/>}
        <GroupCancellation key={versions} group={receipt} base={base} token={token} onExpired={onExpired}
          visible={expanded} phase={cancelPhase} onPhase={phase=>onCancelPhase(receipt,phase)}
          onCancelled={()=>{setReload(n=>n+1);onChanged();}}/>
        {expanded&&<>
          {cancelPhase&&<Text accessibilityLiveRegion="polite" style={text}>Booking changes are paused for this group while the cancellation is being verified.</Text>}
          {cancelPhase==="uncertain"&&<GroupButton label="Check group receipt" onPress={()=>{setReload(n=>n+1);onChanged();}}/>}
          {!cancelPhase&&groupCanMove(receipt)&&<GroupButton label="Reschedule entire group" onPress={()=>{
            setNotice("");setMove({id:receipt.id,versions});
          }}/>}
          {!cancelPhase&&focused&&move?.id===receipt.id&&move.versions===versions&&<GroupReschedule key={versions}
            group={receipt} base={base} token={token} onExpired={onExpired}
            onClose={()=>{setMove(null);setReload(value=>value+1);}}
            onChanged={updated=>{
              setGroups(rows=>rows?.map(row=>row.id===receipt.id?updated:row)??[updated]);
              setNotice("All appointments in the group were rescheduled. Your receipt has the new references.");
              setMove(null);setReload(value=>value+1);onChanged();
            }}/>}
          <GroupButton label="Close receipt details" buttonRef={bottomClose} onPress={()=>closeReceipt(receipt.id)}/>
        </>}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  panel: { gap: 12, padding: 16, borderWidth: 1, borderRadius: 18 },
  item: { gap: 7, borderTopWidth: 1, paddingTop: 10 },
  button: { minHeight: 44, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, justifyContent: "center" },
  heading: { fontSize: 20, fontWeight: "700" },
  emphasis: { fontWeight: "600" },
  receiptStatus: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
});
