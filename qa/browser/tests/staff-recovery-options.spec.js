import {expect,test} from '@playwright/test';

async function recoveryFixture(page, onRead){
  await page.emulateMedia({reducedMotion:'reduce'});
  const tenant={id:'recovery-tenant',name:'Recovery Studio',role:'receptionist',timezone:'UTC',status:'active'};
  const session={session_id:'staff-recovery-session',user_id:'staff-user',
    expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:true,can_use_queue:true};
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const otherDay=new Date(Date.now()+172800000).toISOString().slice(0,10);
  const original={id:'current-slot',tenant_id:tenant.id,business:tenant.name,category:'salon',timezone:'UTC',
    service_id:'cut',service:'Cut',professional:'Original Stylist',starts_at:day+'T10:00:00Z',
    estimated_finish:day+'T10:30:00Z',allocation:'appointment',published:true,available:false};
  const booked={id:'customer-booking',token_number:42,status:'confirmed',source:'self',version:3,slot:original};
  const anonymous={...booked,id:'anonymous-booking',token_number:43,source:'reception'};
  const alternatives=[
    {slot_id:'a',professional:'Backup Stylist',branch:'Central Branch',starts_at:otherDay+'T09:00:00Z',
      estimated_finish:otherDay+'T09:30:00Z',upper_finish:otherDay+'T09:45:00Z',deadline_risk:'on_track'},
    {slot_id:'b',professional:'Later Stylist',branch:null,starts_at:otherDay+'T12:00:00Z',
      estimated_finish:otherDay+'T12:30:00Z',upper_finish:otherDay+'T12:45:00Z',deadline_risk:'tight'},
  ];
  const reads=[];
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const path=url.pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots')return route.fulfill({json:[]});
    if(path==='/schedule/reception-bookings')return route.fulfill({json:[booked,anonymous]});
    if(path==='/schedule/reception-bookings/customer-booking/recovery-options'){
      expect(req.method()).toBe('GET');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(url.searchParams.get('limit')).toBe('5');
      const cause=url.searchParams.get('cause');
      reads.push(cause);
      if(onRead)return onRead(route,{cause,booked,alternatives});
      if(cause==='branch_closure')return route.fulfill({json:{booking_id:booked.id,expected_version:3,options:[alternatives[0]]}});
      if(cause==='equipment_failure')return route.fulfill({status:503,json:{
        code:'RECOVERY_FORECAST_LIMIT',message:'Too many active reservations. Use manual scheduling or retry later.',
      }});
      return route.fulfill({json:{
        booking_id:booked.id,expected_version:cause==='delay'?2:3,options:cause==='closure'?[]:alternatives,
      }});
    }
    return route.fulfill({status:404,json:{message:'Not part of the fixture'}});
  });
  await page.goto('/operations?tab=reservations');
  const trigger=page.getByRole('button',{name:'Find recovery options',exact:true});
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  const modal=page.getByRole('dialog',{name:'Recovery options',exact:true});
  return {modal,reads,writes};
}

test('staff can review ranked recovery suggestions without mutating a reservation',async({page},info)=>{
  const {modal,reads,writes}=await recoveryFixture(page);
  await expect(modal.getByText(/do not hold a slot or change the current booking/)).toBeVisible();
  expect(reads).toEqual([]);
  await modal.getByRole('button',{name:'Check alternatives'}).click();
  await expect(modal.getByRole('alert')).toContainText('This reservation changed');
  await expect(modal.getByRole('list',{name:'Suggested appointments'})).toHaveCount(0);
  await expect(modal.getByRole('button',{name:'Review as proposal'})).toHaveCount(0);
  await modal.getByLabel('Reason for recovery').selectOption('staff_absence');
  await modal.getByRole('button',{name:'Check alternatives'}).click();
  const ranked=modal.getByRole('list',{name:'Suggested appointments'});
  await expect(ranked.getByRole('listitem').first()).toContainText('Backup Stylist');
  await expect(modal.getByText(/Only other active professionals/)).toBeVisible();
  await expect(ranked.getByText(/Estimated within the deadline/)).toBeVisible();
  await expect(ranked.getByRole('listitem').last()).toContainText('The deadline is tight.');
  await expect(ranked.getByRole('button',{name:'Review as proposal'})).toHaveCount(2);
  expect(writes).toEqual([]);
  await modal.getByLabel('Reason for recovery').selectOption('equipment_failure');
  await expect(ranked).toHaveCount(0);
  await modal.getByRole('button',{name:'Check alternatives'}).click();
  await expect(modal.getByRole('alert')).toContainText('Use manual scheduling');
  await modal.getByLabel('Reason for recovery').selectOption('closure');
  await modal.getByRole('button',{name:'Check alternatives'}).click();
  await expect(modal.getByRole('status')).toContainText('No eligible options found');
  await expect(modal.getByText(/Avoids the original business-local date/)).toBeVisible();
  await modal.getByLabel('Reason for recovery').selectOption('branch_closure');
  await modal.getByRole('button',{name:'Check alternatives'}).click();
  await expect(ranked.getByRole('listitem')).toContainText('Central Branch');
  await expect(modal.getByText(/same service at another active branch/)).toBeVisible();
  await modal.screenshot({path:info.outputPath('branch-recovery.png'),animations:'disabled'});
  await modal.getByRole('button',{name:'Close recovery options'}).click();
  await expect(modal).toHaveCount(0);
  expect(reads).toEqual(['delay','staff_absence','equipment_failure','closure','branch_closure']);
  expect(writes).toEqual([]);
});


for (const width of [320,390]) test(`staff explicitly retries a stalled recovery check at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:850});
  await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{
    const style=document.createElement('style');style.textContent='html{font-size:150% !important}';document.head.append(style);
  }));
  await page.clock.install();
  let release, late=false, requests=0;
  const held=new Promise(resolve=>{release=resolve;});
  const {modal,reads,writes}=await recoveryFixture(page,async(route,{booked,alternatives})=>{
    const index=++requests;
    if(index===1)await held;
    try{
      await route.fulfill({json:{booking_id:booked.id,expected_version:booked.version,options:[alternatives[index===1?1:0]]}});
    }catch(error){
      if(index!==1)throw error;
    }finally{
      if(index===1)late=true;
    }
  });
  await modal.getByLabel('Reason for recovery').selectOption('staff_absence');
  const check=modal.getByRole('button',{name:/Check alternatives|Looking for options/});
  try{
    await check.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>reads.length).toBe(1);
    await expect(check).toBeFocused();
    await expect(check).toHaveAttribute('aria-disabled','true');
    await page.keyboard.press('Enter');
    expect(reads).toEqual(['staff_absence']);
    await page.clock.fastForward(10_001);
    await expect(modal.getByRole('alert')).toContainText('Checking alternatives took too long.');
    await expect(check).toBeFocused();
    await expect(modal.getByLabel('Reason for recovery')).toHaveValue('staff_absence');
    await expect(modal.getByRole('button',{name:'Review as proposal'})).toHaveCount(0);
    release();
    await expect.poll(()=>late).toBe(true);
    await expect(modal.getByRole('alert')).toContainText('Checking alternatives took too long.');
    expect(reads).toEqual(['staff_absence']);
    expect(await modal.evaluate(el=>el.scrollWidth)).toBeLessThanOrEqual(await modal.evaluate(el=>el.clientWidth));
    if(width===390){
      await expect(modal.getByRole('alert')).toBeInViewport({ratio:1});
      await modal.screenshot({path:info.outputPath('staff-recovery-read-retry.png'),animations:'disabled'});
    }
    await page.keyboard.press('Enter');
    await expect(modal.getByRole('list',{name:'Suggested appointments'})).toContainText('Backup Stylist');
    await expect(modal.getByText('Later Stylist')).toHaveCount(0);
    expect(reads).toEqual(['staff_absence','staff_absence']);
    expect(writes).toEqual([]);
  }finally{
    release();
  }
});
