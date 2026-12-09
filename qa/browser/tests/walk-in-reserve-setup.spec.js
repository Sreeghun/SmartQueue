
import {expect,test} from '@playwright/test';

for(const role of ['receptionist','owner'])test(role+' can go from a capacity warning to a protected reserve',async({page},info)=>{
  const business='6dcba23e-8728-4b7b-a37d-ae707aac9b21';
  const other='6dcba23e-8728-4b7b-a37d-ae707aac9b22';
  const service='f35e6541-c5a2-4abb-9608-a4ed3592da25';
  const lane='31f9faba-f3d9-4541-9107-e61f566830b7';
  const day=new Date(Date.now()+330*60000).toISOString().slice(0,10);
  const writes=[],previews=[];
  const tenants=[
    {id:business,name:'Sample Hanamkonda Studio',role,timezone:'Asia/Kolkata',status:'active'},
    {id:other,name:'Other sample studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'},
  ];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname.slice('/api/v1'.length);
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'reserve-session',user_id:'demo',
      can_use_queue:true,can_use_operations:true,expires_at:'2099-01-01T00:00:00Z'}});
    if(path==='/tenants')return route.fulfill({json:{items:page.url().includes('/operations')?[...tenants].reverse():tenants}});
    if(path==='/services')return route.fulfill({json:{items:[{id:service,name:'Styling',duration_min:30,active:true,mode:'hybrid'}]}});
    if(path==='/branches'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(path==='/schedule/professionals')return route.fulfill({json:[{id:'sample-professional',name:'Sample professional'}]});
    if(path==='/queue/sessions')return route.fulfill({json:[{id:lane,service_id:service,status:'open',business_date:day}]});
    if(path==='/queue/sessions/'+lane+'/fairness')return route.fulfill({json:{
      as_of:new Date().toISOString(),business_date:day,status:'open',waiting_count:1,
      oldest_issued_minutes:15,fifo_head_wait_minutes:15,fifo_head_rejoined:false,
      dispatch_guidance:{state:'no_eligible_reserve',earliest_reserve_at:null},
    }});
    if(path==='/schedule/walk-in-gap-preview'){
      const body=req.postDataJSON();
      previews.push(body);
      const start=Date.parse(body.window_start)+5*60000;
      return route.fulfill({json:{state:'candidate',starts_at:new Date(start).toISOString(),
        ends_at:new Date(start+40*60000).toISOString()}});
    }
    if(path==='/schedule/walk-in-gap-reserve'){
      const body=req.postDataJSON();
      writes.push({path,tenant:req.headers()['x-tenant-id'],body});
      return route.fulfill({status:201,json:{starts_at:new Date(Date.parse(body.window_start)+5*60000).toISOString()}});
    }
    if(req.method()!=='GET'){
      writes.push({path,tenant:req.headers()['x-tenant-id'],body:req.postDataJSON()});
      return route.fulfill({status:201,json:{}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/queue');
  await page.getByText('Queue wait monitor',{exact:true}).click();
  await page.getByRole('button',{name:"Load today's queues"}).click();
  await page.getByRole('button',{name:'Refresh wait times'}).click();
  await page.getByRole('link',{name:'Set up a walk-in reserve'}).click();
  const form=page.locator('details').filter({hasText:'Reserve a time interval'});
  await expect(page.getByLabel('Active business')).toHaveValue(business);
  await expect(form.getByText('Sample Hanamkonda Studio / Styling')).toBeVisible();
  await expect(form.getByLabel('Capacity allocation')).toHaveCount(0);
  await expect(form.getByText('Publish appointment to customer discovery')).toHaveCount(0);
  expect(writes).toEqual([]);
  await form.getByRole('combobox',{name:'Professional',exact:true}).selectOption('sample-professional');
  await form.getByText('Find a free opening',{exact:true}).click();
  await form.getByLabel('Window starts (device local time)').fill(day+'T08:00');
  await form.getByLabel('Window ends (device local time)').fill(day+'T10:00');
  await form.getByRole('button',{name:'Preview walk-in opening'}).click();
  await expect(form.getByText(/Possible opening:/)).toBeVisible();
  await expect(form.getByLabel('Start (device local time)',{exact:true})).toHaveValue('');
  expect(writes).toEqual([]);
  await form.getByLabel('Buffer minutes').fill('15');
  await form.getByRole('button',{name:'Use suggested start'}).click();
  await expect(form.getByText('The inputs changed. Preview the opening again.')).toBeVisible();
  await form.getByRole('button',{name:'Preview walk-in opening'}).click();
  await expect(form.getByText(/Possible opening:/)).toBeVisible();
  expect(previews).toHaveLength(2);
  expect(writes).toEqual([]);
  const auto=form.getByRole('button',{name:'Add first safe reserve'});
  if(role==='owner'){
    await form.screenshot({path:info.outputPath('first-safe-reserve.png'),animations:'disabled'});
    page.once('dialog',dialog=>dialog.dismiss());
    await auto.click();
    expect(writes).toEqual([]);
    page.once('dialog',dialog=>dialog.accept());
    await auto.click();
    await expect(form.getByText(/Walk-in reserve added for/)).toBeVisible();
    expect(writes).toEqual([{path:'/schedule/walk-in-gap-reserve',tenant:business,body:{
      ...previews.at(-1),confirm_one_reserve:true,
    }}]);
    return;
  }
  await expect(auto).toHaveCount(0);
  await form.getByRole('button',{name:'Use suggested start'}).click();
  await expect(form.getByLabel('Start (device local time)',{exact:true})).toHaveValue(day+'T08:05');
  await form.screenshot({path:info.outputPath('walk-in-reserve-setup.png'),animations:'disabled'});
  await form.getByRole('button',{name:'Create walk-in reserve'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({path:'/schedule/slots',tenant:business,body:{
    allocation:'walk_in',published:false,professional_id:'sample-professional',service_id:service,
  }});
  await page.getByLabel('Active business').selectOption(other);
  await expect(form.getByRole('button',{name:'Create walk-in reserve'})).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('reserve_business')).toBe(false);
  expect(writes.length).toBe(1);
});
