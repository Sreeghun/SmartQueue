import {expect,test} from '@playwright/test';
test.skip(process.env.SMARTQUEUE_TEST_RATING_MODERATION_UI!=='1','Requires a local test flag.');

test('an owner files a dispute and an independent reviewer explicitly resolves it',async({page},info)=>{
  const session={session_id:'dispute-fixture',user_id:'sample',expires_at:new Date(Date.now()+3600000).toISOString(),
    can_use_operations:true,can_use_queue:true};
  const tenant={id:'sample-dispute-tenant',name:'Sample studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
  const review_ref='da3b7c36-1a74-40e9-9362-4a6f6ac13150';
  const rating={review_ref,rating_version:1,stars:2};
  let report=null;
  const mutations=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname.slice('/api/v1'.length);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')
      return route.fulfill({json:[]});
    if(path==='/platform/rating-moderation')return route.fulfill({json:[]});
    if(path.startsWith('/staff/rating-disputes')){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      if(path.endsWith('/ratings'))return route.fulfill({json:[rating]});
      if(req.method()==='GET')return route.fulfill({json:report?[report]:[]});
      expect(req.method()).toBe('PUT');
      mutations.push(req.postDataJSON());
      report={...rating,reason:'integrity_concern',disposition:null,submitted_at:new Date().toISOString()};
      return route.fulfill({json:report});
    }
    if(path.startsWith('/platform/rating-disputes')){
      if(req.method()==='GET')return route.fulfill({json:report&&!report.disposition?
        [{...report,business:tenant.name,can_hide:true}]:[]});
      expect(req.method()).toBe('PUT');
      mutations.push(req.postDataJSON());
      report={...report,disposition:'hidden'};
      return route.fulfill({json:report});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=business-profile');
  await page.getByText('Report a rating (test only)',{exact:true}).click();
  await page.getByRole('button',{name:'Review report'}).click();
  await page.getByRole('combobox',{name:'Reason for reporting'}).selectOption('integrity_concern');
  expect(mutations).toEqual([]);
  await page.getByRole('button',{name:'Confirm report'}).click();
  await expect(page.getByText('Report filed. The public rating did not change.')).toBeVisible();
  await expect(page.getByText(/Awaiting independent review/)).toBeVisible();
  await page.goto('/platform-rating-moderation');
  await page.getByText('Rating dispute queue (test only)',{exact:true}).click();
  await page.getByRole('button',{name:'Review dispute'}).click();
  await page.getByRole('combobox',{name:'Dispute resolution'}).selectOption('hide');
  expect(mutations).toEqual([{rating_version:1,reason:'integrity_concern'}]);
  await page.locator('details').filter({has:page.getByText('Rating dispute queue (test only)',{exact:true})})
    .screenshot({path:info.outputPath('winterfell-rating-dispute-review.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Confirm resolution'}).click();
  await expect(page.getByText('Independent review recorded.')).toBeVisible();
  await expect(page.getByText('No eligible reports to review.')).toBeVisible();
  expect(mutations).toEqual([{rating_version:1,reason:'integrity_concern'},{rating_version:1,decision:'hide'}]);
});
