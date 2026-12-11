import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:'+Number(process.env.SMARTQUEUE_GROUP_API_PORT??8188)+'/api/v1';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
test('staff read completed and cancelled anonymous tickets without changing the queue',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.setTimeout(45_000);
  await page.setViewportSize({width:390,height:844});
  const api=await playwright.request.newContext();
  try{
    async function call(path,method='GET',headers={},data,code=200){
      const r=await api.fetch(base+path,{method,headers,data,maxRedirects:0});
      expect(r.status(),method+' '+path).toBe(code);
      return r;
    }
    const c=await(await call('/auth/register','POST',{},
      {channel:'email',identifier:'closed-history+'+randomUUID()+'@example.com'},202)).json();
    const login=await call('/auth/web/verify-otp','POST',origin,{challenge_id:c.challenge_id,code:'640625'});
    const session=await login.json(),cookie=login.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    const user={...origin,Cookie:cookie,'X-Winterfell-Session':session.session_id};
    const create=async(path,headers,data)=>(await call(path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201)).json();
    const now=new Date();
    const business=await create('/tenants',user,{name:'Sample Maple Studio',slug:'qa-'+randomUUID(),category:'salon',
      timezone:now.getUTCHours()<20?'UTC':'Pacific/Honolulu'});
    const scope={...user,'X-Tenant-ID':business.id};
    const service=await create('/services',scope,{name:'Consultation',duration_min:30,capacity:1});
    const person=await create('/schedule/professionals',scope,{name:'Sample professional',specialty:'Consultation'});
    const lane=await create('/queue/sessions',scope,{service_id:service.id});
    const counter=await create('/queue/counters',scope,{service_id:service.id,name:'Private front counter'});
    await call('/queue/counters/'+counter.id+'/assignments/'+session.user_id,'PUT',scope,{assigned:true});
    const path='/queue/sessions/'+lane.id;
    const first=await create(path+'/tokens',scope,{}),second=await create(path+'/tokens',scope,{});
    const waiting=await create(path+'/tokens',scope,{});
    const start=Date.now()+5000;
    const slot=await create('/schedule/slots',scope,{service_id:service.id,professional_id:person.id,allocation:'walk_in',
      published:false,buffer_min:0,starts_at:new Date(start).toISOString()});
    const dispatched=await create(path+'/call-next',scope,{counter_id:counter.id,slot_id:slot.id,
      expected_token_id:first.id,expected_version:first.version});
    await delay(Math.max(0,start-Date.now()+300));
    const perform=async(action,expected_version)=>(await call('/schedule/reception-bookings/'+dispatched.id,
      'PATCH',scope,{action,expected_version})).json();
    const started=await perform('start',dispatched.version);
    expect((await perform('complete',started.version)).status).toBe('completed');
    await call(path+'/tokens/'+second.id+'/cancel','PATCH',scope,{expected_version:second.version});
    const reads=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),seen=await req.allHeaders(),headers={...origin,Cookie:cookie};
      for(const field of ['x-winterfell-session','x-tenant-id','content-type','idempotency-key'])
        if(seen[field])headers[field]=seen[field];
      const endpoint=url.pathname.slice('/api/v1'.length);
      expect(req.method()).toBe('GET');
      const reply=await api.get(base+endpoint+url.search,{headers,maxRedirects:0});
      if(endpoint===path+'/closed-tickets'){
        expect(url.searchParams.get('include_completed')).toBe('true');
        reads.push(await reply.json());
      }
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
    const disclosure=page.getByText('Recently closed tickets',{exact:true});
    await expect(disclosure).toBeVisible();
    expect(reads).toHaveLength(0);
    await disclosure.click();
    const history=page.getByRole('region',{name:'Recently closed tickets'});
    const label=item=>'WF-'+String(item.token_number).padStart(4,'0');
    await expect(history.getByText(label(first),{exact:true})).toBeVisible();
    await expect(history.getByText(label(second),{exact:true})).toBeVisible();
    await expect(history.getByText(label(waiting),{exact:true})).toHaveCount(0);
    await expect(history.getByRole('listitem').filter({hasText:label(first)})).toContainText('Completed');
    await expect(history.getByRole('listitem').filter({hasText:label(second)})).toContainText('Cancelled');
    await expect(history.getByText('Private front counter',{exact:true})).toHaveCount(0);
    const outcome=history.getByRole('combobox',{name:'Ticket outcome'});
    await outcome.focus();
    await page.keyboard.press('ArrowDown');
    await expect(outcome).toHaveValue('completed');
    await expect(outcome).toBeFocused();
    await expect(history.getByText(label(first),{exact:true})).toBeVisible();
    await expect(history.getByText(label(second),{exact:true})).toHaveCount(0);
    await page.keyboard.press('ArrowDown');
    await expect(outcome).toHaveValue('cancelled');
    await expect(history.getByText(label(first),{exact:true})).toHaveCount(0);
    await expect(history.getByText(label(second),{exact:true})).toBeVisible();
    expect(reads).toHaveLength(1);
    expect(reads[0].items.map(row=>Object.keys(row).sort())).toEqual([
      ['closed_at','status','token_number'],['closed_at','status','token_number'],
    ]);
    expect((await(await call(path+'/tokens','GET',scope)).json()).map(row=>row.id)).toContain(waiting.id);
  }finally{await page.unrouteAll({behavior:'wait'});await api.dispose();}
});
