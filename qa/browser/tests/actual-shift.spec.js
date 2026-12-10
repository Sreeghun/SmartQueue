import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Opt-in only. Browser fetches are relayed to the locally started test API;
// neither the server responses nor database writes are mocked.
const backend = 'http://127.0.0.1:8188/api/v1';
const web = { Origin:'https://winterfell.test', 'X-Winterfell-Web':'1' };
const otp = '640625';

const ticketScenario=process.env.SMARTQUEUE_TICKET_PREVIEW==='1';
const closeScenario=process.env.SMARTQUEUE_CLOSE_MISSED==='1';
const cancelHistoryScenario=process.env.SMARTQUEUE_CLOSED_TICKET_HISTORY==='1';
const cancelScenario=cancelHistoryScenario||process.env.SMARTQUEUE_CANCEL_WAITING==='1';
const reviewLayout=cancelScenario&&process.env.SMARTQUEUE_QUEUE_REVIEW_LAYOUT==='1';
test.use({trace:'off', screenshot:'off', video:'off'});
test(cancelHistoryScenario?'real API shift: cancelled ticket appears in scoped staff history':
  ticketScenario?'real ticket preview: shows an existing walk-in ticket without printing':
  cancelScenario?'real API shift: cancelling a waiting ticket requires deliberate confirmation':
  closeScenario?'real API shift: receptionist closes a missed ticket and its public QR updates':
  'real API shift: browser marks a missed call and rejoins the original token', async ({ page, playwright, browser }, testInfo) => {
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT !== '1', 'Requires the isolated loopback test API.');
  const visibleDemo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(visibleDemo?120000:60000);
  const api = await playwright.request.newContext();
  let publicContext;
  async function call(path, method='GET', headers={}, data, expected=200) {
    const result = await api.fetch(backend+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0});
    expect(result.status(),method+' '+path).toBe(expected);
    return result.json();
  }
  const post = (path, headers, data) => call(path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
  async function register(prefix, browser=false, inviteIdentity) {
    const identity=inviteIdentity??{channel:'email',identifier:prefix+'+'+randomUUID()+'@example.com'};
    const challenge=await call('/auth/register','POST',{},identity,202);
    const proof={challenge_id:challenge.challenge_id,code:otp};
    if(browser){
      // A second login must not replace the first actor in the API cookie jar.
      const login=await playwright.request.newContext();
      try{
        const verified=await login.post(backend+'/auth/web/verify-otp',{headers:web,data:proof,maxRedirects:0});
        expect(verified.status()).toBe(200);
        const session=await verified.json();
        const cookie=verified.headers()['set-cookie']?.split(';',1)[0];
        expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);
        return {id:session.user_id,cookie,headers:{...web,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
      }finally{await login.dispose();}
    }
    const session=await call('/auth/verify-otp','POST',{},proof);
    return {id:session.user_id,headers:{Authorization:'Bearer '+session.access_token}};
  }
  try {
    const account=await register('qa-owner',true);
    const customer=await register('qa-customer');
    const now=new Date();
    const tenant=await post('/tenants',account.headers,{name:'Maple Studio (test shift)',
      slug:'qa-'+randomUUID(),category:'salon',timezone:now.getUTCHours()<20?'UTC':'Pacific/Honolulu'});
    const scope={...account.headers,'X-Tenant-ID':tenant.id};
    if(!ticketScenario){
      const window_minutes=closeScenario?0:15;
      const policy=await call('/queue/walk-in-rejoin-policy','PUT',scope,{window_minutes,expected_version:1});
      expect(policy).toEqual({window_minutes,version:2});
    }
    let deskCookie=account.cookie;
    let reception;
    if(closeScenario){
      const identity={channel:'email',identifier:'qa-desk+'+randomUUID()+'@example.com'};
      const invite=await post('/staff/invitations',scope,{...identity,role:'receptionist'});
      reception=await register('qa-desk',true,identity);
      await call('/account/invitations/'+invite.id+'/accept','POST',reception.headers,{});
    }
    const service=await post('/services',scope,{name:'Consultation',duration_min:30,capacity:1});
    const person=await post('/schedule/professionals',scope,{name:'Demo professional',specialty:'Demo'});
    async function slot(allocation, offset) {
      return post('/schedule/slots',scope,{service_id:service.id,professional_id:person.id,
        allocation,published:allocation==='appointment',buffer_min:0,
        starts_at:new Date(now.getTime()+offset*60000).toISOString()});
    }
    const reserve=await slot('walk_in',30);
    const appointment=await slot('appointment',90);
    const saved=await post('/schedule/bookings',customer.headers,{slot_id:appointment.id});
    const counter=await post('/queue/counters',scope,{service_id:service.id,name:'Front counter'});
    await call('/queue/counters/'+counter.id+'/assignments/'+account.id,'PUT',scope,{assigned:true});
    const lane=await post('/queue/sessions',scope,{service_id:service.id});
    const lanePath='/queue/sessions/'+lane.id;
    const first=await post(lanePath+'/tokens',scope,{});
    const next=await post(lanePath+'/tokens',scope,{});
    const originalReference=closeScenario||cancelScenario
      ? (await call(lanePath+'/tokens/'+first.id+'/reference','POST',scope)).reference : undefined;
    await post(lanePath+'/call-next',scope,{counter_id:counter.id,slot_id:reserve.id,
      expected_token_id:first.id,expected_version:first.version});

    // Adapt the browser's localhost-origin request to the backend's test-only
    // HTTPS origin and real signed test cookie. Forward actual payloads and responses.
    const closeWrites=[], cancelWrites=[], historyReads=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request();
      const observed=await req.allHeaders();
      const path=new URL(req.url());
      const headers={...web,Cookie:deskCookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const data=req.postDataBuffer();
      if(path.pathname.endsWith('/closed-tickets')){
        historyReads.push([req.method(),path.pathname,observed['x-tenant-id']]);
      }
      if(path.pathname.endsWith('/close-missed')){
        closeWrites.push({method:req.method(),path:path.pathname,body:req.postDataJSON()});
      }
      if(path.pathname.startsWith('/api/v1'+lanePath+'/tokens/')&&path.pathname.endsWith('/cancel')){
        cancelWrites.push({method:req.method(),path:path.pathname,body:req.postDataJSON()});
      }
      const remote=await api.fetch('http://127.0.0.1:8188'+path.pathname+path.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:remote.status(),contentType:'application/json',body:await remote.body()});
    });
    if(reviewLayout){
      await page.setViewportSize({width:320,height:740});
      await page.emulateMedia({reducedMotion:'reduce'});
    }
    await page.goto('/queue');
    if(reviewLayout)await page.addStyleTag({content:'html{font-size:150%}'});
    const tokenLabel=(number)=>'WF-'+String(number).padStart(4,'0');
    if(visibleDemo){
      await expect(page.getByRole('heading',{name:'Queue command'})).toBeVisible();
      await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
      await new Promise(resolve=>setTimeout(resolve,5000));
    }
    if(ticketScenario){
      await page.getByText('Service queue sessions',{exact:true}).click();
      await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
      const label=tokenLabel(next.token_number);
      await page.getByRole('button',{name:'Preview ticket '+label}).click();
      const ticket=page.getByRole('dialog',{name:'Walk-in ticket preview'});
      await expect(ticket.getByText(label,{exact:true})).toBeVisible();
      await expect(ticket.getByText('Walk-in ticket',{exact:true})).toBeVisible();
      await expect(ticket.getByRole('link',{name:'Open ticket status'})).toBeVisible();
      await expect(ticket.getByRole('button',{name:/print/i})).toHaveCount(0);
      if(!visibleDemo)await ticket.getByRole('button',{name:'Close preview'}).click();
      expect((await call(lanePath+'/tokens','GET',scope)).map(row=>row.token_number)).toEqual([next.token_number]);
      const bookings=await call('/schedule/bookings','GET',customer.headers);
      expect(bookings.find(row=>row.id===saved.id)?.status).toBe('confirmed');
      if(visibleDemo)await new Promise(resolve=>setTimeout(resolve,
        process.env.SMARTQUEUE_SHIFT_BUNDLE==='1'?20000:45000));
      return;
    }
    if(cancelScenario){
      const label=tokenLabel(next.token_number);
      const called=await call('/ticket-status','GET',{Authorization:'Ticket '+originalReference});
      expect(called).toMatchObject({status:'called',token_number:first.token_number});
      await page.getByText('Service queue sessions',{exact:true}).click();
      await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
      const opener=page.getByRole('button',{name:'Cancel '+label,exact:true});
      const review=page.getByRole('dialog',{name:'Cancel waiting ticket '+label+'?'});
      const keep=review.getByRole('button',{name:'Keep ticket',exact:true});

      await opener.click();
      await expect(review).toBeVisible();
      await expect(keep).toBeFocused();
      if(reviewLayout){
        const cancel=review.getByRole('button',{name:'Cancel ticket',exact:true});
        await expect(keep).toBeInViewport();
        await expect(cancel).toBeInViewport();
        await keep.click({trial:true});
        await cancel.click({trial:true});
        const rectangles=await Promise.all([keep.boundingBox(),cancel.boundingBox()]);
        for(const rect of rectangles){
          expect(rect).not.toBeNull();
          expect(rect.x).toBeGreaterThanOrEqual(0);
          expect(rect.x+rect.width).toBeLessThanOrEqual(321);
        }
        const [a,b]=rectangles;
        const intersectionWidth=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x);
        const intersectionHeight=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
        expect(intersectionWidth<=1||intersectionHeight<=1).toBe(true);
        expect(await review.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
      }
      if(process.env.SMARTQUEUE_CAPTURE_CANCEL_REVIEW==="1"){
        await review.screenshot({path:testInfo.outputPath("waiting-ticket-review.png"),animations:"disabled"});
      }
      await page.keyboard.press('Escape');
      await expect(review).toBeHidden();
      await expect(opener).toBeFocused();
      expect(cancelWrites).toEqual([]);
      expect(await call(lanePath+'/tokens','GET',scope)).toMatchObject([
        {id:next.id,version:next.version,status:'waiting'},
      ]);

      await opener.click();
      await review.getByRole('button',{name:'Cancel ticket',exact:true}).click();
      await expect(review).toBeHidden();
      await expect(page.getByText('Cancelled '+label+'.',{exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'Refresh waiting tokens',exact:true})).toBeFocused();
      expect(cancelWrites).toEqual([{
        method:'PATCH',path:'/api/v1'+lanePath+'/tokens/'+next.id+'/cancel',
        body:{expected_version:next.version},
      }]);
      expect(await call(lanePath+'/tokens','GET',scope)).toEqual([]);
      expect(await call('/ticket-status','GET',{Authorization:'Ticket '+originalReference})).toEqual(called);
      const bookings=await call('/schedule/bookings','GET',customer.headers);
      expect(bookings.find(row=>row.id===saved.id)).toMatchObject({status:'confirmed',slot:{id:appointment.id}});
      if(cancelHistoryScenario){
        expect(historyReads).toEqual([]);
        const disclosure=page.getByText('Recently closed tickets',{exact:true}).first();
        await disclosure.focus();
        await page.keyboard.press('Enter');
        const history=page.getByRole('region',{name:'Recently closed tickets'});
        await expect(history.getByText(label,{exact:true})).toBeVisible();
        await expect(history.getByRole('link')).toHaveCount(0);
        await expect(history.getByText(tokenLabel(first.token_number),{exact:true})).toHaveCount(0);
        const refresh=history.getByRole('button',{name:'Refresh closed tickets'});
        await refresh.focus();
        await page.keyboard.press('Enter');
        await expect(refresh).toBeFocused();
        await expect(history.getByText(label,{exact:true})).toBeVisible();
        await expect.poll(()=>historyReads).toEqual(Array.from({length:2},()=>['GET','/api/v1'+lanePath+'/closed-tickets',tenant.id]));
        expect(cancelWrites).toHaveLength(1);
      }
      return;
    }
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:'Mark not present'}).click();
    await expect.poll(async()=> (await call(lanePath+'/skipped-tokens','GET',scope)).map(row=>[row.id,row.rejoin_block]))
      .toEqual([[first.id,closeScenario?'disabled':null]]);
    if(closeScenario){
      publicContext=await browser.newContext();
      const statusPage=await publicContext.newPage();
      const publicStatuses=[];
      await statusPage.route('**/api/v1/**',async route=>{
        const request=route.request(), url=new URL(request.url());
        expect(url.pathname).toBe('/api/v1/ticket-status');
        expect(url.search).toBe('');
        expect(request.method()).toBe('GET');
        const headers=await request.allHeaders();
        expect(headers.cookie).toBeUndefined();
        expect(headers['x-tenant-id']).toBeUndefined();
        expect(headers['x-winterfell-session']).toBeUndefined();
        // The link uses the exact original reference, without a staff session.
        expect(headers.authorization==='Ticket '+originalReference).toBe(true);
        const publicTicket=await call('/ticket-status','GET',{Authorization:headers.authorization});
        expect(Object.keys(publicTicket).sort()).toEqual(['business_date','status','token_number']);
        expect(publicTicket.token_number).toBe(first.token_number);
        expect(publicTicket.business_date).toBe(lane.business_date);
        publicStatuses.push(publicTicket.status);
        await route.fulfill({status:200,json:publicTicket});
      });
      const target=new URL('/ticket-status',page.url());
      target.hash=originalReference;
      await statusPage.goto(target.href);
      await expect(statusPage.getByText('Missed call',{exact:true})).toBeVisible();
      expect(publicStatuses).toContain('skipped');

      deskCookie=reception.cookie;
      await page.reload();
      await page.getByText('Service queue sessions',{exact:true}).click();
      await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
      await page.getByRole('button',{name:'Find missed calls'}).click();
      const label=tokenLabel(first.token_number);
      const [missed]=await call(lanePath+'/skipped-tokens','GET',scope);
      expect(missed.id).toBe(first.id);
      const opener=page.getByRole('button',{name:'Close missed ticket '+label});
      const confirm=page.getByRole('dialog',{name:'Close missed ticket '+label+'?'});
      const keep=confirm.getByRole('button',{name:'Keep ticket',exact:true});
      await opener.click();
      await expect(confirm).toBeVisible();
      await expect(keep).toBeFocused();
      if(process.env.SMARTQUEUE_CAPTURE_MISSED_REVIEW==="1"){
        await confirm.screenshot({path:testInfo.outputPath("missed-ticket-review.png"),animations:"disabled"});
      }
      await keep.click();
      await expect(confirm).toBeHidden();
      await expect(opener).toBeFocused();
      expect(closeWrites).toEqual([]);

      await opener.click();
      await expect(keep).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(confirm).toBeHidden();
      await expect(opener).toBeFocused();
      expect(closeWrites).toEqual([]);
      expect(await call(lanePath+'/skipped-tokens','GET',scope)).toEqual([missed]);
      const beforeClose=await call('/ticket-status','GET',{Authorization:'Ticket '+originalReference});
      expect(beforeClose).toMatchObject({status:'skipped',token_number:first.token_number});

      await opener.click();
      await confirm.getByRole('button',{name:'Close ticket',exact:true}).click();
      await expect(confirm).toBeHidden();
      await expect(page.getByText('Missed ticket '+label+' closed.')).toBeVisible();
      await expect(page.getByRole('button',{name:'Find missed calls'})).toBeFocused();
      expect(closeWrites).toEqual([{
        method:'PATCH',path:'/api/v1'+lanePath+'/tokens/'+first.id+'/close-missed',
        body:{expected_version:missed.version},
      }]);
      expect(await call(lanePath+'/skipped-tokens','GET',scope)).toEqual([]);
      expect((await call(lanePath+'/tokens','GET',scope)).map(row=>row.id)).toEqual([next.id]);
      const bookings=await call('/schedule/bookings','GET',customer.headers);
      expect(bookings.find(row=>row.id===saved.id)).toMatchObject({status:'confirmed',slot:{id:appointment.id}});
      await statusPage.bringToFront();
      await expect(statusPage.getByText('Cancelled',{exact:true})).toBeVisible({timeout:12000});
      await expect(statusPage.getByText(label,{exact:true})).toBeVisible();
      expect(publicStatuses).toContain('cancelled');
      return;
    }
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
    await page.getByRole('button',{name:'Find missed calls'}).click();
    await page.getByRole('button',{name:'Rejoin '+tokenLabel(first.token_number)+' at back'}).click();
    await expect(page.getByText(tokenLabel(first.token_number)+' rejoined at the back of the queue.')).toBeVisible();
    const final=await call(lanePath+'/tokens','GET',scope);
    expect(final.map(row=>[row.id,row.token_number])).toEqual([
      [next.id,next.token_number],[first.id,first.token_number],
    ]);
    const bookings=await call('/schedule/bookings','GET',customer.headers);
    expect(bookings.find(row=>row.id===saved.id)?.status).toBe('confirmed');
    if(visibleDemo)await new Promise(resolve=>setTimeout(resolve,45000));
  } finally {
    await page.unrouteAll({behavior:'wait'});
    if(publicContext){
      await Promise.all(publicContext.pages().map(tab=>tab.unrouteAll({behavior:'wait'})));
      await publicContext.close();
    }
    await api.dispose();
  }
});
