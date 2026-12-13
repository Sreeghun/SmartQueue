"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import styles from "./locations.module.css";

import {listedHoursValid, OpeningHoursFields, type OpeningInterval} from "../book/opening-hours";

type Branch = {opening_hours?: OpeningInterval[]; public_address?: string | null; id: string; name: string; timezone: string; active: boolean; version: number};
type Resource = {id: string; branch_id: string; name: string; kind: string; active: boolean; version: number};
type Page<T> = {items: T[]; next_cursor: string | null};
type Props = {tenant: Tenant; session: Session; onExpired: () => void};
type InventoryMutation = {expected_version?: number; branch_id?: string; name?: string; kind?: string;
  timezone?: string; active?: boolean; opening_hours?: OpeningInterval[]; public_address?: string | null};
type Save = (path: string, method: "POST" | "PATCH", body: InventoryMutation, notice: string,
  verifyBranch?: (value: Branch) => boolean) => Promise<boolean>;

const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const merged = <T extends {id: string},>(previous: T[], incoming: T[]) =>
  [...new Map([...previous, ...incoming].map(item => [item.id, item])).values()];

const resourceId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isResource(value: unknown, branchId: string): value is Resource {
  if (!value || typeof value !== "object" || !branchId) return false;
  const row = value as Partial<Resource>;
  return typeof row.id === "string" && resourceId.test(row.id) && row.branch_id === branchId
    && typeof row.name === "string" && row.name.trim().length > 0 && Array.from(row.name).length <= 120
    && typeof row.kind === "string" && row.kind.trim().length > 0 && Array.from(row.kind).length <= 60
    && typeof row.active === "boolean" && typeof row.version === "number"
    && Number.isSafeInteger(row.version) && row.version >= 1 && row.version <= 2147483647;
}

function resourceReceipt(value: unknown, branchId: string, changes: InventoryMutation,
  current: Resource | undefined, existing: Resource[]): Resource {
  const name = changes.name?.normalize("NFKC") ?? current?.name;
  const kind = changes.kind?.normalize("NFKC") ?? current?.kind;
  const active = changes.active ?? current?.active ?? true;
  const changed = current && (name !== current.name || kind !== current.kind || active !== current.active);
  const version = current ? current.version + (changed ? 1 : 0) : 1;
  if (!isResource(value, branchId) || value.name !== name || value.kind !== kind
    || value.active !== active || value.version !== version
    || (current ? value.id !== current.id : existing.some(row => row.id.toLowerCase() === value.id.toLowerCase()))) {
    throw new Error("Resource save receipt could not be verified.");
  }
  return value;
}

function hoursKey(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > 14 || !value.every((row: unknown) => {
    if (!row || typeof row !== "object") return false;
    const item = row as OpeningInterval;
    return typeof item.opens_at === "string" && typeof item.closes_at === "string" && typeof item.weekday === "number";
  }) || !listedHoursValid(value)) return null;
  return JSON.stringify(value.map(({weekday, opens_at, closes_at}) => [weekday, opens_at, closes_at])
    .sort((a,b) => Number(a[0])-Number(b[0]) || String(a[1]).localeCompare(String(b[1]))));
}

function InventoryForm({label, submitLabel, disabled, onSubmit, children}: {
  label: string; submitLabel: string; disabled: boolean; onSubmit: (data: FormData) => Promise<boolean>; children: ReactNode;
}) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const form = event.currentTarget;
    if (await onSubmit(new FormData(form))) form.reset();
  }
  return <form aria-label={label} className="sq-form" onSubmit={submit}>
    <fieldset disabled={disabled} className="sq-form">{children}
      <button className="sq-outline" type="submit">{submitLabel}</button>
    </fieldset>
  </form>;
}

function BranchHoursForm({branch,disabled,save}:{branch:Branch;disabled:boolean;save:Save}){
  const [hours,setHours]=useState<OpeningInterval[]>(branch.opening_hours??[]);
  const [invalid,setInvalid]=useState(false);
  const [confirmUnlist,setConfirmUnlist]=useState(false);
  const unlistHelp=useId();
  const hadListedHours=Boolean(branch.opening_hours?.length);
  const wouldUnlist=hadListedHours&&hours.length===0;
  return <form aria-label={"Opening hours for "+branch.name} className="sq-form" onSubmit={e=>{
    e.preventDefault();
    if(disabled||(wouldUnlist&&!confirmUnlist))return;
    if(!listedHoursValid(hours)){setInvalid(true);return;}
    const expectedHours=hoursKey(hours);
    const expectedVersion=branch.version+(expectedHours===hoursKey(branch.opening_hours??[])?0:1);
    void save("/branches/"+encodeURIComponent(branch.id),"PATCH",
      {expected_version:branch.version,opening_hours:hours},"Branch opening hours saved.",value=>
        Boolean(value && value.id===branch.id && value.active===branch.active && value.timezone===branch.timezone &&
          value.name===branch.name && (value.public_address??null)===(branch.public_address??null) &&
          value.version===expectedVersion && expectedHours!==null && hoursKey(value.opening_hours)===expectedHours));
  }}>
    <p>Use the branch’s local time ({branch.timezone}). These hours don’t change appointments or staff schedules.</p>
    {!hadListedHours&&hours.length===0&&<p>No opening hours are listed. Choose a day and enter its opening and closing times to add hours.</p>}
    <fieldset disabled={disabled}>
      <OpeningHoursFields hours={hours} onChange={(day,rows)=>{
        setInvalid(false);setConfirmUnlist(false);
        setHours(previous=>[...previous.filter(entry=>entry.weekday!==day),...rows]);
      }}/>
      {wouldUnlist&&<div className={styles.hoursReview}>
        <p id={unlistHelp}>Saving will remove all public opening hours from this branch profile. Existing appointments and staff schedules won’t change.</p>
        <label className="sq-check"><input type="checkbox" checked={confirmUnlist} aria-describedby={unlistHelp}
          onChange={event=>setConfirmUnlist(event.target.checked)}/> Unlist all opening hours for this branch</label>
      </div>}
      <button type="submit" className="sq-outline" disabled={wouldUnlist&&!confirmUnlist}
        aria-describedby={wouldUnlist?unlistHelp:undefined}>Save branch opening hours</button>
    </fieldset>
    {invalid&&<p role="alert" className="sq-error">Enter up to two ranges starting per day. Opening and closing must differ, and ranges cannot overlap.</p>}
  </form>;
}

function BranchAddressForm({branch, disabled, save}: {branch: Branch; disabled: boolean; save: Save}) {
  const guidanceId = useId();
  const current = branch.public_address ?? "";
  const [draft, setDraft] = useState(current);
  const address = draft.trim();
  const path = "/branches/" + encodeURIComponent(branch.id);
  const canSave = Boolean(address && address !== current);
  return <form className="sq-form" aria-label={"Public branch address for " + branch.name} onSubmit={event => {
    event.preventDefault();
    if (disabled || !canSave) return;
    void save(path, "PATCH", {expected_version: branch.version, public_address: address}, "Public branch address saved.");
  }}>
    <fieldset className="sq-form" disabled={disabled}>
      <label>Public branch address
        <input type="text" maxLength={240} value={draft} aria-describedby={guidanceId}
          onChange={event => setDraft(event.target.value)}/>
      </label>
      <p id={guidanceId}>Anyone can see a listed address on the branch profile. Enter only the public business address, never a private address. WINTERFELL does not verify it automatically. To unlist it, choose Remove public address.</p>
      <div className="sq-actions">
        <button type="submit" className="sq-outline" disabled={!canSave}>Save public address</button>
        {current && <button type="button" className="sq-outline"
          onClick={() => void save(path, "PATCH", {expected_version: branch.version, public_address: null}, "Public branch address removed.")}>
          Remove public address
        </button>}
      </div>
    </fieldset>
  </form>;
}

function InventoryItem({item, branch, disabled, save, onViewResources}: {
  item: Branch | Resource; branch?: Branch; disabled: boolean; save: Save; onViewResources?: () => void;
}) {
  const isBranch = "timezone" in item;
  const titleId = useId();
  const label = isBranch ? "branch" : "resource";
  const path = "/" + (isBranch ? "branches" : "resources") + "/" + encodeURIComponent(item.id);
  const activationDisabled = !isBranch && !item.active && !branch?.active;
  return <article className="sq-panel" {...(!isBranch ? {tabIndex: -1, "aria-labelledby": titleId, "data-resource-id": item.id} : {})}>
    <div><h4 id={isBranch ? undefined : titleId}>{item.name}</h4><p>{item.active ? "Active" : "Archived"} / {isBranch ? item.timezone : item.kind}</p></div>
    <details>
      <summary>Edit {label}</summary>
      <InventoryForm label={"Edit " + label + " " + item.name} submitLabel={"Save " + label} disabled={disabled}
        onSubmit={data => {
          const name = text(data, "name");
          const metadataKey = isBranch ? "timezone" : "kind";
          const metadata = text(data, metadataKey);
          if (!name || !metadata) return Promise.resolve(false);
          return save(path, "PATCH", {expected_version: item.version, name, [metadataKey]: metadata},
            isBranch ? "Branch updated." : "Resource updated.");
        }}>
        <label>{isBranch ? "Branch name" : "Resource name"}<input name="name" defaultValue={item.name} required maxLength={120}/></label>
        {isBranch ? <label>Timezone (IANA)<input name="timezone" defaultValue={item.timezone} required maxLength={128}/></label>
          : <label>Resource type<input name="kind" defaultValue={item.kind} required maxLength={60}/></label>}
      </InventoryForm>
    </details>
    {isBranch && item.active && <details>
      <summary>Public branch address {item.public_address ? "(listed)" : "(not listed)"}</summary>
      <BranchAddressForm branch={item} disabled={disabled} save={save}/>
    </details>}
    {isBranch&&item.active&&<details>
      <summary>Branch opening hours</summary>
      <BranchHoursForm key={item.id+":"+item.version} branch={item} disabled={disabled} save={save}/>
    </details>}
    {isBranch && onViewResources && <div>
      {item.active && <p>Archive this branch only after all its active resources have been archived.</p>}
      <button type="button" className={`sq-outline ${styles.viewResources}`} disabled={disabled}
        aria-label={"View resources for " + item.name} onClick={onViewResources}>View resources</button>
    </div>}
    <button type="button" className="sq-outline" disabled={disabled || activationDisabled}
      aria-label={(item.active ? "Archive " : "Reactivate ") + label + " " + item.name}
      onClick={() => void save(path, "PATCH", {expected_version: item.version, active: !item.active},
        (isBranch ? "Branch " : "Resource ") + (item.active ? "archived." : "reactivated."))}>
      {item.active ? "Archive " : "Reactivate "}{label}
    </button>
    {activationDisabled && <small>Reactivate the branch before reactivating this resource.</small>}
  </article>;
}

function Inventory({tenant, session, onExpired}: Props) {
  const [branches, setBranches] = useState<Page<Branch> | null>(null);
  const [resources, setResources] = useState<Page<Resource> | null>(null);
  const [branchId, setBranchId] = useState("");
  const [resourceLoading, setResourceLoading] = useState(false);
  const [resourceFailed, setResourceFailed] = useState(false);
  const branchSelector = useRef<HTMLSelectElement>(null);
  const branchPages = useRef(1);
  const resourceRetry = useRef<HTMLButtonElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const restoreResourceFocus = useRef(false);
  const resourceHeading = useRef<HTMLHeadingElement>(null);
  const resourceList = useRef<HTMLDivElement>(null);
  const moreResources = useRef<HTMLButtonElement>(null);
  const nextResourceFocus = useRef<{id?: string; button: HTMLButtonElement} | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsInventoryCheck, setNeedsInventoryCheck] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [opened, setOpened] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  useEffect(() => {
    if (busy || resourceLoading || !restoreResourceFocus.current) return;
    restoreResourceFocus.current = false;
    const active = document.activeElement;
    if (active === document.body || active === branchSelector.current || active === resourceRetry.current) {
      (resourceFailed ? resourceRetry.current : branchSelector.current)?.focus();
    }
  }, [busy, resourceFailed, resourceLoading]);

  useEffect(() => {
    const target = nextResourceFocus.current;
    if (!target) return;
    nextResourceFocus.current = null;
    if (document.activeElement !== target.button
      && (target.button.isConnected || document.activeElement !== document.body)) return;
    const item = target.id && resourceList.current?.querySelector<HTMLElement>(
      '[data-resource-id="' + CSS.escape(target.id) + '"]');
    (item || resourceHeading.current)?.focus();
  }, [resources]);

  useEffect(() => {
    if (needsInventoryCheck) refreshButton.current?.focus();
  }, [needsInventoryCheck]);

  async function run(task: (signal: AbortSignal) => Promise<void>, writing = false) {
    if (inFlight.current) return false;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setError("");
    try {
      await task(controller.signal);
      return !controller.signal.aborted;
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiFailure && cause.status === 401) onExpired();
        else if (cause instanceof ApiFailure && cause.code === "STALE_VERSION") {
          if (writing) setNeedsInventoryCheck(true);
          setError("This item was changed elsewhere. Check current inventory before making another change.");
        } else if (cause instanceof ApiFailure && cause.code === "LOCATION_NAME_CONFLICT") {
          setError("That name is already in use. Choose a different name.");
        } else if (cause instanceof ApiFailure && cause.code === "BRANCH_HAS_ACTIVE_RESOURCES") {
          setError("Archive this branch's active resources before archiving the branch.");
        } else if (cause instanceof ApiFailure && cause.code === "BRANCH_INACTIVE") {
          setError("Reactivate the branch before adding or reactivating resources.");
        } else if (writing && (!(cause instanceof ApiFailure) || cause.status >= 500)) {
          setNeedsInventoryCheck(true);
          setError("The change was not confirmed. Check current inventory before making another change.");
        } else {
          setError(cause instanceof Error ? cause.message : "The inventory request failed.");
        }
      }
      return false;
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function branchPage(cursor: string | null, signal: AbortSignal) {
    const params = new URLSearchParams({limit: "25"});
    if (cursor) params.set("cursor", cursor);
    return request<Page<Branch>>(apiBase, "/branches?" + params, {tenant: tenant.id, sessionRef: session.session_id, signal});
  }

  async function resourcePage(id: string, cursor: string | null, signal: AbortSignal): Promise<Page<Resource>> {
    const params = new URLSearchParams({limit: "25", branch_id: id});
    if (cursor) params.set("cursor", cursor);
    const page = await request<Partial<Page<Resource>> | null>(
      apiBase, "/resources?" + params, {tenant: tenant.id, sessionRef: session.session_id, signal});
    if (!page || !Array.isArray(page.items) || page.items.length > 25
      || !page.items.every(item => isResource(item, id))
      || new Set(page.items.map(item => item.id.toLowerCase())).size !== page.items.length
      || !(page.next_cursor === null || (typeof page.next_cursor === "string" && page.next_cursor.length > 0
        && page.next_cursor.length <= 64))) {
      throw new Error("Resources could not be verified for this branch.");
    }
    return {items: page.items, next_cursor: page.next_cursor};
  }

  function loadBranches(cursor: string | null = null) {
    return run(async signal => {
      const page = await branchPage(cursor, signal);
      if (signal.aborted) return;
      branchPages.current=cursor?branchPages.current+1:1;
      setBranches(previous => ({...page, items: cursor && previous ? merged(previous.items, page.items) : page.items}));
    });
  }

  function loadResources(id: string, cursor: string | null = null) {
    return run(async signal => {
      if (!cursor) setResourceLoading(true);
      try {
        const page = await resourcePage(id, cursor, signal);
        if (signal.aborted) return;
        const button = moreResources.current;
        if (cursor && button && document.activeElement === button) {
          const existing = new Set(resources?.items.map(item => item.id));
          const firstNew = page.items.find(item => !existing.has(item.id));
          if (firstNew || !page.next_cursor) nextResourceFocus.current = {id: firstNew?.id, button};
        }
        setResources(previous => ({...page, items: cursor && previous ? merged(previous.items, page.items) : page.items}));
        if (!cursor) setResourceFailed(false);
      } catch (cause) {
        if (cursor || (cause instanceof ApiFailure && cause.status === 401)) throw cause;
        if (!signal.aborted) setResourceFailed(true);
      } finally {
        if (!cursor && !signal.aborted) setResourceLoading(false);
      }
    });
  }

  function refresh() {
    return run(async signal => {
      let page = await branchPage(null, signal);
      if (signal.aborted) return;
      const cursors=new Set<string>();
      let reviewedPages=1;
      // Follow new cursors only through the depth the operator already loaded.
      while (branchId && page.next_cursor && reviewedPages<branchPages.current &&
        !page.items.some(item=>item.id===branchId)) {
        const cursor=page.next_cursor;
        if(cursors.has(cursor))throw new Error("The branch list could not be verified. Refresh inventory to try again.");
        cursors.add(cursor);
        const next=await branchPage(cursor,signal);
        if(signal.aborted)return;
        page={items:merged(page.items,next.items),next_cursor:next.next_cursor};
        reviewedPages++;
      }
      const selected = page.items.some(item => item.id === branchId);
      const detail = selected ? await resourcePage(branchId, null, signal) : null;
      if (signal.aborted) return;
      branchPages.current=reviewedPages;
      setBranches(page);
      setResources(detail);
      setResourceFailed(false);
      if (!selected) setBranchId("");
      if (needsInventoryCheck) {
        setNeedsInventoryCheck(false);
        setNotice("Current inventory checked. Review the latest details before making a change.");
      }
      if(branchId&&!selected)setNotice(page.next_cursor
        ?"The selected branch isn’t on the refreshed pages. Load more branches, then choose it again."
        :"The selected branch isn’t in the refreshed list. Choose another branch to view its resources.");
    });
  }

  const save: Save = (path, method, body, message, verifyBranch) => {
    if (needsInventoryCheck || inFlight.current) return Promise.resolve(false);
    setNotice("");
    return run(async signal => {
      const scope = {method, body, tenant: tenant.id, sessionRef: session.session_id, signal};
      if (path.startsWith("/branches")) {
        const value = await request<Branch>(apiBase, path, scope);
        if (signal.aborted) return;
        if (verifyBranch && !verifyBranch(value)) throw new Error("Branch save receipt could not be verified.");
        if (!signal.aborted) setBranches(previous => previous ? {...previous, items: merged(previous.items, [value])} : {items: [value], next_cursor: null});
      } else {
        const existing = resources?.items ?? [];
        const current = method === "PATCH"
          ? existing.find(item => path === "/resources/" + encodeURIComponent(item.id)) : undefined;
        if ((method === "PATCH" && (!current || current.version !== body.expected_version))
          || (method === "POST" && body.branch_id !== branchId)) {
          throw new Error("Resource change could not be verified.");
        }
        const reply = await request<unknown>(apiBase, path, scope);
        if (signal.aborted) return;
        const value = resourceReceipt(reply, branchId, body, current, existing);
        setResources(previous => previous ? {...previous, items: merged(previous.items, [value])} : {items: [value], next_cursor: null});
      }
      if (!signal.aborted) setNotice(message);
    }, true);
  };

  function selectResourceBranch(id: string, fromBranchCard: boolean) {
    if (inFlight.current || needsInventoryCheck) return;
    restoreResourceFocus.current = !fromBranchCard && Boolean(id) && document.activeElement === branchSelector.current;
    setBranchId(id);
    setResources(null);
    setResourceFailed(false);
    setNotice("");
    if (fromBranchCard) resourceHeading.current?.focus();
    if (id) void loadResources(id);
  }

  const branch = branches?.items.find(item => item.id === branchId);
  const inventoryLocked = busy || needsInventoryCheck;
  return <details className={`sq-panel ${styles.inventory}`} id="locations-inventory" onToggle={event => {
    if (event.currentTarget.open && !opened) {setOpened(true); void loadBranches();}
  }}>
    <summary>Branches and resources</summary>
    <p>Manage locations and physical resources. These changes do not move, cancel or reschedule bookings.</p>
    {error && <p role="alert" className="sq-error">{error}</p>}
    <p role="status" className="sq-positive">{notice || (busy && !resourceLoading ? "Updating inventory." : "")}</p>
    {needsInventoryCheck && <p>Inventory changes are paused until you check the current inventory. No change will be sent again.</p>}
    <button ref={refreshButton} type="button" className="sq-outline" aria-disabled={busy} onClick={() => { if (!busy) void refresh(); }}>
      {needsInventoryCheck ? "Check current inventory" : "Refresh inventory"}
    </button>
    {branches && <>
      <h3>Branches</h3>
      <InventoryForm label="Create branch" submitLabel="Create branch" disabled={inventoryLocked} onSubmit={data => {
        const name = text(data, "name"), timezone = text(data, "timezone");
        return name && timezone ? save("/branches", "POST", {name, timezone}, "Branch created.") : Promise.resolve(false);
      }}>
        <label>Branch name<input name="name" required maxLength={120}/></label>
        <label>Timezone (IANA)<input name="timezone" required maxLength={128} defaultValue={tenant.timezone} placeholder="Asia/Kolkata"/></label>
      </InventoryForm>
      {!branches.items.length && <p>No branches yet.</p>}
      <div className="sq-list">{branches.items.map(item => <InventoryItem key={item.id + ":" + item.version}
        item={item} disabled={inventoryLocked} save={save} onViewResources={() => selectResourceBranch(item.id, true)}/>)}</div>
      {branches.next_cursor && <button type="button" className="sq-outline" disabled={inventoryLocked}
        onClick={() => void loadBranches(branches.next_cursor)}>Load more branches</button>}

      <h3 tabIndex={-1} ref={resourceHeading} className={styles.resourceHeading}>Resources</h3>
      <label className={styles.resourceBranch}>Branch for resources<select ref={branchSelector} value={branchId} disabled={inventoryLocked} onChange={event => {
        selectResourceBranch(event.target.value, false);
      }}>
        <option value="">Choose a branch</option>
        {branches.items.map(item => <option key={item.id} value={item.id}>
          {item.name}{item.active ? "" : " (archived)"}
        </option>)}
      </select></label>
      {branch && resourceLoading && <p role="status" className={styles.resourceStatus}>Loading resources for {branch.name}.</p>}
      {branch && resourceFailed && <div>
        {!resourceLoading && <p role="alert" className={`sq-error ${styles.resourceStatus}`}>Could not load resources for {branch.name}.</p>}
        <button type="button" className="sq-outline" ref={resourceRetry} disabled={inventoryLocked} onClick={() => {
          restoreResourceFocus.current = true;
          void loadResources(branch.id);
        }}>Retry loading resources</button>
      </div>}
      {branch && !branch.active && <p>This branch is archived. Reactivate it before adding or reactivating resources.</p>}
      {branch && resources && <>
        {branch.active && <InventoryForm label="Create resource" submitLabel="Create resource" disabled={inventoryLocked} onSubmit={data => {
          const name = text(data, "name"), kind = text(data, "kind");
          return name && kind ? save("/resources", "POST", {branch_id: branch.id, name, kind}, "Resource created.") : Promise.resolve(false);
        }}>
          <label>Resource name<input name="name" required maxLength={120}/></label>
          <label>Resource type<input name="kind" required maxLength={60} placeholder="Room or equipment"/></label>
        </InventoryForm>}
        {!resources.items.length && <p>No resources in this branch.</p>}
        <div className="sq-list" ref={resourceList}>{resources.items.map(item => <InventoryItem key={item.id + ":" + item.version}
          item={item} branch={branch} disabled={inventoryLocked} save={save}/>)}</div>
        {resources.next_cursor && <button ref={moreResources} type="button" className="sq-outline"
          aria-disabled={inventoryLocked} onClick={() => {
            if (!inventoryLocked) void loadResources(branch.id, resources.next_cursor);
          }}>Load more resources</button>}
      </>}
    </>}
  </details>;
}

export function LocationsStudio(props: Props) {
  if (!["owner", "manager"].includes(props.tenant.role)) return null;
  return <Inventory key={props.tenant.id + ":" + props.session.session_id} {...props}/>;
}
