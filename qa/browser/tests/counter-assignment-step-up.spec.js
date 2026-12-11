import {expect,test} from '@playwright/test';

const counter='3e21dd28-1674-48b0-afdf-9dce983226dd',member='aea220b0-6645-4b6c-81aa-19601327fd2a',tenant='tenant-a';
const path='/queue/counters/'+counter+'/assignments/'+member;
const grant='g'.repeat(43);

async function setup(page,{delay=false,ordinary=false}={}){
  const calls=[];
  let assigned=false,release,failReload=false;
  const paused=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const url=new URL(req.url()).pathname.slice('/api/v1'.length);
    if(url==='/auth/web/session')return route.fulfill({json:{session_id:'session-a',user_id:'owner-a',
      expires_at:'2099-01-01T00:00:00Z',can_use_queue:true,can_use_operations:true}});
    if(url==='/tenants')return route.fulfill({json:{items:[{id:tenant,name:'Sample studio',role:'owner',status:'active',timezone:'Asia/Kolkata'}]}});
    if(url==='/services')return route.fulfill({json:{items:[]}});
    if(url==='/queue/counter-staff')return route.fulfill({json:[{user_id:member,role:'counter_staff'}]});
    if(url==='/queue/counters'){
      if(failReload){
        failReload=false;
        return route.fulfill({status:503,json:{message:'Counter list unavailable.'}});
      }
      return route.fulfill({json:[{id:counter,name:'Front desk',service_id:'service-a',
        assigned_user_ids:assigned?[member]:[]}]});
    }
    if(url===path+'/step-up'){
      calls.push('code');
      expect(req.method()).toBe('POST');
      expect(req.postDataJSON()).toEqual({code:'123456'});
      expect(req.headers()['x-winterfell-staff-approval']).toBeUndefined();
      if(delay)await paused;
      await route.fulfill({json:{grant,expires_at:new Date(Date.now()+120000).toISOString()}}).catch(()=>{});
      return;
    }
    if(url===path){
      expect(req.method()).toBe('PUT');
      expect(req.postDataJSON()).toEqual({assigned:true});
      expect(req.headers()['x-tenant-id']).toBe(tenant);
      expect(req.headers()['x-winterfell-session']).toBe('session-a');
      if(ordinary){
        expect(req.headers()['x-winterfell-staff-approval']).toBeUndefined();
        calls.push('assign');assigned=true;failReload=true;
        return route.fulfill({json:{assigned:true}});
      }
      if(!req.headers()['x-winterfell-staff-approval']){
        calls.push('request');
        return route.fulfill({status:403,json:{code:'STAFF_STEP_UP_REQUIRED',message:'Approval required.'}});
      }
      expect(req.headers()['x-winterfell-staff-approval']).toBe(grant);
      calls.push('assign');assigned=true;
      return route.fulfill({json:{assigned:true}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=service-counters');
  await page.getByLabel('Staff for Front desk').selectOption(member);
  await page.getByRole('button',{name:'Assign staff',exact:true}).click();
  const form=page.getByRole('form',{name:'Approve counter assignment'});
  if(!ordinary)await expect(form).toBeVisible();
  return {form,calls,release};
}

test('confirms the exact counter assignment with a masked single-use code',async({page},info)=>{
  const {form,calls}=await setup(page);
  await expect(form).toContainText('Sample studio · Front desk · counter staff / aea220b0');
  const input=form.getByLabel('Authenticator code');
  await expect(input).toHaveAttribute('type','password');
  await expect(input).toBeFocused();
  await form.screenshot({path:info.outputPath('counter-assignment-approval.png'),animations:'disabled'});
  await input.fill('123456');
  await form.getByRole('button',{name:'Verify and assign staff'}).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('status').filter({hasText:'Staff assigned.'})).toBeVisible();
  expect(calls).toEqual(['request','code','assign']);
});

test('cancel while verification is pending never submits the assignment',async({page})=>{
  const {form,calls,release}=await setup(page,{delay:true});
  await form.getByLabel('Authenticator code').fill('123456');
  await form.getByRole('button',{name:'Verify and assign staff'}).click();
  await expect.poll(()=>calls).toEqual(['request','code']);
  await form.getByRole('button',{name:'Cancel assignment'}).click();
  release();
  await expect(form).toHaveCount(0);
  await expect(page.getByText('No assigned staff.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Assign staff',exact:true})).toBeFocused();
  await page.unrouteAll({behavior:'wait'});
  expect(calls).toEqual(['request','code']);
});

for (const [width, cancelWith] of [[320, 'Escape'], [390, 'button']]) {
  test(`cancelling the approval returns to the same staff choice at ${width}px`, async ({page},info)=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    const {form,calls}=await setup(page);
    await page.addStyleTag({content:'html {font-size:150%}'});
    const input=form.getByLabel('Authenticator code');
    await expect(input).toBeFocused();
    await input.fill('123456');
    if(cancelWith==='Escape')await input.press('Escape');
    else await form.getByRole('button',{name:'Cancel assignment'}).press('Enter');
    await expect(form).toHaveCount(0);
    await expect(page.getByLabel('Staff for Front desk')).toHaveValue(member);
    await expect(page.getByRole('button',{name:'Assign staff',exact:true})).toBeFocused();
    expect(calls).toEqual(['request']);
    if(width===390)await page.locator('article').filter({has:page.getByRole('heading',{name:'Front desk'})}).screenshot({path:info.outputPath('counter-assignment-focus-restored.png'),animations:'disabled'});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}


for(const width of [320,390]){
  test(`accepted assignment with unavailable roster can be checked without resubmitting at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    const {calls}=await setup(page,{ordinary:true});
    await page.addStyleTag({content:'html {font-size:150%}'});
    const message=page.getByRole('status').filter({hasText:'The change was accepted'});
    await expect(message).toBeVisible();
    await expect(page.getByText('Staff assigned.',{exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Assign staff',exact:true})).toHaveCount(0);
    const refresh=page.getByRole('button',{name:'Refresh counters'});
    if(width===390)await page.locator('#service-counters').screenshot({path:info.outputPath('counter-roster-unavailable.png'),animations:'disabled'});
    await refresh.press('Enter');
    await expect(page.getByRole('button',{name:'Remove aea220b0 from Front desk'})).toBeVisible();
    await expect(message).toHaveCount(0);
    await expect(refresh).toBeFocused();
    expect(calls).toEqual(['assign']);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
