import {expect,test} from '@playwright/test';

const enabled=process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_ONBOARDING_DRAFT_TEST==='true';
const application={id:'33333333-4444-4555-8111-222222222222',name:'Synthetic Willow & Gold Studio',slug:'willow-studio',
  category:'salon',timezone:'Asia/Kolkata',role:'owner',status:'pending'};
const another={...application,id:'44444444-4444-4555-8111-222222222222',name:'Synthetic active tenant',slug:'active-studio',status:'active'};
const session={session_id:'test-preparation-session',user_id:'synthetic-owner',expires_at:'2099-05-01T00:00:00Z',
  can_use_operations:false,can_use_queue:false};
async function fixture(page,draft,save){
  const reads=[];
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname;
    if(req.method()!=='GET'){
      writes.push({path,method:req.method(),body:req.postDataJSON(),ref:req.headers()['x-winterfell-session']});
      return save?save(route):route.fulfill({status:405,json:{}});
    }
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

for(const width of [320,390,1280])test(`owner opens only the matching preparation snapshot at ${width}`,async({page},info)=>{
  await page.setViewportSize({width,height:880});
  await page.emulateMedia({reducedMotion:'reduce'});
  const {panel,reads,writes}=await fixture(page,route=>route.fulfill({json:{
    application_id:application.id,revision:2,completed_steps:['business_basics','services'],
  }}));
  const button=panel.getByRole('button',{name:'View saved setup'});
  expect(reads).toEqual([]);
  if(!enabled){await expect(button).toHaveCount(0);return;}
  await page.addStyleTag({content:`html{font-size:${width<500?175:150}%!important}`});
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
  const resume=panel.getByRole('button',{name:'Continue checklist'});
  const next=panel.getByRole('checkbox',{name:'Operating hours'});
  await expect(resume).toHaveAccessibleDescription('Next step in your saved setup: Operating hours.');
  await page.keyboard.press('Tab');
  await expect(resume).toBeFocused();
  expect(await resume.evaluate(el=>{
    const r=el.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return r.height>=44&&r.left>=4&&r.right<=innerWidth-4&&el.contains(target);
  })).toBe(true);
  if(width===390){
    await resume.evaluate(button=>button.scrollIntoView({block:'center'}));
    await page.screenshot({path:info.outputPath('saved-preparation-next-step.png'),animations:'disabled'});
  }
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  await expect(next).not.toBeChecked();
  expect(reads).toHaveLength(1);
  expect(writes).toEqual([]);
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


test('synthetic owner changes steps once with a verified exact receipt',async({page},info)=>{
  test.skip(!enabled,'Requires the opt-in test build.');
  await page.setViewportSize({width:390,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  let finish;
  const saving=new Promise(resolve=>{finish=resolve;});
  const {panel,writes}=await fixture(page,route=>route.fulfill({json:{
    application_id:application.id,revision:2,completed_steps:['services'],
  }}),async route=>{
    await saving;
    return route.fulfill({json:{application_id:application.id,revision:3,completed_steps:['services','business_basics']}});
  });
  await page.addStyleTag({content:'html{font-size:150%!important}'});
  await panel.getByRole('button',{name:'View saved setup'}).press('Enter');
  const name=panel.getByRole('checkbox',{name:'Business basics'});
  const services=panel.getByRole('checkbox',{name:'Services'});
  const save=panel.getByRole('button',{name:'Save setup checklist'});
  await expect(services).toBeChecked();
  await expect(save).toHaveAttribute('aria-disabled','true');
  await name.press('Space');
  await expect(name).toBeChecked();
  await expect(save).toHaveAttribute('aria-disabled','false');
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const labelBox=await name.locator('..').boundingBox();
  const saveBox=await save.boundingBox();
  expect(labelBox.height).toBeGreaterThanOrEqual(44);
  expect(saveBox.height).toBeGreaterThanOrEqual(44);
  await panel.locator('article').screenshot({path:info.outputPath('editable-saved-setup-test-data.png'),animations:'disabled'});
  await save.press('Enter');
  await expect(panel.getByRole('status')).toContainText('Saving setup checklist');
  await save.press('Enter');
  finish();
  await expect(panel.getByRole('status')).toContainText('Setup checklist saved.');
  await expect(panel.getByRole('status')).toContainText('2 of 4 steps ready.');
  await expect(save).toBeFocused();
  expect(writes).toEqual([{path:`/api/v1/business-applications/${application.id}/preparation-draft`,method:'PUT',
    ref:session.session_id,body:{expected_revision:2,completed_steps:['business_basics','services']}}]);
});

for(const outcome of ['conflict','mismatch'])test(`save ${outcome} hides stale steps and requires a new read`,async({page})=>{
  test.skip(!enabled,'Requires the opt-in test build.');
  let count=0;
  const {panel,reads,writes}=await fixture(page,route=>route.fulfill({json:{
    application_id:application.id,revision:2+count++,completed_steps:[],
  }}),route=>outcome==='conflict'?route.fulfill({status:409,json:{code:'DRAFT_REVISION_CONFLICT'}}):
    route.fulfill({json:{application_id:application.id,revision:3,completed_steps:['staff_setup']}}));
  await panel.getByRole('button',{name:'View saved setup'}).click();
  const step=panel.getByRole('checkbox',{name:'Business basics'});
  await step.check();
  await panel.getByRole('button',{name:'Save setup checklist'}).press('Enter');
  const reload=panel.getByRole('button',{name:'Reload saved setup'});
  await expect(reload).toBeFocused();
  await expect(panel.getByRole('alert')).toContainText(/Reload/);
  await expect(step).toHaveCount(0);
  expect(reads).toHaveLength(1);
  expect(writes).toHaveLength(1);
  await reload.press('Enter');
  await expect(step).not.toBeChecked();
  await expect(panel.getByRole('button',{name:'Close saved setup'})).toBeFocused();
  expect(reads).toHaveLength(2);
  expect(writes).toHaveLength(1);
});

test('completed saved setup offers no next step and leaves application status unchanged',async({page})=>{
  test.skip(!enabled,'Requires the opt-in test build.');
  const {panel,reads,writes}=await fixture(page,route=>route.fulfill({json:{
    application_id:application.id,revision:8,completed_steps:['business_basics','operating_hours','services','staff_setup'],
  }}));
  await panel.getByRole('button',{name:'View saved setup'}).press('Enter');
  await expect(panel.getByText('All preparation steps are marked ready. Your application status is unchanged.')).toBeVisible();
  await expect(panel.getByRole('button',{name:'Continue checklist'})).toBeHidden();
  await expect(panel.getByText('Pending verification',{exact:true})).toBeVisible();
  await expect(panel.getByText('Workspace not active',{exact:true})).toBeVisible();
  expect(reads).toHaveLength(1);
  expect(writes).toEqual([]);
});

for(const width of [320,390])test(`unavailable setup can be checked again in place at ${width}px`,async({page},info)=>{
  test.skip(!enabled,'Requires the opt-in test build.');
  await page.setViewportSize({width,height:880});
  await page.emulateMedia({reducedMotion:'reduce'});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  let attempt=0;
  const {panel,reads,writes}=await fixture(page,async route=>{
    if(++attempt===1)return route.fulfill({status:503,json:{}});
    await pending;
    return route.fulfill({json:{application_id:application.id,revision:3,completed_steps:['services']}});
  });
  await page.addStyleTag({content:'html{font-size:175%!important}'});
  await panel.getByRole('button',{name:'View saved setup'}).press('Enter');
  const retry=panel.getByRole('button',{name:'Check saved setup again'});
  const toggle=panel.getByRole('button',{name:'Close saved setup'});
  await expect(panel.getByRole('status')).toContainText('Saved setup is unavailable.');
  await expect(panel.getByRole('checkbox')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(retry).toBeFocused();
  expect(await retry.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.height>=44&&r.left>=4&&r.right<=innerWidth-4&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })).toBe(true);
  if(width===390)await panel.locator('article').screenshot({path:info.outputPath('saved-setup-read-recovery.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('Checking saved setup…');
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute('aria-disabled','true');
  await page.keyboard.press('Enter');
  await expect.poll(()=>reads.length).toBe(2);
  const other=page.getByRole('link',{name:'Customer view',exact:true}).first();
  if(width===390){
    await other.focus();
    await expect(other).toBeFocused();
  }
  release();
  await expect(panel.getByRole('checkbox',{name:'Services'})).toBeChecked();
  await expect(width===320?toggle:other).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(reads).toHaveLength(2);
  expect(writes).toEqual([]);
});
