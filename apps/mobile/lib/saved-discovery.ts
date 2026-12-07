import {useCallback, useEffect, useRef, useState} from "react";
import {request} from "../../../packages/schedule-client/index";
import {favoritePath} from "./saved-paths";

export type Favorite = {id: string; name: string; category: string};
export type DiscoveryBusiness = Favorite & {timezone: string};

export function useSavedBusinesses(base: string, account: string | undefined, token: string | undefined) {
  const [snapshot, setSnapshot] = useState<{account: string; rows: Favorite[]} | null>(null);
  const [error, setError] = useState<{account: string; message: string} | null>(null);
  const [pending, setPending] = useState<AbortController | null>(null);
  const read = useRef<AbortController | null>(null);
  const write = useRef<AbortController | null>(null);
  const rows = account && snapshot?.account === account ? snapshot.rows : null;
  const load = useCallback(async () => {
    if (!base || !account || !token) return;
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    setError(null);
    try {
      const favorites = await request<Favorite[]>(base, "/account/favorites", {token, signal: controller.signal});
      if (!controller.signal.aborted) setSnapshot({account, rows: favorites});
    } catch {
      if (!controller.signal.aborted) setError({account, message: "Saved businesses could not load. Try again."});
    } finally {
      if (read.current === controller) read.current = null;
    }
  }, [account, base, token]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(timer);
      read.current?.abort();
      write.current?.abort();
    };
  }, [load]);

  async function toggle(business: Favorite) {
    if (!base || !account || !token || rows === null || write.current || read.current) return;
    const controller = new AbortController();
    write.current = controller;
    setPending(controller);
    setError(null);
    try {
      const response = await request<{saved: boolean}>(base, favoritePath(business.id), {
        method: "POST", body: {saved: !rows.some(row => row.id === business.id)}, token, signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setSnapshot({account, rows: [...rows.filter(row => row.id !== business.id), ...(response.saved ? [business] : [])]});
        await load();
      }
    } catch {
      if (!controller.signal.aborted) setError({account, message: "Could not update this saved business. Try again."});
    } finally {
      if (write.current === controller) {
        write.current = null;
        setPending(null);
      }
    }
  }
  return {rows, error: error?.account === account ? error?.message : undefined, busy: pending !== null, load, toggle};
}
