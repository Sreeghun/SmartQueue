import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

test('Expo shows published branch address with split and overnight hours without writing or blocking appointments',async({page,playwright},testInfo)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  const base='http://127.0.0.1:8199/api/v1';
  const api=await playwright.request.newContext();
  try{
    async function call(path,method='GET',data,headers={},status=200){
      const reply=await api.fetch(base+path,{method,data,headers});
      expect(reply.status(),path).toBe(status);
      return reply.json();
    }
    const challenge=await call('/auth/register','POST',{
      channel:'email',identifier:'mobile-hours+'+randomUUID()+'@example.com',
    },{},202);
    const session=await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'});
    const owner={Authorization:'Bearer '+session.access_token};
    const tenant=await call('/tenants','POST',{
      name:'Mobile Hours QA Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata',
    },{...owner,'Idempotency-Key':randomUUID()},201);
    const scope={...owner,'X-Tenant-ID':tenant.id,'Idempotency-Key':randomUUID()};
    const service=await call('/services','POST',{name:'Mobile Hours Trim',duration_min:30,capacity:1},scope,201);
    const professional=await call('/schedule/professionals','POST',{name:'Mobile Hours Stylist',specialty:'Trim'},scope,201);
    const east=await call('/branches','POST',{name:'East & Central',timezone:'Asia/Kolkata'},scope,201);
    const west=await call('/branches','POST',{name:'West Branch',timezone:'Asia/Kolkata'},scope,201);
    const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
    for(const [branch,time] of [[east,'04:00'],[west,'05:00']]){
      await call('/schedule/slots','POST',{service_id:service.id,professional_id:professional.id,branch_id:branch.id,
        starts_at:day+'T'+time+':00Z',allocation:'appointment',published:true},scope,201);
    }
    const eastAddress='42 Test Lane, Synthetic District';
    const unexpectedAddress='8 Wrong Branch Lane';
    await call('/branches/'+east.id,'PATCH',{expected_version:1,public_address:eastAddress,opening_hours:[{
      weekday:1,opens_at:'10:15',closes_at:'12:30',
    },{weekday:1,opens_at:'14:00',closes_at:'16:45'}]},scope);
    await call('/branches/'+west.id,'PATCH',{expected_version:1,opening_hours:[{
      weekday:2,opens_at:'22:30',closes_at:'02:00',
    }]},scope);
    await call('/businesses/profile','POST',{locality:'Synthetic Demo',description:'Test listing',opening_hours:[
      {weekday:0,opens_at:'09:00',closes_at:'12:00'},
      {weekday:0,opens_at:'13:00',closes_at:'17:30'},
    ]},scope);
    let hoursRequests=0;
    const writes=[], branchRequests=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET')writes.push(url.pathname);
      if(url.pathname===`/api/v1/businesses/${tenant.id}/profile`){
        expect(req.headers().authorization).toBeUndefined();
        hoursRequests++;
        // An hours outage must not replace or disable the schedule.
        if(hoursRequests===1)return route.fulfill({status:503,json:{detail:'QA transient failure'}});
      }
      if(url.pathname===`/api/v1/businesses/${tenant.id}/branches`){
        expect(req.headers().authorization).toBeUndefined();
        const name=url.searchParams.get('name');
        branchRequests.push(name);
        if(branchRequests.length===1)return route.fulfill({json:[{
          name:'Unexpected branch',public_address:unexpectedAddress,timezone:'Asia/Kolkata',next_appointment:day+'T04:00:00Z',
          opening_hours:[{weekday:1,opens_at:'03:00',closes_at:'04:00'}],
        }]});
      }
      const result=await api.get(base+url.pathname.slice('/api/v1'.length)+url.search);
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });
    await page.addInitScript(()=>{
      window.wfMapOpens=[];
      window.open=(...args)=>{window.wfMapOpens.push(args);return null;};
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Explore'}).click();
    await page.getByLabel('Search',{exact:true}).fill(tenant.name);
    await page.getByRole('button',{name:'Explore availability'}).click();
    expect(hoursRequests).toBe(0);
    await page.getByRole('button',{name:'View opening hours'}).click();
    await expect(page.getByText(/Could not load opening hours/)).toBeVisible();
    await expect(page.getByRole('button',{name:/Mobile Hours Stylist.*Mobile Hours Trim.*East/})).toBeVisible();
    await page.getByRole('button',{name:'Retry opening hours'}).click();
    await expect(page.getByText('09:00–12:00',{exact:true})).toBeVisible();
    await expect(page.getByText('13:00–17:30',{exact:true})).toBeVisible();
    await expect(page.getByText('Monday',{exact:true})).toHaveCount(1);
    await expect(page.getByText('Monday',{exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Hide opening hours"}).scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath("mobile-opening-hours.png"),animations:"disabled"});
    await expect(page.getByText(/Business-provided hours \(Asia\/Kolkata\)/)).toBeVisible();
    await page.getByRole('button',{name:'Hide opening hours',exact:true}).click();

    expect(branchRequests).toEqual([]);
    const viewBranch=page.getByRole('button',{name:'View branch details',exact:true});
    await expect(viewBranch).toHaveCount(0);
    await page.getByRole('button',{name:'East & Central',exact:true}).click();
    await viewBranch.click();
    await expect(page.getByText(/Could not load branch opening hours/)).toBeVisible();
    await expect(page.getByText('03:00–04:00',{exact:true})).toHaveCount(0);
    await expect(page.getByText(unexpectedAddress,{exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:/Mobile Hours Stylist.*Mobile Hours Trim.*East/})).toBeVisible();
    await page.getByRole('button',{name:'Retry branch opening hours'}).click();
    await expect(page.getByText('10:15–12:30',{exact:true})).toBeVisible();
    await expect(page.getByText('14:00–16:45',{exact:true})).toBeVisible();
    await expect(page.getByText('Next published appointment',{exact:true})).toBeVisible();
    await expect(page.getByText(/9:30\s*am.*Asia\/Kolkata/i)).toBeVisible();
    await expect(page.getByText('Tuesday',{exact:true})).toHaveCount(1);
    await expect(page.getByText('Business-provided address',{exact:true})).toBeVisible();
    await expect(page.getByText(eastAddress,{exact:true})).toBeVisible();
    const mapSearch=page.getByRole('link',{name:'Search in Google Maps',exact:true});
    await expect(mapSearch).toBeVisible();
    expect(await page.evaluate(()=>window.wfMapOpens)).toEqual([]);
    await mapSearch.click();
    const actions=await page.evaluate(()=>window.wfMapOpens);
    expect(actions).toHaveLength(1);
    const [url,target,features]=actions[0];
    const maps=new URL(url);
    expect(maps.origin+maps.pathname).toBe('https://www.google.com/maps/search/');
    expect([...maps.searchParams]).toEqual([['api','1'],['query',eastAddress]]);
    expect([target,features]).toEqual(['_blank','noopener,noreferrer']);
    await page.getByText('14:00–16:45',{exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath('mobile-branch-opening-hours.png'),animations:'disabled'});
    await page.getByRole('button',{name:'West Branch',exact:true}).click();
    await expect(page.getByText('10:15–12:30',{exact:true})).toHaveCount(0);
    await expect(page.getByText('14:00–16:45',{exact:true})).toHaveCount(0);
    await viewBranch.click();
    await expect(page.getByText('22:30–02:00 (next day)',{exact:true})).toBeVisible();
    await expect(page.getByText(/10:30\s*am.*Asia\/Kolkata/i)).toBeVisible();
    await expect(page.getByText(/(?:,|^)\s*9:30\s*am.*Asia\/Kolkata/i)).toHaveCount(0);
    await expect(page.getByText(eastAddress,{exact:true})).toHaveCount(0);
    await expect(page.getByText('Business-provided address',{exact:true})).toHaveCount(0);
    await expect(mapSearch).toHaveCount(0);
    expect(branchRequests).toEqual(['East & Central','East & Central','West Branch']);
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await expect(page.getByText('09:00–12:00',{exact:true})).toHaveCount(0);
    await expect(page.getByText('13:00–17:30',{exact:true})).toHaveCount(0);
    expect(hoursRequests).toBe(2);
    expect(writes).toEqual([]);
  }finally{await api.dispose();}
});
