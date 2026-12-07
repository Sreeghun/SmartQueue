import {useTheme} from "@react-navigation/native";
import {useCallback, useEffect, useRef, useState} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import {ApiFailure, request} from "../../packages/schedule-client/index";
import type {Booking} from "../../packages/schedule-client/index";

type Status = "offered" | "accepted" | "declined" | "expired" | "revoked";
type Offer = {
  id: string; slot_id: string; service_id: string; business: string; service: string;
  branch_name?: string | null;
  starts_at: string; timezone: string; expires_at: string; status: Status; version: number;
};
type Props = {base: string; token: string; onBooked?: (booking: Booking) => void};
type Review = {id: string; version: number};
const endpoint = "/appointment-waitlist/offers";
const labels: Record<Status, string> = {
  offered: "Available to accept", accepted: "Accepted", declined: "Declined",
  expired: "Expired", revoked: "Withdrawn",
};
const offerPath = (id: string, action: "accept" | "decline") => endpoint + "/" + encodeURIComponent(id) + "/" + action;
const keyFor = (id: string, version: number) => "mobile-offer:" + id + ":" + version + ":" +
  Date.now().toString(36) + ":" + Math.random().toString(36).slice(2);

function exactTime(value: string, timeZone: string) {
  return new Date(value).toLocaleString("en-IN", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZone,
  });
}

function OfferButton({label, onPress, disabled = false, primary = false}: {
  label: string; onPress: () => void; disabled?: boolean; primary?: boolean;
}) {
  const {colors} = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={({pressed}) => [styles.button, {borderColor: colors.border, backgroundColor: primary ? "#6846c4" : colors.background,
      opacity: disabled ? 0.5 : pressed ? 0.74 : 1}]}>
    <Text style={{color: primary ? "white" : colors.text, fontWeight: "600"}}>{label}</Text>
  </Pressable>;
}

export function AppointmentOffers({base, token, onBooked}: Props) {
  const {colors} = useTheme();
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [uncertain, setUncertain] = useState<Review | null>(null);
  const pending = useRef<AbortController | null>(null);
  const replay = useRef<{id: string; version: number; key: string} | null>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    const data = await request<{items: Offer[]}>(base, endpoint, {token, signal});
    if (signal.aborted) return;
    setOffers(data.items);
    const retained = replay.current;
    if (retained && !data.items.some(offer => offer.id === retained.id && offer.status === "offered" &&
        offer.version === retained.version)) {
      setUncertain(null);
      replay.current = null;
    }
    setReview(previous => previous && data.items.some(item => item.id === previous.id &&
      item.version === previous.version && item.status === "offered") ? previous : null);
  }, [base, token]);

  const run = useCallback(async (job: (signal: AbortSignal) => Promise<void>) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await job(controller.signal);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiFailure && cause.status === 401) {
        setOffers(null);
        setReview(null);
        setError("Your sign-in ended. Sign in again to view your offers.");
      } else {
        setError("Could not load your appointment offers. Try refreshing.");
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void run(load), 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
      replay.current = null;
    };
  }, [load, run]);

  function accept(offer: Offer) {
    const reviewing = review?.id === offer.id && review.version === offer.version;
    const retrying = uncertain?.id === offer.id && uncertain.version === offer.version;
    if ((!reviewing && !retrying) || offer.status !== "offered") return;
    void run(async signal => {
      let attempt = replay.current;
      if (!attempt || attempt.id !== offer.id || attempt.version !== offer.version) {
        attempt = {id: offer.id, version: offer.version, key: keyFor(offer.id, offer.version)};
        replay.current = attempt;
      }
      let booking: Booking;
      try {
        booking = await request<Booking>(base, offerPath(offer.id, "accept"), {
          method: "POST", body: {expected_version: attempt.version}, key: attempt.key, token, signal,
        });
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ApiFailure && cause.status >= 400 && cause.status < 500 && cause.status !== 408) {
          if (cause.status === 429) {
            setError("Too many requests. Try again shortly.");
            return;
          }
          setUncertain(null);
          replay.current = null;
          setReview(null);
          if (cause.status === 401) throw cause;
          setError(cause.code === "OFFER_EXPIRED" ? "This offer expired." :
            cause.code === "CUSTOMER_OVERLAP" ? "You already have an overlapping appointment." :
              "The offer could not be accepted. Review the latest status before trying again.");
          try { await load(signal); } catch { /* the definitive acceptance error remains visible */ }
        } else {
          setUncertain({id: offer.id, version: offer.version});
          setError("Could not confirm the result. Retry this same acceptance or refresh before making another booking.");
        }
        return;
      }
      if (signal.aborted) return;
      replay.current = null;
      setReview(null);
      setUncertain(null);
      setOffers(rows => rows?.map(row => row.id === offer.id ?
        {...row, status: "accepted", version: offer.version + 1} : row) ?? null);
      setNote("Appointment confirmed. Check My Token for your booking.");
      onBooked?.(booking);
    });
  }

  function decline(offer: Offer) {
    if (offer.status !== "offered" || uncertain?.id === offer.id) return;
    void run(async signal => {
      try {
        const result = await request<Offer>(base, offerPath(offer.id, "decline"), {
          method: "PATCH", body: {expected_version: offer.version}, token, signal,
        });
        if (signal.aborted) return;
        setOffers(rows => rows?.map(row => row.id === result.id ? result : row) ?? null);
        setReview(null);
        setNote("Offer declined. No appointment was booked.");
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ApiFailure && cause.status === 401) throw cause;
        setError("Could not confirm the decline. Refresh to check the latest status.");
      }
    });
  }

  const copy = {color: colors.text};
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={[copy, styles.heading]}>Appointment slot offers</Text>
    <Text style={copy}>If a slot is offered to you, review the exact time and deadline. No appointment is booked until you confirm acceptance.</Text>
    {error ? <Text accessibilityRole="alert" style={copy}>{error}</Text> : null}
    {note ? <Text accessibilityLiveRegion="polite" style={copy}>{note}</Text> : null}
    {busy && <Text accessibilityLiveRegion="polite" style={copy}>Checking appointment offers…</Text>}
    <OfferButton label="Refresh appointment offers" disabled={busy} onPress={() => void run(load)}/>
    {offers?.length === 0 && <Text style={copy}>You have no appointment offers yet.</Text>}
    {offers?.map(offer => {
      const reviewing = review?.id === offer.id && review.version === offer.version;
      const retrying = uncertain?.id === offer.id && uncertain.version === offer.version;
      return <View key={offer.id} style={[styles.card, {borderColor: colors.border}]}>
        <Text style={[copy, styles.label]}>{offer.business} / {offer.service}</Text>
        {offer.branch_name && <Text style={copy}>{offer.branch_name}</Text>}
        <Text style={copy}>Appointment: {exactTime(offer.starts_at, offer.timezone)}</Text>
        <Text style={copy}>Accept by: {exactTime(offer.expires_at, offer.timezone)} ({offer.timezone})</Text>
        <Text style={copy}>{labels[offer.status]}</Text>
        {offer.status === "offered" && (retrying ? <OfferButton primary disabled={busy}
          label={"Retry acceptance for " + offer.service} onPress={() => accept(offer)}/>
          : reviewing ? <>
            <Text style={copy}>Confirming reserves this exact appointment and ends your waitlist entry.</Text>
            <OfferButton primary disabled={busy || !!uncertain} label={"Confirm appointment for " + offer.service}
              onPress={() => accept(offer)}/>
            <OfferButton disabled={busy} label="Back without booking" onPress={() => setReview(null)}/>
          </> : <>
            <OfferButton primary disabled={busy || !!uncertain} label={"Review offer for " + offer.service}
              onPress={() => setReview({id: offer.id, version: offer.version})}/>
            <OfferButton disabled={busy || !!uncertain} label={"Decline offer for " + offer.service} onPress={() => decline(offer)}/>
          </>)}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  section: {gap: 12}, heading: {fontSize: 20, fontWeight: "700"}, label: {fontWeight: "600"},
  card: {gap: 8, borderWidth: 1, borderRadius: 12, padding: 12},
  button: {minHeight: 48, justifyContent: "center", borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8},
});
