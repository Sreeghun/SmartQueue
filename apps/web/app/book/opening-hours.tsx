export type OpeningInterval={weekday:number;opens_at:string;closes_at:string};
export const weekdays=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
export function OpeningHours({hours,timezone}:{hours:OpeningInterval[]|undefined;timezone:string}){
  return <section className="sq-panel" aria-labelledby="public-opening-hours">
    <h2 id="public-opening-hours">Opening hours</h2>
    {hours?.length?<><p>Business-provided hours ({timezone}). Check availability for appointment times and holiday changes.</p>
      <dl className="sq-list">{hours.map(({weekday,opens_at,closes_at})=><div key={weekday}>
        <dt><strong>{weekdays[weekday]}</strong></dt><dd>{opens_at}–{closes_at}</dd>
      </div>)}</dl>
    </>:<p>This business hasn’t published opening hours. You can still check appointment availability.</p>}
  </section>;
}
