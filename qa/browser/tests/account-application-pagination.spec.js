import {expect,test} from '@playwright/test';

const session={session_id:'application-page-fixture',user_id:'synthetic-owner',
  expires_at:'2099-05-01T00:00:00Z',can_use_operations:false,can_use_queue:false};
const first={id:'11111111-4444-4555-8111-222222222222',role:'manager',status:'active',
  name:'Synthetic workspace',slug:'sample-workspace',category:'salon',timezone:'Asia/Kolkata'};
const pending={...first,id:'33333333-4444-4555-8111-222222222222',role:'owner',status:'pending',
  name:'Synthetic second-page applicant',slug:'sample-applicant'};
const cursor='opaque+synthetic/next=';

for(const width of [320,390])test(`pending business on the next page never opens a duplicate form at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:850});
  await page.emulateMedia({reducedMotion:'reduce'});
  const cursors=[],writes=[];
  let fail=true;
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=='GET')writes.push(request.method());
    if(url.pathname.endsWith('/auth/web/session'))return route.fulfill({json:session});
    if(url.pathname.endsWith('/tenants')){
      expect(request.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(url.searchParams.get('limit')).toBe('100');
      const next=url.searchParams.get('cursor');
      cursors.push(next);
      if(next===null)return route.fulfill({json:{items:[first],next_cursor:cursor}});
      expect(next).toBe(cursor);
      if(fail)return route.fulfill({json:{items:[pending],next_cursor:cursor}});
      return route.fulfill({json:{items:[pending],next_cursor:null}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/account');
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const panel=page.getByRole('region',{name:'Apply for a business workspace'});
  await expect(panel.getByText('Application list unavailable.')).toBeVisible();
  await expect(panel.getByText(pending.name)).toHaveCount(0);
  const submit=panel.getByRole('button',{name:'Submit business application'});
  await expect(submit).toHaveCount(0);
  fail=false;
  await panel.getByRole('button',{name:'Refresh applications'}).press('Enter');
  await expect(panel.getByText(pending.name)).toBeVisible();
  await expect(panel.getByRole('heading',{name:'Pending business applications'})).toBeFocused();
  await expect(submit).toHaveCount(0);
  const other=panel.getByRole('button',{name:'Apply for a different business'});
  await other.press('Enter');
  await expect(panel.getByLabel('Business name')).toBeFocused();
  await expect(submit).toBeVisible();
  expect(cursors).toEqual([null,cursor,null,cursor]);
  expect(writes).toEqual([]);
  expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
});
