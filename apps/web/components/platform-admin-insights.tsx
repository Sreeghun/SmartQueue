import { useId } from "react";
import styles from "./platform-admin-insights.module.css";

export type VerificationWorkload = {
  periodStart:string;
  asOf:string;
  completedInPeriod:number;
  medianTurnaroundSeconds:number|null;
  pendingAsOfEnd:number;
  oldestPendingSeconds:number|null;
};

export type PlatformAdminOverview = {
  registeredBusinesses: number;
  verification: {verified:number;pending:number;rejected:number;notSubmitted:number};
  registrationTrend: readonly {day:string;count:number}[];
  subscriptions?: {active:number;grace:number;expired:number}|null;
  verificationWorkload?: VerificationWorkload|null;
};

const statuses = [
  {key:"verified", label:"Verified", color:"#e9cb97"},
  {key:"pending", label:"Awaiting verification", color:"#b398e9"},
  {key:"rejected", label:"Verification rejected", color:"#f0a6a5"},
  {key:"notSubmitted", label:"Not submitted", color:"#756886"},
] as const;

const subscriptionStatuses = [
  {key:"active",label:"Active",color:"#e9cb97"},
  {key:"grace",label:"In grace period",color:"#b398e9"},
  {key:"expired",label:"Expired",color:"#f0a6a5"},
] as const;
export type RegistrationRange=7|30|90;
const registrationRanges=[7,30,90] as const;
const utcDayMs=86_400_000;

type Segment={key:string;label:string;color:string;value:number};

const number = new Intl.NumberFormat("en-IN");
const shortDate = new Intl.DateTimeFormat("en-IN", {day:"numeric", month:"short",timeZone:"UTC"});
const exactDate = new Intl.DateTimeFormat("en-IN", {day:"numeric", month:"long",year:"numeric",timeZone:"UTC"});
const count = (value:unknown):value is number => typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const validDay = (value:unknown):value is string => typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

function checkedOverview(overview:PlatformAdminOverview|null){
  if(!overview||!count(overview.registeredBusinesses)||!overview.verification||!Array.isArray(overview.registrationTrend)
    ||overview.registrationTrend.length>90)return null;
  const values=statuses.map(status=>overview.verification[status.key]);
  if(!values.every(count)||values.reduce((sum,value)=>sum+value,0)!==overview.registeredBusinesses)return null;
  const observed=new Set<string>();
  for(const point of overview.registrationTrend){
    if(!point||!validDay(point.day)||!count(point.count)||observed.has(point.day))return null;
    observed.add(point.day);
  }
  const trend=[...overview.registrationTrend].sort((a,b)=>a.day.localeCompare(b.day));
  const registrationTotal=trend.reduce((sum,point)=>sum+point.count,0);
  if(!Number.isSafeInteger(registrationTotal))return null;
  const subscriptionSnapshot=overview.subscriptions;
  const subscriptionSegments=subscriptionSnapshot
    ?subscriptionStatuses.map(status=>({...status,value:subscriptionSnapshot[status.key]})):null;
  const subscriptions=subscriptionSegments?.every(segment=>count(segment.value))&&
    Number.isSafeInteger(subscriptionSegments.reduce((sum,segment)=>sum+segment.value,0))
    ?subscriptionSegments:null;
  return {overview,trend,subscriptions};
}

// The latest UTC bucket may still be in progress. Compare only earlier full
// calendar days, and don't substitute zero for any missing day.
function RegistrationComparison({points,range}:{points:PlatformAdminOverview["registrationTrend"];range:RegistrationRange}){
  const latest=points.at(-1);
  if(!latest)return null;
  const end=Date.parse(latest.day)-utcDayMs;
  const buckets=new Map(points.map(point=>[Date.parse(point.day),point.count]));
  const sum=(through:number)=>{
    let total=0;
    for(let i=0;i<range;i++){
      const value=buckets.get(through-i*utcDayMs);
      if(value===undefined)return null;
      total+=value;
    }
    return total;
  };
  const previousEnd=end-range*utcDayMs;
  const recent=sum(end), prior=sum(previousEnd);
  const period=(through:number)=>{
    const from=through-(range-1)*utcDayMs;
    const sameYear=new Date(from).getUTCFullYear()===new Date(through).getUTCFullYear();
    return `${(sameYear?shortDate:exactDate).format(from)} to ${exactDate.format(through)}`;
  };
  const delta=recent===null||prior===null?null:recent-prior;
  return <div className={styles.comparison} aria-live="polite" aria-atomic="true">
    <p className={styles.kicker}>Period comparison</p>
    <p className={styles.period}>UTC. Excludes the latest reported day, which may be partial.</p>
    {range===90
      ?<p className={styles.muted}>This overview reports up to 90 days. Choose 7 or 30 days to compare two complete periods when data is available.</p>
      :<>
        {(recent!==null||prior!==null)&&<dl>
          <div><dt>Most recent full period <small>{period(end)}</small></dt><dd>{recent===null?"Incomplete":number.format(recent)}</dd></div>
          <div><dt>Previous full period <small>{period(previousEnd)}</small></dt><dd>{prior===null?"Incomplete":number.format(prior)}</dd></div>
        </dl>}
        <p className={styles.muted}>{delta===null
          ?`Not enough daily data to compare two complete ${range}-day periods.`
          :delta===0?"No change in registrations.":`${number.format(Math.abs(delta))} ${delta>0?"more":"fewer"} ${Math.abs(delta)===1?"registration":"registrations"} than the previous period.`}</p>
      </>}
  </div>;
}

function RegistrationTrend({points,total,range}:{points:PlatformAdminOverview["registrationTrend"];total:number;range:RegistrationRange}){
  const gradient=useId();
  if(!points.length)return <p className={styles.muted}>Daily registration data is not available for this overview.</p>;
  const first=points[0].day, last=points[points.length-1].day;
  const lastAt=Date.parse(last), span=(range-1)*utcDayMs;
  const firstAt=lastAt-span, missing=range-points.length;
  const largest=Math.max(1,...points.map(point=>point.count));
  const runs:{x:number;y:number;at:number}[][]=[];
  for(const point of points){
    const at=Date.parse(point.day);
    const position={at,x:12+288*(at-firstAt)/span,y:100-80*point.count/largest};
    const previous=runs.at(-1);
    if(previous&&at-previous[previous.length-1].at===utcDayMs)previous.push(position);
    else runs.push([position]);
  }
  return <>
    <p className={styles.muted}>{number.format(total)} {total===1?"registration":"registrations"} across {number.format(points.length)} reported {points.length===1?"day":"days"}.</p>
    {missing>0&&<p className={styles.muted}>{number.format(missing)} {missing===1?"day has":"days have"} no reported data. Missing days are not counted as zero.</p>}
    {total===0&&<p className={styles.empty}>No registrations on the reported dates.</p>}
      <svg className={styles.trend} viewBox="0 0 312 112" aria-hidden="true" focusable="false">
        <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="#e9cb97" stopOpacity=".26"/><stop offset="1" stopColor="#e9cb97" stopOpacity="0"/>
        </linearGradient></defs>
        {[20,46,73,100].map(y=><path key={y} d={`M 12 ${y} H 300`} stroke="#665677" strokeWidth=".8"/>)}
        {runs.map(run=>{
          const start=run[0], end=run[run.length-1];
          if(run.length===1)return <circle key={start.at} cx={start.x} cy={start.y} r="3.5" fill="#efd4a4"/>;
          const line=run.map(({x,y},index)=>`${index?"L":"M"} ${x} ${y}`).join(" ");
          return <g key={start.at}>
            <path d={`${line} L ${end.x} 100 L ${start.x} 100 Z`} fill={`url(#${gradient})`}/>
            <path d={line} fill="none" stroke="#efd4a4" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/>
            <circle cx={end.x} cy={end.y} r="3.5" fill="#efd4a4"/>
          </g>;
        })}
      </svg>
    <p className={styles.period}>{first===last?exactDate.format(Date.parse(first)):
      `${shortDate.format(Date.parse(first))} to ${exactDate.format(Date.parse(last))}`}</p>
    <details className={styles.table}>
      <summary>View daily registration counts</summary>
      <dl>{points.map(point=><div key={point.day}>
        <dt><time dateTime={point.day}>{exactDate.format(Date.parse(point.day))}</time></dt>
        <dd>{number.format(point.count)}</dd>
      </div>)}</dl>
    </details>
  </>;
}

function StatusBreakdown({values,empty}:{values:readonly Segment[];empty:string}){
  const total=values.reduce((sum,segment)=>sum+segment.value,0);
  const fraction=(value:number)=>total?value*100/total:0;
  const segments=values.map((status,index)=>({
    ...status,
    share:fraction(status.value),
    offset:fraction(values.slice(0,index).reduce((sum,segment)=>sum+segment.value,0)),
  }));
  return <>
    {total===0?<p className={styles.empty}>{empty}</p>:
      <div className={styles.donut} aria-hidden="true">
        <svg viewBox="0 0 128 128" focusable="false">
          <circle cx="64" cy="64" r="50" fill="none" stroke="#413452" strokeWidth="14"/>
          {segments.filter(segment=>segment.share>0).map(segment=><circle key={segment.key}
            cx="64" cy="64" r="50" fill="none" stroke={segment.color} strokeWidth="14" pathLength="100"
            strokeDasharray={`${segment.share} ${100-segment.share}`} strokeDashoffset={-segment.offset}
            transform="rotate(-90 64 64)"/>)}
        </svg>
        <span className={styles.donutTotal}><strong>{number.format(total)}</strong> total</span>
      </div>}
    <ul className={styles.legend}>
      {segments.map(segment=><li key={segment.key}>
        <svg aria-hidden="true" focusable="false" width="10" height="10"><circle cx="5" cy="5" r="4" fill={segment.color}/></svg>
        <span>{segment.label}</span><strong>{number.format(segment.value)}</strong>
      </li>)}
    </ul>
  </>;
}

const utcDateTime=new Intl.DateTimeFormat("en-GB",{
  day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZone:"UTC",
});

function duration(seconds:number){
  if(seconds===0)return "0 seconds";
  if(seconds<1)return "Less than 1 second";
  const whole=Math.floor(seconds);
  const parts=[
    {amount:Math.floor(whole/86400),unit:"day"},
    {amount:Math.floor(whole%86400/3600),unit:"hour"},
    {amount:Math.floor(whole%3600/60),unit:"minute"},
    {amount:whole%60,unit:"second"},
  ].filter(part=>part.amount>0);
  return parts.map(({amount,unit})=>`${number.format(amount)} ${unit}${amount===1?"":"s"}`).join(", ");
}

function Workload({value}:{value:VerificationWorkload|null}){
  return <section className={`${styles.card} ${styles.workload}`} aria-label="Verification workload">
    <h3>Verification workload</h3>
    {!value?<p className={styles.muted}>Verification workload is unavailable.</p>:<>
      <p className={styles.period}>Reporting period (UTC): <time dateTime={value.periodStart}>{utcDateTime.format(Date.parse(value.periodStart))}</time>
        {" to "}<time dateTime={value.asOf}>{utcDateTime.format(Date.parse(value.asOf))}</time>.</p>
      <dl className={`${styles.metrics} ${styles.workloadMetrics}`}>
        <div><dt>Completed in period</dt><dd>{number.format(value.completedInPeriod)}</dd></div>
        <div><dt>Median review turnaround</dt><dd>{value.medianTurnaroundSeconds===null?"No completed reviews":duration(value.medianTurnaroundSeconds)}</dd></div>
        <div><dt>Pending at period end</dt><dd>{number.format(value.pendingAsOfEnd)}</dd></div>
        <div><dt>Oldest pending review</dt><dd>{value.oldestPendingSeconds===null?"No pending reviews":duration(value.oldestPendingSeconds)}</dd></div>
      </dl>
      <p className={styles.muted}>Turnaround measures completed reviews. Oldest pending shows how long the longest-waiting open review had been waiting at period end.</p>
    </>}
  </section>;
}

export function PlatformAdminInsights({overview,registrationRange,onRegistrationRangeChange}:{
  overview:PlatformAdminOverview|null;
  registrationRange:RegistrationRange;
  onRegistrationRangeChange:(range:RegistrationRange)=>void;
}){
  const heading=useId();
  const data=checkedOverview(overview);
  const lastReportedDay=data?.trend.at(-1)?.day;
  const registrationCutoff=lastReportedDay
    ?Date.parse(lastReportedDay)-(registrationRange-1)*utcDayMs
    :null;
  const registrationPoints=registrationCutoff===null?[]:
    (data?.trend??[]).filter(point=>Date.parse(point.day)>=registrationCutoff);
  const registrationsInRange=registrationPoints.reduce((sum,point)=>sum+point.count,0);
  return <section className={styles.insights} aria-labelledby={heading}>
    <header className={styles.header}>
      <p className={styles.kicker}>Platform overview</p>
      <h2 id={heading}>Business insights</h2>
      <p className={styles.muted}>Verify registrations and business approval separately from subscriptions. No payment amounts are shown.</p>
    </header>
    {!data?<p className={styles.empty} role="status">Business insights are unavailable. No figures are shown.</p>:<>
      <dl className={styles.metrics}>
        <div><dt>Registered businesses</dt><dd>{number.format(data.overview.registeredBusinesses)}</dd></div>
        <div><dt>Verified businesses</dt><dd>{number.format(data.overview.verification.verified)}</dd></div>
        <div><dt>Awaiting verification</dt><dd>{number.format(data.overview.verification.pending)}</dd></div>
      </dl>
      <Workload value={data.overview.verificationWorkload??null}/>
      <div className={styles.charts}>
        <section className={styles.card} aria-label="Registration trend">
          <h3>Registration trend</h3>
          {lastReportedDay&&<>
            <div role="group" aria-label="Registration trend period" className={styles.rangeOptions}>
              {registrationRanges.map(range=><button key={range} type="button" aria-pressed={registrationRange===range}
                onClick={()=>onRegistrationRangeChange(range)}>Last {range} days</button>)}
            </div>
            <p className={styles.period}>Calendar days ending on the latest reported date (UTC).</p>
          </>}
          <RegistrationTrend points={registrationPoints} total={registrationsInRange} range={registrationRange}/>
          <RegistrationComparison points={data.trend} range={registrationRange}/>
        </section>
        <section className={styles.card} aria-label="Verification breakdown">
          <h3>Verification breakdown</h3>
          <StatusBreakdown values={statuses.map(status=>({...status,value:data.overview.verification[status.key]}))}
            empty="No registered businesses to break down."/>
        </section>
        {data.subscriptions&&<section className={styles.card} aria-label="Subscription breakdown">
          <h3>Subscription breakdown</h3>
          <StatusBreakdown values={data.subscriptions} empty="No subscriptions are shown in this overview."/>
        </section>}
      </div>
    </>}
  </section>;
}
