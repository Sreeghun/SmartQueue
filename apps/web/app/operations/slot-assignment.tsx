"use client";

import { useEffect, useRef, useState } from "react";
import { apiBase, request } from "../../lib/schedule-api";

type Location = { id: string; name: string; active: boolean };
type Page = { items: Location[]; next_cursor: string | null };

export async function activeLocations(path: string, sessionRef: string, tenant: string, signal: AbortSignal) {
  const items: Location[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await request<Page>(apiBase, path + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      { sessionRef, tenant, signal });
    items.push(...page.items.filter(item => item.active));
    cursor = page.next_cursor;
  } while (cursor);
  return items.sort((left, right) => left.name.localeCompare(right.name));
}

export function slotAssignment(data: FormData) {
  return { branch_id: data.get("branch_id") || null, resource_id: data.get("resource_id") || null };
}

export function SlotAssignmentFields({ sessionRef, tenant, initialBranch = "", initialResource = "" }: {
  sessionRef: string; tenant: string; initialBranch?: string; initialResource?: string;
}) {
  const branchField = useRef<HTMLSelectElement>(null);
  const [branchId, setBranchId] = useState(initialBranch);
  const [resourceId, setResourceId] = useState(initialResource);
  const [branches, setBranches] = useState<Location[]>([]);
  const [resources, setResources] = useState<{ branch: string; items: Location[] } | null>(null);
  const [branchError, setBranchError] = useState("");
  const [resourceError, setResourceError] = useState("");
  const [resourceRetry, setResourceRetry] = useState(0);
  const [retryPending, setRetryPending] = useState(false);

  useEffect(() => {
    const form = branchField.current?.form;
    function reset() {
      setBranchId(initialBranch);
      setResourceId(initialResource);
    }
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [initialBranch, initialResource]);

  useEffect(() => {
    const controller = new AbortController();
    void activeLocations("/branches?limit=100", sessionRef, tenant, controller.signal)
      .then(items => { if (!controller.signal.aborted) setBranches(items); })
      .catch(() => { if (!controller.signal.aborted) setBranchError("Could not load branches."); });
    return () => controller.abort();
  }, [sessionRef, tenant]);

  useEffect(() => {
    if (!branchId) return;
    const controller = new AbortController();
    void activeLocations("/resources?limit=100&branch_id=" + encodeURIComponent(branchId),
      sessionRef, tenant, controller.signal)
      .then(items => {
        if (controller.signal.aborted) return;
        setResources({ branch: branchId, items });
        setResourceError("");
      })
      .catch(() => { if (!controller.signal.aborted) setResourceError("Could not load resources."); })
      .finally(() => { if (!controller.signal.aborted) setRetryPending(false); });
    return () => controller.abort();
  }, [branchId, sessionRef, tenant, resourceRetry]);

  const availableResources = resources?.branch === branchId ? resources.items : [];
  return <>
    <label>Branch (optional)
      <select ref={branchField} name="branch_id" value={branchId} onChange={event => {
        setBranchId(event.target.value);
        setResourceRetry(0);
        setResourceId("");
        setRetryPending(false);
        setResourceError("");
      }}>
        <option value="">No branch</option>
        {branchId && !branches.some(branch => branch.id === branchId) &&
          <option value={branchId}>Saved branch</option>}
        {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
      </select>
    </label>
    <label>Resource (optional)
      <select name="resource_id" disabled={!branchId} value={resourceId}
        onChange={event => setResourceId(event.target.value)}>
        <option value="">No resource</option>
        {resourceId && !availableResources.some(resource => resource.id === resourceId) &&
          <option value={resourceId}>Saved resource</option>}
        {availableResources.map(resource => <option key={resource.id} value={resource.id}>{resource.name}</option>)}
      </select>
    </label>
    {branchError && <p role="alert" className="sq-error">{branchError}</p>}
    {(resourceError || retryPending || resourceRetry > 0) && branchId && <div>
      {(retryPending || resourceError) && <p role={retryPending ? "status" : "alert"} className={retryPending ? undefined : "sq-error"}>
        {retryPending ? "Retrying resources for this branch." : resourceError}
      </p>}
      <button type="button" className="sq-outline" aria-disabled={retryPending} onClick={() => {
        if (retryPending) return;
        setRetryPending(true);
        setResourceRetry(value => value + 1);
      }}>{resourceError ? "Retry resources" : "Refresh resources"}</button>
    </div>}
  </>;
}
