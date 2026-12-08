import {expect,test} from '@playwright/test';

for(const scenario of ['retry','conflict']){
test('reception reviews a replacement without editing the current reservation: '+scenario,async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const tenant={id:'proposal-tenant',name:'Proposal Studio',role:'receptionist',timezone:'UTC',status:'active'};
  const session={session_id:'staff-proposal-session',user_id:'staff-user',
    expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:true,can_use_queue:true};
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const alternateDay=new Date(Date.now()+172800000).toISOString().slice(0,10);
  const original={id:'current-slot',tenant_id:tenant.id,business:tenant.name,category:'salon',timezone:'UTC',
    service_id:'cut',service:'Cut',professional:'Original Stylist',starts_at:day+'T10:00:00Z',
    estimated_finish:day+'T10:30:00Z',allocation:'appointment',published:true,available:false};
  const next={...original,id:'matching-slot',professional:'Replacement Stylist',starts_at:alternateDay+'T11:00:00Z',available:true};
  const different={...next,id:'different-slot',service_id:'colour',service:'Colour',professional:'Colour Stylist'};
  const booked={id:'customer-booking',token_number:42,status:'confirmed',source:'self',version:3,slot:original};
  const anonymous={...booked,id:'anonymous-booking',token_number:43,source:'reception'};
  const writes=[];
  let conflict=false;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/schedule/catalog'){
      expect(url.searchParams.get('tenant_id')).toBe(tenant.id);
      expect(url.searchParams.get('service')).toBe('Cut');
      return route.fulfill({json:url.searchParams.get('day')===alternateDay?(conflict?[different]:[next,different]):[original]});
    }
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots')return route.fulfill({json:[]});
    if(path==='/schedule/reception-bookings'&&req.method()==='GET')return route.fulfill({json:[booked,anonymous]});
    if(path==='/schedule/reception-bookings/customer-booking/proposals'){
      expect(req.method()).toBe('POST');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(req.postDataJSON()).toEqual({slot_id:next.id,expected_version:3});
      writes.push(req.headers()['idempotency-key']);
      expect(writes.at(-1)).toBeTruthy();
      if(scenario==='conflict'){
        conflict=true;
        return route.fulfill({status:409,json:{code:'SLOT_UNAVAILABLE',message:'This slot is no longer available.'}});
      }
      if(writes.length===1)return route.fulfill({status:503,json:{message:'Temporarily unavailable'}});
      return route.fulfill({status:201,json:{id:'proposal',booking_id:booked.id,current:original,replacement:next,
        expires_at:new Date(Date.now()+3600000).toISOString(),status:'pending'}});
    }
    return route.fulfill({status:404,json:{message:'Not part of the fixture'}});
  });
  await page.goto('/operations?tab=reservations');
  const trigger=page.getByRole('button',{name:'Propose a new time',exact:true});
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  const dialog=page.getByRole('dialog',{name:'Propose a new time'});
  await expect(dialog.getByText('No available times for this service',{exact:false})).toBeVisible();
  await dialog.getByRole('button',{name:'Cancel proposal'}).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([]);
  await trigger.click();
  await dialog.getByLabel(/New appointment date/).fill(alternateDay);
  const candidate=dialog.getByRole('button',{name:/Replacement Stylist/});
  await expect(candidate).toBeVisible();
  await expect(dialog.getByRole('button',{name:/Colour Stylist/})).toHaveCount(0);
  const send=dialog.getByRole('button',{name:'Send proposal to customer'});
  await candidate.focus();
  await candidate.press('Enter');
  await expect(send).toBeDisabled();
  await dialog.getByRole('button',{name:'Review selection'}).click();
  await expect(send).toBeEnabled();
  expect(writes).toEqual([]);
  await send.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  if(scenario==='conflict'){
    await expect(dialog.getByRole('alert')).toContainText('This slot is no longer available.');
    await expect(dialog.getByText('No available times for this service',{exact:false})).toBeVisible();
    await expect(send).toBeDisabled();
    expect(writes).toHaveLength(1);
    return;
  }
  await send.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('The original booking stays confirmed until the customer accepts.',{exact:false})).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toBe(writes[0]);
});
}

for(const scenario of ["success","retry","stale-version","foreign-row","unavailable-on-send","changed-after-review","expired","wrong-role"]){
  test("recovery shortcut validates and reviews before any proposal write: "+scenario,async({page})=>{
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.install({time:new Date("2026-12-08T18:00:00Z")});
    const tenant={id:"recovery-tenant",name:"Recovery Studio",role:scenario==="wrong-role"?"customer":"receptionist",
      timezone:"Asia/Kolkata",status:"active"};
    const session={session_id:"staff-recovery-session",user_id:"staff-user",expires_at:"2026-12-09T10:00:00Z",
      can_use_operations:true,can_use_queue:true};
    const original={id:"current-slot",tenant_id:tenant.id,business:tenant.name,category:"salon",timezone:tenant.timezone,
      service_id:"cut",service:"Cut",professional:"Original Stylist",starts_at:"2026-12-09T04:00:00Z",
      estimated_finish:"2026-12-09T04:30:00Z",upper_finish:"2026-12-09T04:45:00Z",allocation:"appointment",published:true,available:false};
    const next={...original,id:"matching-slot",professional:"Replacement Stylist",starts_at:"2026-12-09T19:00:00Z",available:true};
    const booked={id:"customer-booking",token_number:42,status:"confirmed",source:"self",version:3,slot:original};
    const writes=[],catalogDays=[],keys=[];
    let available=true,version=3;
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace("/api/v1","");
      if(req.method()!=="GET")writes.push({path,body:req.postDataJSON()});
      if(path==="/auth/web/session")return route.fulfill({json:session});
      if(path==="/tenants")return route.fulfill({json:{items:[tenant]}});
      if(path==="/services")return route.fulfill({json:{items:[]}});
      if(path==="/schedule/professionals"||path==="/schedule/slots")return route.fulfill({json:[]});
      if(path==="/schedule/reception-bookings")return route.fulfill({json:[{...booked,version}]});
      if(path==="/schedule/reception-bookings/customer-booking/recovery-options"){
        expect(req.method()).toBe("GET");
        expect(req.headers()["x-tenant-id"]).toBe(tenant.id);
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        return route.fulfill({json:{booking_id:booked.id,expected_version:scenario==="stale-version"?2:3,
          options:[{slot_id:next.id,professional:next.professional,branch:null,starts_at:next.starts_at,
            estimated_finish:next.estimated_finish,upper_finish:next.upper_finish,deadline_risk:"none"}]}});
      }
      if(path==="/schedule/catalog"){
        catalogDays.push(url.searchParams.get("day"));
        expect(url.searchParams.get("tenant_id")).toBe(tenant.id);
        expect(url.searchParams.get("service")).toBe("Cut");
        return route.fulfill({json:available?[
          scenario==="foreign-row"?{...next,tenant_id:"foreign"}:next,
          {...next,id:"wrong-service",service_id:"colour",service:"Colour",professional:"Other Stylist"},
        ]:[]});
      }
      if(path==="/schedule/reception-bookings/customer-booking/proposals"){
        expect(req.method()).toBe("POST");
        expect(req.headers()["x-tenant-id"]).toBe(tenant.id);
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        keys.push(req.headers()["idempotency-key"]);expect(keys.at(-1)).toBeTruthy();
        if(scenario==="retry"&&keys.length===1)return route.fulfill({status:503,json:{message:"Temporarily unavailable"}});
        return route.fulfill({status:201,json:{id:"proposal",booking_id:booked.id,current:original,replacement:next,
          expires_at:"2026-12-09T10:00:00Z",status:"pending"}});
      }
      return route.fulfill({status:404,json:{}});
    });
    await page.goto("/operations?tab=reservations");
    const trigger=page.getByRole("button",{name:"Find recovery options",exact:true});
    if(scenario==="wrong-role"){
      await expect(page.getByLabel("Active business")).toBeVisible();
      await expect(trigger).toHaveCount(0);expect(writes).toEqual([]);return;
    }
    await trigger.click();
    const recovery=page.getByRole("dialog",{name:"Recovery options"});
    await recovery.getByRole("button",{name:"Check alternatives"}).click();
    if(scenario==="stale-version"){
      await expect(recovery.getByRole("alert")).toContainText("This reservation changed");
      await expect(recovery.getByRole("button",{name:"Review as proposal"})).toHaveCount(0);
      expect(writes).toEqual([]);return;
    }
    await recovery.getByRole("button",{name:"Review as proposal"}).click();
    const dialog=page.getByRole("dialog",{name:"Propose a new time"});
    await expect(dialog).toBeVisible();
    await expect(recovery).toHaveCount(0);
    await expect(dialog.getByLabel(/New appointment date/)).toHaveValue("2026-12-10");
    const send=dialog.getByRole("button",{name:"Send proposal to customer"});
    await expect(send).toBeDisabled();
    if(scenario==="foreign-row"){
      await expect(dialog.getByText(/suggested replacement is no longer available/)).toBeVisible();
      expect(writes).toEqual([]);return;
    }
    const candidate=dialog.getByRole("button",{name:/Replacement Stylist/});
    await candidate.click();
    await expect(send).toBeDisabled();
    await dialog.getByRole("button",{name:"Review selection"}).click();
    await expect(send).toBeEnabled();
    expect(writes).toEqual([]);
    if(scenario==="changed-after-review"){
      version=4;
      await page.clock.fastForward(21_000);
      await expect(dialog).not.toBeVisible();
      expect(writes).toEqual([]);return;
    }
    if(scenario==="expired"){
      await page.clock.fastForward(61_000);
      // Polling may close a stale dialog; otherwise it must disable the send.
      await expect.poll(async()=>!(await dialog.isVisible())||await send.isDisabled()).toBe(true);
      expect(writes).toEqual([]);return;
    }
    if(scenario==="unavailable-on-send"){
      available=false;
      await send.click();
      await expect(dialog.getByRole("alert")).toContainText("reviewed replacement is no longer available");
      await expect(send).toBeDisabled();
      expect(writes).toEqual([]);return;
    }
    await send.click();
    if(scenario==="retry"){
      await expect(dialog.getByRole("alert")).toContainText("Temporarily unavailable");
      await send.click();
    }
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/The original booking stays confirmed until the customer accepts/)).toBeVisible();
    expect(catalogDays.every(day=>day==="2026-12-10")).toBe(true);
    const expected={path:"/schedule/reception-bookings/customer-booking/proposals",body:{slot_id:next.id,expected_version:3}};
    expect(writes).toEqual(scenario==="retry"?[expected,expected]:[expected]);
    if(scenario==="retry")expect(keys[1]).toBe(keys[0]);
  });
}
