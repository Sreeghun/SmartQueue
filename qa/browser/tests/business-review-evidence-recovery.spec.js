import {expect,test} from '@playwright/test';

test.skip(process.env.SMARTQUEUE_VERIFY_LOCAL_BUSINESS_RESULT!=='1','Requires explicit local development reviewer UI.');

test('reviewer retries failed synthetic evidence in place before deliberately recording approval',async({page},info)=>{
  await page.setViewportSize({width:320,height:760});
  await page.emulateMedia({reducedMotion:'reduce'});
  const session={session_id:'business-evidence-reviewer',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:false,can_use_queue:false};
  const id='a86ac5ae-60f1-4d0e-890e-34e993bfc609';
  const business={tenant_id:id,business_name:'Sample Studio',business_slug:'sample-studio',
    business_category:'salon',submitted_at:'2026-12-09T06:00:00Z'};
  const path='/platform/business-verification';
  let reads=0,release;
  const response=new Promise(resolve=>{release=resolve;});
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),endpoint=new URL(req.url()).pathname.replace('/api/v1','');
    if(endpoint==='/auth/web/session')return route.fulfill({json:session});
    if(endpoint.startsWith(path)){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(req.headers()['x-tenant-id']).toBeUndefined();
    }
    if(endpoint===path+'/pending')return route.fulfill({json:writes.length?[]:[business]});
    if(endpoint===path+'/requests/'+id+'/evidence'){
      expect(req.method()).toBe('GET');
      if(++reads===1)return route.fulfill({status:503,json:{code:'UNAVAILABLE'}});
      await response;
      return route.fulfill({json:{evidence:{registry_reference:'TEST-ABC12345'}}});
    }
    if(endpoint===path+'/requests/'+id+'/decision'){
      expect(req.method()).toBe('POST');
      writes.push(req.postDataJSON());
      return route.fulfill({json:{...writes[0],decided_at:'2026-12-09T07:00:00Z'}});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/platform-verification');
  const open=page.getByRole('button',{name:'Review for approval'});
  await open.click();
  const panel=page.getByRole('region',{name:'Confirm test approval'});
  const reason=panel.getByLabel('Decision reason');
  const submit=panel.getByRole('button',{name:'Record test decision'});
  const retry=panel.getByRole('button',{name:'Retry evidence check'});
  await expect(panel.getByRole('status')).toHaveText('Could not confirm the submitted evidence.');
  await reason.selectOption('details_confirmed');
  await expect(submit).toBeDisabled();
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('Checking synthetic evidence…');
  await expect(retry).toBeDisabled();
  await expect(retry).toBeFocused();
  expect(writes).toEqual([]);
  release();
  await expect(panel.getByRole('status')).toHaveText('Synthetic registry reference: TEST-ABC12345');
  await expect(reason).toBeFocused();
  await expect(reason).toHaveValue('details_confirmed');
  await expect(submit).toBeEnabled();
  expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await panel.screenshot({path:info.outputPath('business-review-evidence-recovered-320.png'),animations:'disabled'});
  expect(writes).toEqual([]);
  await submit.click();
  await expect(page.getByText('No pending requests for this reviewer.')).toBeVisible();
  expect(writes).toEqual([{decision:'approved',reason:'details_confirmed'}]);
  expect(reads).toBe(2);
});
