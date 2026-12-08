import {expect,test} from '@playwright/test';

const endpoint='/schedule/appointment-queue-policy';
const tenant={id:'queue-policy-tenant',name:'Queue Policy Studio',timezone:'UTC',status:'active'};
const session={session_id:'policy-manager-session',user_id:'manager-user',
  expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:true,can_use_queue:true};
const policy=(a,b,version)=>({arrival_grace_minutes:a,business_recovery_grace_minutes:b,version});

async function fixture(page,role,onPolicy){
  const other={...tenant,id:'other-queue-policy-tenant',name:'Other Studio',role};
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[{...tenant,role},other]}});
    if(path===endpoint)return onPolicy(route,req);
    expect(req.method()).toBe('GET');
    if(path==='/services'||path==='/branches')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/appointment-closures')return route.fulfill({json:{days:[],timezone:'UTC'}});
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=configuration');
  await expect(page.getByLabel('Active business')).toHaveValue(tenant.id);
}

test('manager revises grace by version, recovers from stale settings, and switches tenant safely',async({page},info)=>{
  const calls=[];
  await page.emulateMedia({reducedMotion:'reduce'});
  await fixture(page,'manager',async(route,req)=>{
    const scope=req.headers()['x-tenant-id'];
    expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    calls.push({method:req.method(),scope});
    if(req.method()==='GET'){
      const reads=calls.filter(x=>x.method==='GET'&&x.scope===scope);
      return route.fulfill({json:scope===tenant.id?(reads.length===1?policy(10,10,1):policy(20,30,2)):policy(35,45,1)});
    }
    const writes=calls.filter(x=>x.method==='PUT');
    expect(scope).toBe(tenant.id);
    const body=req.postDataJSON();
    if(writes.length===1){
      expect(body).toEqual({arrival_grace_minutes:15,business_recovery_grace_minutes:25,expected_version:1});
      return route.fulfill({status:409,json:{code:'STALE_VERSION',message:'Refresh'}});
    }
    expect(body).toEqual({arrival_grace_minutes:25,business_recovery_grace_minutes:35,expected_version:2});
    return route.fulfill({json:policy(25,35,3)});
  });
  const title=page.getByText('Appointment no-show grace',{exact:true});
  await expect(title).toBeVisible();
  expect(calls).toEqual([]);
  await title.click();
  const a=page.getByLabel('Arrival grace (minutes)');
  const b=page.getByLabel('Business recovery grace (minutes)');
  const save=page.getByRole('button',{name:'Save grace settings'});
  await expect(a).toHaveValue('10');
  await expect(save).toBeDisabled();
  await a.fill('4');
  await save.click();
  expect(calls.filter(x=>x.method==='PUT')).toHaveLength(0);
  await a.fill('15');
  await b.fill('25');
  await save.click();
  await expect(page.getByRole('alert').filter({hasText:'Someone changed'})).toContainText('Someone changed these settings.');
  await expect(save).toBeDisabled();
  await page.getByRole('button',{name:'Load current settings'}).click();
  await expect(a).toHaveValue('20');
  await expect(b).toHaveValue('30');
  await a.fill('25');
  await b.fill('35');
  await save.click();
  await expect(page.getByRole('status').filter({hasText:'Appointment grace settings saved.'})).toBeVisible();
  await expect(save).toBeDisabled();
  if(process.env.SMARTQUEUE_POLICY_SCREENSHOT){
    await page.locator('details').filter({has:title}).screenshot({path:info.outputPath('appointment-queue-policy.png')});
  }
  await page.getByLabel('Active business').selectOption('other-queue-policy-tenant');
  await expect(a).toBeHidden();
  await title.click();
  await expect(a).toHaveValue('35');
  await expect(b).toHaveValue('45');
  expect(calls.map(x=>x.method)).toEqual(['GET','PUT','GET','PUT','GET']);
});

test('receptionist cannot view or call the configuration form',async({page})=>{
  await fixture(page,'receptionist',async()=>{throw new Error('Restricted policy should not be requested');});
  await expect(page.getByText('Appointment no-show grace',{exact:true})).toHaveCount(0);
});
