"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Service, Session } from "../../lib/schedule-api";
import { listedPrice, parseRupees } from "../../lib/service-price";

type Props = {
  session: Session; tenant: string; services: Service[];
  onChanged: () => void; onExpired: (sessionRef: string) => void;
};

function PriceForm({session,tenant,service,onChanged,onExpired}:
  Omit<Props,"services"> & {service:Service & {price_version:number}}) {
  const [text,setText]=useState(service.price_minor==null?"":String(service.price_minor/100));
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [refreshOnly,setRefreshOnly]=useState(false);
  const saving=useRef(false);

  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(saving.current||refreshOnly) return;
    const parsed=parseRupees(text);
    if(parsed===undefined){setError("Enter a price in rupees, with up to two decimal places, or leave it blank.");return;}
    if(parsed===(service.price_minor??null))return;
    saving.current=true;setBusy(true);setError("");
    try {
      await request<Service>(apiBase,"/services/"+encodeURIComponent(service.id)+"/price",{
        method:"PATCH",tenant,sessionRef:session.session_id,
        body:{price_minor:parsed,expected_version:service.price_version},
      });
      // A refreshed version remounts the editor. Do not retry the old write if refresh fails.
      setRefreshOnly(true);
      onChanged();
    } catch(cause) {
      if(cause instanceof ApiFailure&&cause.status===401){onExpired(session.session_id);return;}
      if(cause instanceof ApiFailure&&cause.code==="STALE_VERSION"){
        setRefreshOnly(true);onChanged();
        setError("Another staff member changed this price. Refresh services before editing again.");
      } else setError(cause instanceof Error?cause.message:"The listed price could not be saved.");
    } finally {saving.current=false;setBusy(false);}
  }

  return <form className="sq-form" onSubmit={e=>void save(e)} aria-label={service.name+" listed price"}>
    <p><strong>{service.name}</strong> · {listedPrice(service.price_minor)??"No price listed"}</p>
    <label>Listed price for {service.name} (₹)
      <input inputMode="decimal" maxLength={10} value={text} disabled={busy||refreshOnly}
        onChange={e=>{setText(e.target.value);setError("");}}/>
    </label>
    <div className="sq-actions">
      <button className="sq-primary" type="submit" disabled={busy||refreshOnly}>Save listed price</button>
      {refreshOnly&&<button className="sq-outline" type="button" onClick={onChanged}>Refresh services</button>}
    </div>
    {error&&<p className="sq-error" role="alert">{error}</p>}
  </form>;
}

export function ServicePrices({services,...props}:Props) {
  const editable=services.filter((s):s is Service & {price_version:number}=>
    s.active&&typeof s.price_version==="number");
  return <section className="sq-card" aria-label="Service prices">
    <h2>Service prices</h2>
    <p>Publish an informational price for appointment discovery. Leave it blank to remove the listing. This does not collect payment.</p>
    {editable.length===0&&<p>No services are available for price editing.</p>}
    {editable.map(service=><PriceForm key={service.id+":"+service.price_version} service={service} {...props}/>)}
  </section>;
}
