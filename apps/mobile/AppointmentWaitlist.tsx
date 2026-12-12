import {useTheme} from "@react-navigation/native";
import {useCallback, useEffect, useRef, useState} from "react";
import {Platform, Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {ApiFailure, request} from "../../packages/schedule-client/index";
import {waitlistPath, waitlistPageSize, waitlistOptionsPath, waitlistCancelPath, waitlistDays, waitlistEntriesPath, waitlistEntryCursor, appendWaitlistEntries, readWaitlistOptions, readWaitlistEntries, readWaitlistEntry, type WaitlistOption as Option, type WaitlistEntry as Entry, type WaitlistEntriesPage} from "./lib/appointment-waitlist";

type Props = {base: string; token: string; headingRef?:React.Ref<Text>};

const dateLabel = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

function Action({label, onPress, disabled = false, selected, busy = false, buttonRef}: {
  label: string; onPress: () => void; disabled?: boolean; selected?: boolean; busy?: boolean; buttonRef?: React.Ref<View>;
}) {
  const {colors} = useTheme();
  return <Pressable ref={buttonRef} accessibilityRole="button" accessibilityState={{disabled, selected}}
    disabled={disabled} aria-busy={busy} onPress={()=>{if(!busy)onPress();}}
    style={[styles.action, {backgroundColor:selected ? "#6846c4" : colors.background,
      borderColor:selected ? "#a78bfa" : colors.border, opacity:disabled ? 0.5 : 1}]}>
    <Text style={{color:selected ? "white" : colors.text}}>{label}</Text>
  </Pressable>;
}

export function AppointmentWaitlist(props: Props) {
  return <ScopedWaitlist key={JSON.stringify([props.base, props.token])} {...props}/>;
}

function ScopedWaitlist({base, token, headingRef}: Props) {
  const {colors} = useTheme();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [entryCursor, setEntryCursor] = useState<string>();
  const [failure, setFailure] = useState<"reload"|"services"|"entries"|null>(null);
  const [reloadFocused,setReloadFocused] = useState(false);
  const [options, setOptions] = useState<Option[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [serviceId, setServiceId] = useState("");
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const entriesHeading = useRef<Text>(null);
  const moreEntriesButton = useRef<View>(null);
  const [cancelReview,setCancelReview]=useState<{id:string;version:number}|null>(null);
  const followFocus=useRef<{id:string;target:"keep"|"cancel";from:Element}|null>(null);
  function reviewCancellation(entry:Entry,open:boolean){
    if(busy||(open&&!canMutate))return;
    const from=Platform.OS==="web"?document.activeElement:null;
    followFocus.current=from?.getAttribute("role")==="button"||from?.tagName==="BUTTON"
      ?{id:entry.id,target:open?"keep":"cancel",from}:null;
    setCancelReview(open?{id:entry.id,version:entry.version}:null);
  }
  function focusReview(id:string,target:"keep"|"cancel",node:View|null){
    const request=followFocus.current;
    if(Platform.OS!=="web"||!node||request?.id!==id||request.target!==target)return;
    followFocus.current=null;
    if(document.activeElement===document.body||document.activeElement===request.from)node.focus();
  }
  const canMutate=ready&&!busy&&!failure;
  const selected = options.find(option => option.service_id === serviceId);
  const dates = selected ? waitlistDays(selected.timezone) : [];
  const duplicate = entries.some(entry => entry.status === "waiting" && entry.service_id === serviceId && entry.day === day);

  const run = useCallback(async (kind: "reload"|"services"|"entries"|"mutation", operation: (signal: AbortSignal) => Promise<void>) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await operation(controller.signal);
    } catch (cause) {
      if (controller.signal.aborted) return;
      controller.abort();
      setFailure(kind==="mutation"?"reload":kind);
      if (kind==="mutation") setError("The change was not confirmed. Reload the waitlist to check before trying again.");
      else if (cause instanceof ApiFailure && cause.status === 401) setError("Your sign-in ended. Sign in again in Profile.");
      else setError("Could not reach the waitlist. Try again.");
      setBusy(false);
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);

  const replaceEntries = useCallback((page: WaitlistEntriesPage<Entry>) => {
    const first = appendWaitlistEntries([], page.items);
    setEntries(first);
    setCancelReview(null);
    setEntryCursor(waitlistEntryCursor(page));
  }, []);

  const reload = useCallback(() => run("reload",async signal => {
    const [services, current] = await Promise.all([
      request<unknown>(base, waitlistOptionsPath(), {signal}).then(readWaitlistOptions),
      request<unknown>(base, waitlistEntriesPath(), {token, signal}).then(value=>readWaitlistEntries(value)),
    ]);
    if (signal.aborted) return;
    setOptions(services);
    setCursor(services.length === waitlistPageSize ? services.at(-1)?.service_id : undefined);
    replaceEntries(current);
    setReady(true);
    setFailure(null);
  }), [base, token, run, replaceEntries]);

  useEffect(() => {
    const timer = setTimeout(() => void reload(), 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [reload]);

  function more() {
    if (!cursor||(failure&&failure!=="services")) return;
    void run("services",async signal => {
      const response = readWaitlistOptions(await request<unknown>(base,waitlistOptionsPath(cursor),{signal}));
      if(response.some(row=>row.service_id<=cursor))throw new Error("Invalid service page.");
      if (signal.aborted) return;
      setOptions(old => [...old, ...response]);
      setCursor(response.length === waitlistPageSize ? response.at(-1)?.service_id : undefined);
      setFailure(null);
    });
  }

  function moreEntries() {
    if (!entryCursor||(failure&&failure!=="entries")) return;
    const after = entryCursor;
    void run("entries",async signal => {
      const page = readWaitlistEntries(await request<unknown>(base,waitlistEntriesPath(after),{token,signal}),after);
      if (signal.aborted) return;
      setEntries(old => appendWaitlistEntries(old, page.items));
      const next = waitlistEntryCursor(page, after);
      // The button disappears on the last page. Keep keyboard users in the
      // entries section, but do not interrupt someone who moved focus.
      if (!next && Platform.OS === "web" && moreEntriesButton.current === document.activeElement)
        entriesHeading.current?.focus();
      setEntryCursor(next);
      setFailure(null);
    });
  }

  async function refreshAfterMutation(signal: AbortSignal) {
    try {
      const page=readWaitlistEntries(await request<unknown>(base,waitlistEntriesPath(),{token,signal}));
      if (!signal.aborted) {
        replaceEntries(page);
        setFailure(null);
      }
    } catch {
      if (!signal.aborted) {
        setFailure("reload");
        setError("The change was saved, but the list could not refresh. Reload to see all entries.");
      }
    }
  }

  function join() {
    if (!canMutate||!selected||!day||duplicate||!dates.includes(day)) return;
    void run("mutation",async signal => {
      const entry=readWaitlistEntry(await request<unknown>(base,waitlistPath,{method:"POST",token,signal,body:{service_id:serviceId,day}}));
      if(signal.aborted)return;
      // A new or idempotently re-read waiting entry is always version 1.
      if(entry.service_id!==serviceId||entry.day!==day||entry.status!=="waiting"||entry.version!==1||
        entries.some(row=>row.id.toLowerCase()===entry.id.toLowerCase()))throw new Error("Unexpected waitlist entry.");
      setNote("Added to the waitlist. No appointment was reserved.");
      await refreshAfterMutation(signal);
    });
  }

  function cancel(entry: Entry) {
    if(!canMutate||cancelReview?.id!==entry.id||cancelReview.version!==entry.version||!entries.some(row=>row.id===entry.id&&row.version===entry.version&&row.status==="waiting"))return;
    void run("mutation",async signal => {
      const updated=readWaitlistEntry(await request<unknown>(base,waitlistCancelPath(entry.id),{
        method:"PATCH",token,signal,body:{expected_version:entry.version},
      }));
      if(signal.aborted)return;
      if(updated.id!==entry.id||updated.service_id!==entry.service_id||updated.day!==entry.day||
        updated.version!==entry.version+1||updated.status!=="cancelled")throw new Error("Unexpected waitlist entry.");
      setNote("Waitlist entry cancelled.");
      await refreshAfterMutation(signal);
    });
  }

  const copy = {color:colors.text};
  const emptyOptions=ready&&!failure&&options.length===0;
  return <View style={styles.section}>
    <Text ref={headingRef} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={[copy,styles.heading]}>Appointment waitlist</Text>
    <Text style={copy}>Join even when a service is sold out. The waitlist does not hold or book an appointment. If staff offer a slot, you can review it here. No external notification is sent.</Text>
    {error && <Text accessibilityRole="alert" style={copy}>{error}</Text>}
    {note && <Text accessibilityLiveRegion="polite" style={copy}>{note}</Text>}
    {busy && <Text accessibilityLiveRegion="polite" style={copy}>Working on the waitlist…</Text>}
    {emptyOptions&&!busy&&<Text accessibilityLiveRegion="polite" style={copy}>
      No services are accepting waitlist entries right now. Reload to check again without joining a waitlist.
    </Text>}
    {(failure==="reload"||reloadFocused||emptyOptions)&&<Pressable accessibilityRole="button" aria-busy={busy}
      accessibilityState={{disabled:busy}}
      onFocus={()=>setReloadFocused(true)} onBlur={()=>setReloadFocused(false)} onPress={()=>{if(!busy)void reload();}}
      style={[styles.action,{backgroundColor:colors.background,borderColor:colors.border}]}>
      <Text style={copy}>Reload waitlist</Text>
    </Pressable>}
    {ready && <View style={styles.section}>
      <Text accessibilityRole="header" style={copy}>Choose a service</Text>
      <ScrollView horizontal contentContainerStyle={styles.choices}>
        {options.map(option => <Action key={option.service_id} label={option.business + " / " + option.service}
          selected={option.service_id === serviceId} disabled={!canMutate} onPress={() => {setServiceId(option.service_id);setDay("");setError("");setNote("");}}/>)}
      </ScrollView>
      {cursor && <Action label="Load more services" disabled={!!failure&&failure!=="services"} busy={busy} onPress={more}/>}
      {selected && <>
        <Text accessibilityRole="header" style={copy}>Choose a date ({selected.timezone})</Text>
        <ScrollView horizontal contentContainerStyle={styles.choices}>
          {dates.map(value => <Action key={value} selected={value === day} disabled={!canMutate} label={dateLabel(value)}
            onPress={() => {setDay(value);setError("");setNote("");}}/>)}
        </ScrollView>
        {duplicate && <Text style={copy}>You already joined this waitlist for the selected date.</Text>}
        <Action label="Join waitlist" onPress={join} disabled={!canMutate || !day || duplicate || !dates.includes(day)}/>
      </>}
      <Text ref={entriesHeading} accessibilityRole="header" {...(Platform.OS==="web"?{tabIndex:-1 as const}:{})} style={copy}>Your waitlist entries</Text>
      {!failure&&!entries.length && <Text style={copy}>No waitlist entries yet.</Text>}
      {entries.map(entry => <View key={entry.id} style={[styles.entry,{borderColor:colors.border}]}>
        <Text style={copy}>{entry.business} / {entry.service}</Text>
        <Text style={copy}>{dateLabel(entry.day)} · {entry.status === "waiting" ? "Waiting" : entry.status === "expired" ? "Expired" : entry.status === "fulfilled" ? "Booked" : "Cancelled"}</Text>
        {entry.status==="waiting"&&(cancelReview?.id===entry.id&&cancelReview.version===entry.version&&!failure?<>
          <Text style={copy}>Leave the waitlist for {entry.service} on {dateLabel(entry.day)}? You may lose your place. Existing appointments are not cancelled.</Text>
          <Action label="Keep waitlist entry" disabled={busy} onPress={()=>reviewCancellation(entry,false)}
            buttonRef={node=>focusReview(entry.id,"keep",node)}/>
          <Action label="Confirm waitlist cancellation" busy={busy} onPress={()=>cancel(entry)}/>
        </>:<Action disabled={!canMutate} label={"Cancel waitlist entry for " + entry.service + " on " + dateLabel(entry.day)}
          onPress={()=>reviewCancellation(entry,true)} buttonRef={node=>focusReview(entry.id,"cancel",node)}/>)}
      </View>)}
      {entryCursor && <Action label="Load older waitlist entries" disabled={!!failure&&failure!=="entries"} busy={busy} onPress={moreEntries} buttonRef={moreEntriesButton}/>}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  section:{gap:12}, heading:{fontSize:20,fontWeight:"700"}, choices:{gap:8},
  action:{minHeight:48,justifyContent:"center",borderWidth:1,borderRadius:12,paddingHorizontal:12,paddingVertical:8},
  entry:{gap:8,borderWidth:1,borderRadius:12,padding:12},
});
