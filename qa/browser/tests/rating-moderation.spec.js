import {expect,test} from '@playwright/test';

test.skip(process.env.SMARTQUEUE_TEST_RATING_MODERATION_UI!=='1','Requires the explicit local rating-moderation UI flag.');

test('independent reviewer confirms a reason to hide and restore a synthetic rating',async({page},info)=>{
  const session={session_id:'rating-review-fixture',expires_at:new Date(Date.now()+3600000).toISOString()};
  let rating={review_ref:'da3b7c36-1a74-40e9-9362-4a6f6ac13150',business:'Sample studio',stars:2,hidden:false,review_version:1};
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(), routePath=new URL(req.url()).pathname;
    if(routePath.endsWith('/auth/web/session'))return route.fulfill({json:session});
    if(req.headers()['x-winterfell-session']!==session.session_id)return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
    if(routePath.endsWith('/platform/rating-moderation'))return route.fulfill({json:[rating]});
    if(routePath.endsWith('/platform/rating-moderation/'+rating.review_ref+'/decision')){
      const change=req.postDataJSON();writes.push(change);
      rating={...rating,hidden:change.hidden,review_version:rating.review_version+1};
      return route.fulfill({json:rating});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/platform-rating-moderation');
  await page.getByRole('button',{name:'Review hide'}).click();
  const confirm=page.getByRole('form',{name:'Confirm rating decision'});
  await expect(confirm.getByRole('button',{name:'Confirm hide'})).toBeDisabled();
  await confirm.getByLabel('Moderation reason').selectOption('integrity_issue');
  await confirm.getByRole('button',{name:'Cancel'}).click();
  expect(writes).toEqual([]);
  await page.getByRole('button',{name:'Review hide'}).click();
  await confirm.getByLabel('Moderation reason').selectOption('integrity_issue');
  await confirm.getByRole('button',{name:'Confirm hide'}).click();
  await expect(page.getByText('2 of 5 stars · Hidden')).toBeVisible();
  await page.locator('main').screenshot({path:info.outputPath('test-rating-review.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Review restore'}).click();
  await confirm.getByLabel('Moderation reason').selectOption('restored_after_review');
  await confirm.getByRole('button',{name:'Confirm restore'}).click();
  await expect(page.getByText('2 of 5 stars · Public')).toBeVisible();
  expect(writes).toEqual([{hidden:true,reason:'integrity_issue',expected_version:1},
    {hidden:false,reason:'restored_after_review',expected_version:2}]);
});
