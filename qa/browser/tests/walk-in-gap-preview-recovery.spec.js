
import {expect,test} from '@playwright/test';

for(const width of [320,390])test('walk-in opening recovers from '+(width===320?'stale inputs':'a stalled read')+' at '+width+'px',async({page})=>{
  const role='owner';
  await page.setViewportSize({width,height:820});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  let release;
  const delayed=new Promise(resolve=>{release=resolve;});
  const business='6dcba23e-8728-4b7b-a37d-ae707aac9b21';
  const other='6dcba23e-8728-4b7b-a37d-ae707aac9b22';
  const service='f35e6541-c5a2-4abb-9608-a4ed3592da25';
  const lane='31f9faba-f3d9-4541-9107-e61f566830b7';
  const day='2026-12-15';
  const longZone='America/Argentina/ComodRivadavia';
  const writes=[],previews=[];
  const tenants=[
    {id:business,name:'Sample Hanamkonda Studio',role,timezone:longZone,status:'active'},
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
      if(previews.length===1)await delayed;
      const start=Date.parse(body.window_start)+5*60000;
      try {
        return await route.fulfill({json:{state:'candidate',starts_at:new Date(start).toISOString(),
          ends_at:new Date(start+40*60000).toISOString()}});
      } catch(error){
        if(previews.length!==1||width!==390)throw error;
      }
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

  await expect.poll(()=>previews.length).toBe(1);
  await page.addStyleTag({content:`html { font-size: ${width===320?200:175}% !important; }`});
  const buffer=form.getByLabel('Buffer minutes');
  await buffer.fill('15');
  if(width===320){
    release();
    await expect(form.getByRole('alert')).toContainText('The inputs changed.');
  }else{
    await expect(form.getByRole('alert')).toContainText('The opening check timed out.',{timeout:12_000});
    release();
    await expect(buffer).toHaveValue('15');
  }
  await expect(form.getByText(/Possible opening:/)).toHaveCount(0);
  await expect(form.getByRole('button',{name:'Add first safe reserve'})).toHaveCount(0);
  expect(writes).toEqual([]);
  const check=form.getByRole('button',{name:'Preview walk-in opening'});
  await check.focus();
  await page.keyboard.press('Enter');
  await expect(form.getByText(/Possible opening:/)).toBeVisible();
  const preview=form.getByText('Find a free opening',{exact:true}).locator('..');
  await expect(preview.getByText(longZone,{exact:false})).toBeVisible();
  const geometry=await preview.evaluate(node=>[
    document.documentElement.scrollWidth, node.scrollWidth, node.clientWidth
  ]);
  expect(geometry[0]).toBeLessThanOrEqual(width);
  expect(geometry[1]).toBeLessThanOrEqual(geometry[2]+1);
  const use=form.getByRole('button',{name:'Use suggested start'});
  const bb=await use.boundingBox();
  expect(bb.x).toBeGreaterThanOrEqual(0);
  expect(bb.x+bb.width).toBeLessThanOrEqual(width);
  await use.focus();
  await page.keyboard.press('Enter');
  await expect(form.getByLabel('Start (device local time)',{exact:true})).toBeFocused();
  expect(writes).toEqual([]);
});
