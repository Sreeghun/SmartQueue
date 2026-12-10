import {useTheme} from "@react-navigation/native";
import {useCallback, useEffect, useRef, useState} from "react";
import {Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {ApiFailure, request} from "../../packages/schedule-client/index";
import {waitlistPath, waitlistPageSize, waitlistOptionsPath, waitlistCancelPath, waitlistDays, waitlistEntriesPath, waitlistEntryCursor, appendWaitlistEntries, type WaitlistEntriesPage} from "./lib/appointment-waitlist";

type Option = {service_id: string; business: string; service: string; timezone: string};
type Entry = {id: string; service_id: string; business: string; service: string; day: string; status: "waiting" | "cancelled" | "expired" | "fulfilled"; version: number};
type Items<T> = {items: T[]};
type Props = {base: string; token: string};

const dateLabel = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

function Action({label, onPress, disabled = false, selected}: {
  label: string; onPress: () => void; disabled?: boolean; selected?: boolean;
}) {
  const {colors} = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{disabled, selected}}
    disabled={disabled} onPress={onPress}
    style={[styles.action, {backgroundColor:selected ? "#6846c4" : colors.background,
      borderColor:selected ? "#a78bfa" : colors.border, opacity:disabled ? 0.5 : 1}]}>
    <Text style={{color:selected ? "white" : colors.text}}>{label}</Text>
  </Pressable>;
}

export function AppointmentWaitlist(props: Props) {
  return <ScopedWaitlist key={JSON.stringify([props.base, props.token])} {...props}/>;
}

function ScopedWaitlist({base, token}: Props) {
  const {colors} = useTheme();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [entryCursor, setEntryCursor] = useState<string>();
  const firstPageCount = useRef(0);
  const [options, setOptions] = useState<Option[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [serviceId, setServiceId] = useState("");
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const selected = options.find(option => option.service_id === serviceId);
  const dates = selected ? waitlistDays(selected.timezone) : [];
  const duplicate = entries.some(entry => entry.status === "waiting" && entry.service_id === serviceId && entry.day === day);

  const run = useCallback(async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await operation(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiFailure && cause.status === 401) setError("Your sign-in ended. Sign in again in Profile.");
        else if (cause instanceof ApiFailure && cause.status === 409) setError("Could not update the waitlist. Reload it to check availability and limits.");
        else setError("Could not reach the waitlist. Try again.");
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);

  const replaceEntries = useCallback((page: WaitlistEntriesPage<Entry>) => {
    const first = appendWaitlistEntries([], page.items);
    firstPageCount.current = first.length;
    setEntries(first);
    setEntryCursor(waitlistEntryCursor(page));
  }, []);

  const reload = useCallback(() => run(async signal => {
    setEntryCursor(undefined);
    const [services, current] = await Promise.all([
      request<Items<Option>>(base, waitlistOptionsPath(), {signal}),
      request<WaitlistEntriesPage<Entry>>(base, waitlistEntriesPath(), {token, signal}),
    ]);
    if (signal.aborted) return;
    setOptions(services.items);
    setCursor(services.items.length === waitlistPageSize ? services.items.at(-1)?.service_id : undefined);
    setServiceId("");
    setDay("");
    replaceEntries(current);
    setReady(true);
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
    if (!cursor) return;
    void run(async signal => {
      const response = await request<Items<Option>>(base, waitlistOptionsPath(cursor), {signal});
      if (signal.aborted) return;
      setOptions(old => [...old, ...response.items]);
      setCursor(response.items.length === waitlistPageSize ? response.items.at(-1)?.service_id : undefined);
    });
  }

  function moreEntries() {
    if (!entryCursor) return;
    const after = entryCursor;
    void run(async signal => {
      const page = await request<WaitlistEntriesPage<Entry>>(base, waitlistEntriesPath(after), {token, signal});
      if (signal.aborted) return;
      setEntries(old => appendWaitlistEntries(old, page.items));
      setEntryCursor(waitlistEntryCursor(page, after));
    });
  }

  async function refreshAfterMutation(signal: AbortSignal, optimistic: (rows: Entry[]) => Entry[]) {
    setEntryCursor(undefined);
    const size = firstPageCount.current;
    setEntries(rows => optimistic(rows.slice(0, size)));
    try {
      const page = await request<WaitlistEntriesPage<Entry>>(base, waitlistEntriesPath(), {token, signal});
      if (!signal.aborted) replaceEntries(page);
    } catch {
      if (!signal.aborted) setError("The change was saved, but the list could not refresh. Reload to see all entries.");
    }
  }

  function join() {
    if (!selected || !day || duplicate || !waitlistDays(selected.timezone).includes(day)) return;
    void run(async signal => {
      const entry = await request<Entry>(base, waitlistPath, {method:"POST", token, signal, body:{service_id:serviceId, day}});
      if (signal.aborted) return;
      setNote("Added to the waitlist. No appointment was reserved.");
      await refreshAfterMutation(signal, rows => [entry, ...rows.filter(row => row.id !== entry.id)]);
    });
  }

  function cancel(entry: Entry) {
    void run(async signal => {
      const updated = await request<Entry>(base, waitlistCancelPath(entry.id), {
        method:"PATCH", token, signal, body:{expected_version:entry.version},
      });
      if (signal.aborted) return;
      setNote("Waitlist entry cancelled.");
      await refreshAfterMutation(signal, rows => rows.map(row => row.id === updated.id ? updated : row));
    });
  }

  const copy = {color:colors.text};
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={[copy,styles.heading]}>Appointment waitlist</Text>
    <Text style={copy}>Join even when a service is sold out. The waitlist does not hold or book an appointment. If staff offer a slot, you can review it here. No external notification is sent.</Text>
    {error && <Text accessibilityRole="alert" style={copy}>{error}</Text>}
    {note && <Text accessibilityLiveRegion="polite" style={copy}>{note}</Text>}
    {busy && <Text accessibilityLiveRegion="polite" style={copy}>Working on the waitlist…</Text>}
    {!!error && <Action label="Reload waitlist" disabled={busy} onPress={() => void reload()}/>}
    {ready && <View style={styles.section}>
      <Text accessibilityRole="header" style={copy}>Choose a service</Text>
      {!options.length && <Text style={copy}>No services are accepting waitlist entries right now.</Text>}
      <ScrollView horizontal contentContainerStyle={styles.choices}>
        {options.map(option => <Action key={option.service_id} label={option.business + " / " + option.service}
          selected={option.service_id === serviceId} disabled={busy} onPress={() => {setServiceId(option.service_id);setDay("");setError("");setNote("");}}/>)}
      </ScrollView>
      {cursor && <Action label="Load more services" disabled={busy} onPress={more}/>}
      {selected && <>
        <Text accessibilityRole="header" style={copy}>Choose a date ({selected.timezone})</Text>
        <ScrollView horizontal contentContainerStyle={styles.choices}>
          {dates.map(value => <Action key={value} selected={value === day} disabled={busy} label={dateLabel(value)}
            onPress={() => {setDay(value);setError("");setNote("");}}/>)}
        </ScrollView>
        {duplicate && <Text style={copy}>You already joined this waitlist for the selected date.</Text>}
        <Action label="Join waitlist" onPress={join} disabled={busy || !day || duplicate || !dates.includes(day)}/>
      </>}
      <Text accessibilityRole="header" style={copy}>Your waitlist entries</Text>
      {!entries.length && <Text style={copy}>No waitlist entries yet.</Text>}
      {entries.map(entry => <View key={entry.id} style={[styles.entry,{borderColor:colors.border}]}>
        <Text style={copy}>{entry.business} / {entry.service}</Text>
        <Text style={copy}>{dateLabel(entry.day)} · {entry.status === "waiting" ? "Waiting" : entry.status === "expired" ? "Expired" : entry.status === "fulfilled" ? "Booked" : "Cancelled"}</Text>
        {entry.status === "waiting" && <Action disabled={busy} label={"Cancel waitlist entry for " + entry.service + " on " + dateLabel(entry.day)}
          onPress={() => cancel(entry)}/>}
      </View>)}
      {entryCursor && <Action label="Load older waitlist entries" disabled={busy} onPress={moreEntries}/>}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  section:{gap:12}, heading:{fontSize:20,fontWeight:"700"}, choices:{gap:8},
  action:{minHeight:48,justifyContent:"center",borderWidth:1,borderRadius:12,paddingHorizontal:12,paddingVertical:8},
  entry:{gap:8,borderWidth:1,borderRadius:12,padding:12},
});
