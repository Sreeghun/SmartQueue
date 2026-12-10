import {ArrowUpRight,CalendarCheck,Clock3,ShieldCheck} from "lucide-react";

export function BookingEditorial(){
  return <section className="sq-hero wf-editorial-hero" aria-labelledby="booking-hero-title">
    <div className="wf-editorial-intro">
      <p className="sq-kicker wf-ed-eyebrow">WINTERFELL <span/> APPOINTMENTS &amp; WALK-INS</p>
      <h1 id="booking-hero-title">Make time for<br/><em>what matters.</em></h1>
      <p>Find the right service, choose who you want to see, and know when your visit is likely to finish.</p>
      <div className="wf-editorial-hero-actions">
        <a className="sq-primary sq-hero-link" href="#discover">Find an appointment <ArrowUpRight aria-hidden="true" size={17}/></a>
        <a className="wf-editorial-text-link" href="#my-bookings">My bookings <span aria-hidden="true">↗</span></a>
      </div>
    </div>
    <div className="wf-editorial-object" aria-hidden="true">
      <svg className="wf-editorial-rings" width="450" height="400" viewBox="0 0 450 400" fill="none">
        <defs><linearGradient id="wf-rail" x1="22" y1="10" x2="431" y2="401" gradientUnits="userSpaceOnUse">
          <stop stopColor="#c3adef" stopOpacity=".35"/><stop offset=".52" stopColor="#e9d8b6" stopOpacity=".85"/>
          <stop offset="1" stopColor="#af86e9" stopOpacity=".2"/>
        </linearGradient></defs>
        <ellipse cx="225" cy="200" rx="190" ry="158" stroke="url(#wf-rail)" transform="rotate(-27 225 200)"/>
        <ellipse cx="225" cy="200" rx="204" ry="115" stroke="url(#wf-rail)" strokeOpacity=".85" transform="rotate(32 225 200)"/>
        <circle cx="341" cy="70" r="4" fill="#ede0c4"/><circle cx="96" cy="317" r="2.7" fill="#d4baf7"/>
        <path d="M225 27v13m0 320v13M52 200h12m322 0h12" stroke="url(#wf-rail)"/>
      </svg>
      <div className="wf-editorial-number">01 <span/> THE VISIT</div>
      <div className="wf-editorial-insignia">
        <svg width="63" height="57" viewBox="0 0 120 110" fill="none">
          <path d="M6 22 L32 89 L60 46 L88 89 L114 22 L91 22 L81 55 L60 15 L39 55 L29 22 Z" fill="currentColor"/>
        </svg>
        <div className="wf-editorial-object-rule"/>
        <p>Time, well spent.</p>
      </div>
      <div className="wf-editorial-edition"><span/> THE BOOKING STUDIO</div>
    </div>
  </section>;
}

export function BookingPromise(){
  const points=[
    {Icon:CalendarCheck,title:"Choose your visit",text:"See available times and professionals."},
    {Icon:Clock3,title:"Plan around it",text:"Review a finish estimate before booking."},
    {Icon:ShieldCheck,title:"Book with confidence",text:"See a confirmation only after a slot is secured."},
  ];
  return <div className="wf-promise-strip wf-editorial-promise">{points.map(({Icon,title,text})=>
    <div key={title}><Icon aria-hidden="true" size={18}/><span><strong>{title}</strong><small>{text}</small></span></div>)}</div>;
}
