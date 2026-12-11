import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

test('actual staff reference lookup retains exact business scope and keyboard focus',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires disposable loopback API and PostgreSQL.');
  const port=Number(process.env.SMARTQUEUE_GROUP_API_PORT??8188);
  const api=await playwright.request.newContext({baseURL:`http://127.0.0.1:${port}/api/v1/`});
  const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
  const writes=[];
  const reads=[];
  let release;
  const delayed=new Promise(resolve=>{release=resolve;});
  async function call(path,method='GET',headers={},data,status=200){
    const r=await api.fetch(path,{method,headers,data,maxRedirects:0});
    expect(r.status(),path).toBe(status);
    return r.json();
  }
  async function signIn(browser){
    const challenge=await call('auth/register','POST',{},{channel:'email',identifier:`desk-${randomUUID()}@example.com`},202);
    const data={challenge_id:challenge.challenge_id,code:'640625'};
    if(!browser) return {Authorization:'Bearer '+(await call('auth/verify-otp','POST',{},data)).access_token};
    const r=await api.post('auth/web/verify-otp',{headers:web,data});
    expect(r.status()).toBe(200);
    return {...web,Cookie:r.headers()['set-cookie'].split(';',1)[0],'X-Winterfell-Session':(await r.json()).session_id};
  }
  async function booking(owner,customer,label,starts){
    const post=(url,headers,data)=>call(url,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
    const tenant=await post('tenants',owner,{name:`Synthetic ${label}`,slug:`ref-${randomUUID()}`,category:'salon',timezone:'Asia/Kolkata'});
    const scoped={...owner,'X-Tenant-ID':tenant.id};
    const service=await post('services',scoped,{name:`${label} reference visit`,duration_min:30,capacity:1});
    const staff=await post('schedule/professionals',scoped,{name:`${label} studio staff`,specialty:'Visits'});
    const slot=await post('schedule/slots',scoped,{service_id:service.id,professional_id:staff.id,starts_at:starts,allocation:'appointment',published:true});
    const receipt=await post('schedule/bookings',customer,{slot_id:slot.id});
    return {tenant,receipt};
  }
  try{
    const owner=await signIn(true),customerA=await signIn(false),customerB=await signIn(false);
    const starts=new Date(Date.now()+86400000).toISOString();
    const a=await booking(owner,customerA,'Coral',starts), b=await booking(owner,customerB,'Marigold',starts);
    expect(a.receipt.token_number).toBe(b.receipt.token_number);
    await page.setViewportSize({width:320,height:840});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(request.method()!=='GET'){writes.push(url.pathname);return route.fulfill({status:405,json:{}});}
      const headers={...owner};
      const tenant=request.headers()['x-tenant-id'];
      if(tenant)headers['X-Tenant-ID']=tenant;
      const lookup=url.pathname.endsWith('/schedule/reception-bookings')&&url.searchParams.has('token_number');
      if(lookup){
        reads.push({tenant,token:url.searchParams.get('token_number')});
      }
      const hold=lookup&&reads.length===1;
      const resp=await api.get(url.pathname.slice('/api/v1/'.length)+url.search,{headers,maxRedirects:0});
      if(hold){
        expect(resp.status()).toBe(200);
        await delayed;
        return route.fulfill({status:resp.status(),contentType:'application/json',body:await resp.body()}).catch(()=>{});
      }
      return route.fulfill({status:resp.status(),contentType:'application/json',body:await resp.body()});
    });
    await page.goto('/operations?tab=reservations');
    await page.addStyleTag({content:'html{font-size:150%!important}'});
    const business=page.getByRole('combobox',{name:'Active business',exact:true});
    const board=page.locator('#ops-bookings');
    const input=board.getByRole('searchbox',{name:'Booking reference'});
    await business.selectOption(a.tenant.id);
    await expect(business).toHaveValue(a.tenant.id);
    await expect(input).toBeVisible();
    await page.clock.install();
    await input.fill(String(a.receipt.token_number));
    await input.press('Enter');
    await expect.poll(()=>reads.length).toBe(1);
    await page.clock.fastForward(10_100);
    await expect(board.getByRole('alert').filter({hasText:'Booking lookup timed out.'})).toBeVisible();
    await expect(input).toHaveValue(String(a.receipt.token_number));
    await expect(input).toBeFocused();
    await input.press('Enter');
    release();
    await expect(board.getByRole('heading',{name:'Booking result'})).toBeFocused();
    await expect(board.getByText(/Coral reference visit/)).toBeVisible();
    await expect(board.getByText(/Marigold reference visit/)).toHaveCount(0);
    await business.selectOption(b.tenant.id);
    await expect(input).toHaveValue('');
    await input.fill(String(b.receipt.token_number));
    await input.press('Enter');
    await expect(board.getByRole('heading',{name:'Booking result'})).toBeFocused();
    await expect(board.getByText(/Marigold reference visit/)).toBeVisible();
    await expect(board.getByText(/Coral reference visit/)).toHaveCount(0);
    expect(reads).toEqual([a,a,b].map(x=>({tenant:x.tenant.id,token:String(x.receipt.token_number)})));
    expect(writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(await call('schedule/bookings','GET',customerA)).toEqual([a.receipt]);
    expect(await call('schedule/bookings','GET',customerB)).toEqual([b.receipt]);
  }finally{
    release();
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
