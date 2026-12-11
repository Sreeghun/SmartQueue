import {expect,test} from '@playwright/test';

const enabled=process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_ONBOARDING_DRAFT_TEST==='true';
const application={id:'33333333-4444-4555-8111-222222222222',name:'Synthetic Willow & Gold Studio',slug:'willow-studio',
  category:'salon',timezone:'Asia/Kolkata',role:'owner',status:'pending'};
const another={...application,id:'44444444-4444-4555-8111-222222222222',name:'Synthetic active tenant',slug:'active-studio',status:'active'};
const session={session_id:'test-preparation-session',user_id:'synthetic-owner',expires_at:'2099-05-01T00:00:00Z',
  can_use_operations:false,can_use_queue:false};
async function fixture(page,draft){
  const reads=[];
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname;
    if(req.method()!=='GET'){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path.endsWith('/auth/web/session'))return route.fulfill({json:session});
    if(path.endsWith('/tenants'))return route.fulfill({json:{items:[application,another],next_cursor:null}});
    if(path.endsWith('/preparation-draft')){
      reads.push(path);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      return draft(route);
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/account#business-application');
  const panel=page.getByRole('region',{name:'Apply for a business workspace'});
  await expect(panel.getByText(application.name,{exact:true})).toBeVisible();
  return {panel,reads,writes};
}

for(const width of [320,390,1280])test(`owner opens only the matching read-only preparation snapshot at ${width}`,async({page},info)=>{
  await page.setViewportSize({width,height:880});
  await page.emulateMedia({reducedMotion:'reduce'});
  const {panel,reads,writes}=await fixture(page,route=>route.fulfill({json:{
    application_id:application.id,revision:2,completed_steps:['business_basics','services'],
  }}));
  const button=panel.getByRole('button',{name:'View saved setup'});
  expect(reads).toEqual([]);
  if(!enabled){await expect(button).toHaveCount(0);return;}
  if(width<500)await page.addStyleTag({content:'html{font-size:150%!important}'});
  await expect(button).toHaveCount(1);
  await button.press('Enter');
  await expect(panel.getByRole('status')).toContainText('2 of 4 steps ready.');
  await expect(panel.getByText('Business basics',{exact:true})).toBeVisible();
  expect(reads).toEqual([`/api/v1/business-applications/${application.id}/preparation-draft`]);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const close=panel.getByRole('button',{name:'Close saved setup'});
  expect((await close.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(close).toBeFocused();
  if(width===390)await panel.locator('article').screenshot({path:info.outputPath('saved-setup-test-data.png'),animations:'disabled'});
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect(panel.getByText('Business basics',{exact:true})).toHaveCount(0);
  await expect(button).toBeVisible();
});

test('invalid snapshot never shows progress and each check uses a new read',async({page})=>{
  test.skip(!enabled,'Requires the opt-in test build.');
  let n=0;
  const {panel,reads,writes}=await fixture(page,route=>route.fulfill({json:{
    application_id:++n===1?another.id:application.id,revision:n===2?Number.MAX_SAFE_INTEGER+1:2,completed_steps:['staff_setup'],
  }}));
  for(let attempt=0;attempt<2;attempt++){
    await panel.getByRole('button',{name:'View saved setup'}).click();
    await expect(panel.getByRole('status')).toHaveText('Saved setup is unavailable. No changes were made.');
    await expect(panel.getByText('Staff setup',{exact:true})).toHaveCount(0);
    await panel.getByRole('button',{name:'Close saved setup'}).click();
  }
  expect(reads).toHaveLength(2);
  expect(writes).toHaveLength(0);
});

test('leaving the page invalidates an in-flight snapshot and does not refetch on return',async({page})=>{
  test.skip(!enabled,'Requires the opt-in test build.');
  let allow;
  const blocked=new Promise(resolve=>{allow=resolve;});
  const {panel,reads,writes}=await fixture(page,async route=>{
    await blocked;
    await route.fulfill({json:{application_id:application.id,revision:1,completed_steps:['services']}}).catch(()=>{});
  });
  await panel.getByRole('button',{name:'View saved setup'}).click();
  await expect.poll(()=>reads.length).toBe(1);
  await expect(panel.getByRole('status')).toHaveText('Checking saved setup…');
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  allow();
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await expect(panel.getByRole('button',{name:'View saved setup'})).toBeVisible();
  await expect(panel.getByText('Services',{exact:true})).toHaveCount(0);
  expect(reads).toHaveLength(1);
  expect(writes).toHaveLength(0);
});
