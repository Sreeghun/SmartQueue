import {expect, test} from '@playwright/test';

const endpoint='/schedule/reschedule-proposals';
const isMutation=(req)=>req.method()==='POST'&&new URL(req.url()).pathname.includes(endpoint+'/');

function fixture(name, number, day, session) {
  const oldSlot={id:`original-${number}`,tenant_id:'proposal-tenant',service_id:`service-${number}`,
    business:'Proposal demo studio',category:'salon',timezone:'UTC',professional:'Maple Stylist',
    specialty:'Hair',service:name,duration_min:30,buffer_min:0,allocation:'appointment',
    published:true,available:false,starts_at:day+'T10:00:00Z',ends_at:day+'T10:30:00Z',
    estimated_start:day+'T10:00:00Z',estimated_finish:day+'T10:30:00Z',upper_finish:day+'T10:30:00Z'};
  const replacement={...oldSlot,id:`next-${number}`,available:true,
    starts_at:day+'T11:00:00Z',ends_at:day+'T11:30:00Z',estimated_start:day+'T11:00:00Z',
    estimated_finish:day+'T11:30:00Z',upper_finish:day+'T11:30:00Z'};
  const booking={id:`booking-${number}`,token_number:number,slot:oldSlot,source:'self',
    status:'confirmed',deadline:null,risk:'none',version:1};
  const proposal={id:`proposal-${number}`,booking_id:booking.id,current:oldSlot,replacement,
    expires_at:session.expires_at,status:'pending'};
  return {booking,proposal};
}

test('customer keeps the original booking when declining and moves only after explicit acceptance',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const session={session_id:'proposal-session',user_id:'proposal-user',
    expires_at:new Date(Date.now()+1800000).toISOString(),can_use_operations:false,can_use_queue:false};
  const trim=fixture('Trim consultation',31,day,session);
  const colour=fixture('Colour consultation',32,day,session);
  const moved={...colour.booking,id:'booking-39',token_number:39,slot:colour.proposal.replacement};
  const mutations=[];
  let declined=false,accepted=false,acceptRequests=0;
  page.on('request',req=>{
    if(isMutation(req))mutations.push({path:new URL(req.url()).pathname.replace('/api/v1',''),
      data:req.postDataJSON(),key:req.headers()['idempotency-key'],session:req.headers()['x-winterfell-session']});
  });

  await page.route('**/api/v1/**', route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/schedule/catalog')return route.fulfill({json:[]});
    if(path==='/schedule/bookings')return route.fulfill({json:[trim.booking,accepted?moved:colour.booking]});
    if(path===endpoint)return route.fulfill({json:[
      {...trim.proposal,status:declined?'declined':'pending'},
      {...colour.proposal,status:accepted?'accepted':'pending'},
    ]});
    if(path===endpoint+'/'+trim.proposal.id+'/decline'&&req.method()==='POST'){
      declined=true;
      return route.fulfill({json:{...trim.proposal,status:'declined'}});
    }
    if(path===endpoint+'/'+colour.proposal.id+'/accept'&&req.method()==='POST'){
      if(++acceptRequests===1)return route.fulfill({status:503,json:{code:'TEMPORARY_UNAVAILABLE',message:'Temporary issue.'}});
      accepted=true;
      return route.fulfill({status:201,json:moved});
    }
    if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
    return route.fulfill({status:404,json:{}});
  });

  await page.goto('/book');
  const proposals=page.getByRole('region',{name:'Proposed appointment changes'});
  await expect(proposals).toBeVisible();
  await expect(proposals.getByText('Your current appointment stays booked unless you accept a new time.',{exact:true})).toBeVisible();
  const trimRow=proposals.getByRole('article').filter({hasText:'Trim consultation'}).filter({
    has:page.getByRole('button',{name:'Review proposed time',exact:true}),
  });
  await trimRow.getByRole('button',{name:'Decline and keep current appointment',exact:true}).click();
  await expect(page.getByText('Proposal declined. Your current appointment stays booked.',{exact:true})).toBeVisible();
  await expect(page.locator('#my-bookings').getByText('WF-0031',{exact:true})).toBeVisible();
  expect(mutations).toEqual([expect.objectContaining({path:endpoint+'/proposal-31/decline',data:{},session:session.session_id})]);

  const colourRow=proposals.getByRole('article').filter({hasText:'Colour consultation'}).filter({
    has:page.getByRole('button',{name:'Review proposed time',exact:true}),
  });
  await expect(colourRow.getByText(/^Current:/)).toBeVisible();
  await expect(colourRow.getByText(/^Proposed:/)).toBeVisible();
  await expect(colourRow.getByText(/The new time is not held/)).toBeVisible();
  await expect(proposals.getByRole('button',{name:'Accept new time',exact:true})).toHaveCount(0);
  await colourRow.getByRole('button',{name:'Review proposed time',exact:true}).click();
  expect(mutations).toHaveLength(1);
  await expect(page.locator('#my-bookings').getByText('WF-0032',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Accept new time',exact:true}).click();
  await expect(proposals.getByRole('alert')).toHaveText('The change isn’t confirmed. Retrying sends the same decision.');
  await expect(page.locator('#my-bookings').getByText('WF-0032',{exact:true})).toBeVisible();
  await expect(page.locator('#my-bookings').getByText('WF-0039',{exact:true})).toHaveCount(0);
  await expect(proposals.getByText('Appointment changed. Your new reference is WF-0039.',{exact:true})).toHaveCount(0);
  await proposals.getByRole('button',{name:'Retry change',exact:true}).click();
  await expect(proposals.getByText('Appointment changed. Your new reference is WF-0039.',{exact:true})).toBeVisible();
  await expect(page.locator('#my-bookings').getByText('WF-0039',{exact:true})).toBeVisible();
  await expect(page.locator('#my-bookings').getByText('WF-0032',{exact:true})).toHaveCount(0);
  expect(mutations).toHaveLength(3);
  expect(mutations[2]).toEqual(mutations[1]);
  expect(mutations[1]).toMatchObject({path:endpoint+'/proposal-32/accept',data:{accept_risk:false},
    key:expect.any(String),session:session.session_id});
});

for (const [width,height,zoom] of [[320,710,200],[390,844,175],[768,820,175],[1280,900,150]]) {
  test(`customer can leave proposed-time review without a decision at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:'reduce'});
    const now=new Date('2026-12-10T10:00:00Z');
    await page.clock.setFixedTime(now);
    const day='2026-12-12',session={session_id:'proposal-review',user_id:'fixture-user',
      expires_at:'2026-12-13T00:00:00Z',can_use_operations:false,can_use_queue:false};
    const {booking,proposal}=fixture('Extended appointment and follow-up consultation',42,day,session);
    booking.deadline=day+'T11:15:00Z';
    proposal.replacement.branch_name='Central Business Park and East Consultation Centre';
    const writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET') {
        writes.push(path);
        return route.fulfill({status:405,json:{}});
      }
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/schedule/bookings')return route.fulfill({json:[booking]});
      if(path===endpoint)return route.fulfill({json:[proposal]});
      if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto('/book');
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    const region=page.getByRole('region',{name:'Proposed appointment changes'});
    const review=region.getByRole('button',{name:'Review proposed time',exact:true});
    const back=region.getByRole('button',{name:'Back without deciding',exact:true});
    const accept=region.getByRole('button',{name:'Accept new time',exact:true});
    const risk=region.getByRole('checkbox',{name:/may finish after my deadline/});
    await review.press('Enter');
    await expect(back).toBeFocused();
    await expect(back).toHaveAttribute('aria-expanded','true');
    await expect(accept).toBeDisabled();
    await risk.check();
    await expect(accept).toBeEnabled();
    await back.press('Enter');
    await expect(review).toBeFocused();
    await expect(review).toHaveAttribute('aria-expanded','false');
    await expect(accept).toHaveCount(0);
    await review.press('Enter');
    await expect(back).toBeFocused();
    await expect(risk).not.toBeChecked();
    await expect(accept).toBeDisabled();
    for (const control of [back,region.getByRole('button',{name:'Decline and keep current appointment'})]) {
      await control.scrollIntoViewIfNeeded();
      expect(await control.evaluate(node=>{
        const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(hit);
      })).toBe(true);
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.locator('#my-bookings').getByText('WF-0042',{exact:true})).toBeVisible();
    expect(writes).toEqual([]);
  });
}

for (const [width,zoom,ambiguous] of [[320,200,'wrong-receipt'],[390,175,'network']]) {
  test(`check an ambiguous decline without resending it at ${width}px`,async({page},testInfo)=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    const now=new Date('2026-12-10T10:00:00Z');
    await page.clock.setFixedTime(now);
    const session={session_id:'decline-recovery',user_id:'fixture-user',
      expires_at:'2026-12-13T00:00:00Z',can_use_operations:false,can_use_queue:false};
    const {booking,proposal}=fixture('Extended appointment and follow-up consultation',42,'2026-12-12',session);
    const other=fixture('Another studio appointment',43,'2026-12-12',session);
    const writes=[];
    let recoveryReads=0;
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path===endpoint+'/'+proposal.id+'/decline'&&req.method()==='POST'){
        writes.push(path);
        return ambiguous==='network'?route.abort('failed'):
          route.fulfill({json:{...proposal,booking_id:'wrong-booking',status:'declined'}});
      }
      if(req.method()!=='GET'){writes.push(path);return route.fulfill({status:405,json:{}});}
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/schedule/bookings')return route.fulfill({json:[booking,other.booking]});
      if(path===endpoint){
        if(!writes.length)return route.fulfill({json:[proposal,other.proposal]});
        if(++recoveryReads===1)return route.fulfill({json:[{...proposal,booking_id:'wrong-booking',status:'declined'},other.proposal]});
        return route.fulfill({json:[{...proposal,status:'declined'},other.proposal]});
      }
      if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto('/book');
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    const region=page.getByRole('region',{name:'Proposed appointment changes'});
    const feedback=region.getByRole('group',{name:'Proposal decision result'});
    const affected=region.getByRole('article').filter({hasText:'Extended appointment'});
    const unaffected=region.getByRole('article').filter({hasText:'Another studio appointment'});
    const decline=affected.getByRole('button',{name:'Decline and keep current appointment'});
    const check=region.getByRole('button',{name:'Check decline status'});
    await decline.press('Enter');
    await expect(feedback).toBeFocused();
    await expect(feedback.getByRole('alert')).toContainText('did not confirm the decline');
    await expect(affected.getByText('Decision unconfirmed',{exact:true})).toBeVisible();
    await expect(unaffected.getByText('Awaiting your decision',{exact:true})).toBeVisible();
    await expect(decline).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(check).toBeFocused();
    await check.scrollIntoViewIfNeeded();
    expect(await check.evaluate(node=>{
      const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(hit);
    })).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({path:testInfo.outputPath('decline-recovery.png')});
    await page.keyboard.press('Enter');
    await expect(feedback.getByRole('alert')).toContainText('still unverified');
    await expect(feedback.getByRole('status')).toHaveCount(0);
    await expect(feedback).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(check).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(feedback.getByRole('status')).toContainText('Your current appointment stays booked.');
    await expect(feedback).toBeFocused();
    await expect(affected.getByText('Declined',{exact:true})).toBeVisible();
    await expect(unaffected.getByText('Awaiting your decision',{exact:true})).toBeVisible();
    await expect(page.locator('#my-bookings').getByText('WF-0042',{exact:true})).toBeVisible();
    expect(writes).toEqual([endpoint+'/'+proposal.id+'/decline']);
  });
}

for (const [width,zoom,moveFocus] of [[320,200,false],[390,175,true]]) {
  test(`acceptance feedback is reachable without stealing focus at ${width}px`,async({page},testInfo)=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2026-12-10T10:00:00Z'));
    const session={session_id:'acceptance-recovery',user_id:'fixture-user',
      expires_at:'2026-12-13T00:00:00Z',can_use_operations:false,can_use_queue:false};
    const {booking,proposal}=fixture('Extended appointment and follow-up consultation',42,'2026-12-12',session);
    const moved={...booking,id:'booking-43',token_number:43,slot:proposal.replacement};
    const keys=[];
    let accepted=false,resume;
    const unblock=new Promise(resolve=>{resume=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path===endpoint+'/'+proposal.id+'/accept'&&req.method()==='POST'){
        keys.push(req.headers()['idempotency-key']);
        if(keys.length===1)return route.fulfill({status:201,json:{...moved,slot:{
          ...moved.slot,...(moveFocus?{tenant_id:'another-tenant'}:{starts_at:'2026-12-12T12:00:00Z'}),
        }}});
        await unblock;
        accepted=true;
        return route.fulfill({status:201,json:moved});
      }
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/schedule/bookings')return route.fulfill({json:[accepted?moved:booking]});
      if(path===endpoint)return route.fulfill({json:[{...proposal,status:accepted?'accepted':'pending'}]});
      if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto('/book');
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    const region=page.getByRole('region',{name:'Proposed appointment changes'});
    const feedback=region.getByRole('group',{name:'Proposal decision result'});
    const check=feedback.getByRole('button',{name:'Retry change'});
    await region.getByRole('button',{name:'Review proposed time'}).press('Enter');
    expect(keys).toEqual([]);
    await region.getByRole('button',{name:'Accept new time'}).press('Enter');
    await expect(feedback).toBeFocused();
    await expect(feedback).toHaveAccessibleDescription(/change isn’t confirmed/);
    await page.keyboard.press('Tab');
    await expect(check).toBeFocused();
    await check.scrollIntoViewIfNeeded();
    expect(await check.evaluate(node=>{
      const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(hit);
    })).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.locator('#my-bookings').getByText('WF-0042',{exact:true})).toBeVisible();
    await expect(page.locator('#my-bookings').getByText('WF-0043',{exact:true})).toHaveCount(0);
    expect(keys).toHaveLength(1);
    const card=await region.getByRole('article').boundingBox();
    const control=await check.boundingBox();
    expect(card.y-(control.y+control.height)).toBeGreaterThanOrEqual(12);
    await page.screenshot({path:testInfo.outputPath('acceptance-recovery.png')});
    await page.keyboard.press('Enter');
    await expect.poll(()=>keys.length).toBe(2);
    const myAppointments=page.getByRole('heading',{name:'My bookings',exact:true});
    if(moveFocus)await myAppointments.focus();
    resume();
    await expect(feedback).toHaveAccessibleDescription(/Appointment changed. Your new reference is WF-0043/);
    await expect(moveFocus?myAppointments:feedback).toBeFocused();
    await expect(page.locator('#my-bookings').getByText('WF-0043',{exact:true})).toBeVisible();
    expect(keys).toEqual([expect.any(String),keys[0]]);
  });
}

for (const [width,zoom,focusTarget] of [[320,200,'consent'],[390,175,'accept']]) {
  test(`failed background proposal refresh preserves read-only details and recovers ${focusTarget} focus at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install({time:new Date('2030-01-07T10:00:00Z')});
    const day='2030-01-08',session={session_id:'proposal-refresh',user_id:'fixture-user',
      expires_at:'2030-01-09T00:00:00Z',can_use_operations:false,can_use_queue:false};
    const {booking,proposal}=fixture('Extended appointment and follow-up consultation',42,day,session);
    booking.deadline=day+'T11:15:00Z';
    proposal.replacement.branch_name='Central Business Park and East Consultation Centre';
    const writes=[],reads=[];
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET'){
        writes.push(path);
        return route.fulfill({status:405,json:{}});
      }
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/schedule/bookings')return route.fulfill({json:[booking]});
      if(path===endpoint){
        reads.push(req.headers()['x-winterfell-session']);
        if(reads.length===2){
          await held;
          return route.fulfill({status:503,json:{message:'Temporary fixture outage'}});
        }
        return route.fulfill({json:[proposal]});
      }
      if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    try{
      await page.goto('/book');
      await page.evaluate(zoom=>document.documentElement.style.setProperty('font-size',zoom+'%','important'),zoom);
      const region=page.getByRole('region',{name:'Proposed appointment changes'});
      const review=region.getByRole('button',{name:'Review proposed time',exact:true});
      const refresh=region.getByRole('button',{name:'Refresh proposed changes',exact:true});
      const accept=region.getByRole('button',{name:'Accept new time',exact:true});
      const decline=region.getByRole('button',{name:'Decline and keep current appointment',exact:true});
      const risk=region.getByRole('checkbox',{name:/may finish after my deadline/});
      await review.press('Enter');
      await risk.press('Space');
      await expect(accept).toBeEnabled();
      if(focusTarget==='accept'){await page.keyboard.press('Tab');await page.keyboard.press('Tab');}
      const focused=focusTarget==='accept'?accept:risk;
      await expect(focused).toBeFocused();
      await page.clock.fastForward(20_000);
      await expect.poll(()=>reads.length).toBe(2);
      await expect(focused).toBeFocused();
      release();
      await expect(region.getByRole('alert')).toContainText('Refresh proposed changes to review current options.');
      await expect(refresh).toBeFocused();
      await expect(region.getByText(/^Current:/)).toBeVisible();
      await expect(region.getByText(/^Proposed:/)).toBeVisible();
      await expect(review).toBeDisabled();
      await expect(decline).toBeDisabled();
      await expect(accept).toHaveCount(0);
      await expect(risk).toHaveCount(0);
      await expect(page.locator('#my-bookings').getByText('WF-0042',{exact:true})).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(review).toBeEnabled();
      await expect(refresh).toBeFocused();
      await review.press('Enter');
      await expect(risk).not.toBeChecked();
      await expect(accept).toBeDisabled();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(reads).toEqual(Array(3).fill(session.session_id));
      expect(writes).toEqual([]);
    }finally{release();}
  });
}
