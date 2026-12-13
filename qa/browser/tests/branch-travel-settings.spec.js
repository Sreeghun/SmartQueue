import {expect,test} from '@playwright/test';

const origin='11111111-1111-4111-8111-111111111111',destination='22222222-2222-4222-8222-222222222222',archived='33333333-3333-4333-8333-333333333333',unconfigured='44444444-4444-4444-8444-444444444444';
const tenant={id:'travel-fixture',name:'Sample Branch Studio',role:'manager',timezone:'UTC',status:'active'};
const session={session_id:'staff-fixture',user_id:'staff-user',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};

for(const width of [320,390,1280])test(`staff review one versioned travel direction and recover keyboard focus after a stale route at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  let originVersion=3, routeVersion=4;
  const writes=[], directionReads=[];
  const row=()=>({origin_branch_id:origin,destination_branch_id:destination,minutes:25,enabled:true,
    version:routeVersion,origin_branch_version:originVersion,destination_branch_version:6,
    configured_origin_branch_version:2,configured_destination_branch_version:6,state:'needs_reconfirmation'});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path==='/branches')return route.fulfill({json:{items:[
      {id:origin,name:'Central Studio',active:true,version:originVersion,timezone:'UTC'},
      {id:destination,name:'North Studio',active:true,version:6,timezone:'UTC'},
      {id:archived,name:'Old Studio',active:false,version:2,timezone:'UTC'},
      {id:unconfigured,name:'East Studio',active:true,version:1,timezone:'UTC'},
    ],next_cursor:null}});
    if(path.startsWith('/branch-travel/')){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(req.method()==='GET'){
        const selectedOrigin=path.split('/').at(-1);
        directionReads.push(selectedOrigin);
        const reverse={...row(),origin_branch_id:destination,destination_branch_id:origin,minutes:37,
          version:9,origin_branch_version:6,destination_branch_version:originVersion,
          configured_origin_branch_version:6,configured_destination_branch_version:3,state:originVersion===3?'active':'needs_reconfirmation'};
        return route.fulfill({json:{items:selectedOrigin===origin?[row()]:selectedOrigin===destination?[reverse]:[],next_destination:null}});
      }
      expect(path).toBe('/branch-travel/'+origin+'/'+destination);
      const data=req.postDataJSON();
      writes.push(data);
      if(writes.length===1){
        expect(data).toEqual({expected_version:4,expected_origin_branch_version:3,expected_destination_branch_version:6,minutes:25,enabled:true});
        originVersion=4;routeVersion=5;
        return route.fulfill({status:409,json:{code:'STALE_BRANCH_VERSION'}});
      }
      expect(data).toEqual({expected_version:5,expected_origin_branch_version:4,expected_destination_branch_version:6,minutes:28,enabled:true});
      return route.fulfill({json:{...row(),version:6,minutes:28,configured_origin_branch_version:4,state:'active'}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/operations?tab=locations');
  if(width<500)await page.addStyleTag({content:'html{font-size:150%!important}'});
  await page.getByText('Branch travel settings',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Directed branch travel'});
  const from=panel.getByLabel('Origin branch');
  const to=panel.getByLabel('Destination branch');
  await from.selectOption(destination);
  await to.selectOption(unconfigured);
  await expect(panel.getByText(/Missing routes are not usable/)).toBeVisible();
  await expect(panel.getByRole('button',{name:'Review travel change'})).toBeDisabled();
  await to.selectOption(origin);
  await expect(panel.getByText('Saved direction: 37 minutes · Confirmed')).toBeVisible();
  await from.selectOption(origin);
  await to.selectOption(archived);
  await expect(panel.getByText(/Archived branches are read-only/)).toBeVisible();
  await expect(panel.getByLabel(/Travel minutes/)).toBeDisabled();
  await to.selectOption(destination);
  const review=panel.getByRole('button',{name:'Review reconfirmation'});
  const confirmation=panel.getByRole('group',{name:'Confirm directed travel change'});
  const confirm=panel.getByRole('button',{name:'Confirm travel change',exact:true});
  const cancel=panel.getByRole('button',{name:'Cancel travel change'});
  const refresh=panel.getByRole('button',{name:'Refresh branch travel'});
  await review.focus();
  await page.keyboard.press('Enter');
  await expect(confirmation).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(review).toBeFocused();
  expect(writes).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(confirmation).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('The direction or a branch changed');
  expect(writes).toHaveLength(1);
  await expect(refresh).toBeFocused();
  await expect(confirmation).toHaveCount(0);
  if(width===390&&process.env.WINTERFELL_TRAVEL_EVIDENCE)
    await page.screenshot({path:process.env.WINTERFELL_TRAVEL_EVIDENCE});
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Saved direction: 25 minutes · Needs reconfirmation')).toBeVisible();
  await panel.getByLabel(/Travel minutes/).fill('28');
  await panel.getByRole('button',{name:'Review reconfirmation'}).click();
  await expect(panel.getByText(/Confirm 28 minutes from Central Studio to North Studio/)).toBeVisible();
  expect(writes).toHaveLength(1);
  await panel.getByRole('button',{name:'Confirm travel change',exact:true}).click();
  await expect(panel.getByText('Travel direction confirmed. Existing bookings are unchanged.')).toBeFocused();
  await expect(panel.getByText('Saved direction: 28 minutes · Confirmed')).toBeVisible();
  expect(writes).toHaveLength(2);
  const readsBeforeReverse=directionReads.length;
  await from.selectOption(destination);
  await to.selectOption(origin);
  await expect(panel.getByText('Saved direction: 37 minutes · Needs reconfirmation')).toBeVisible();
  await expect(panel.getByLabel(/Travel minutes/)).toHaveValue('37');
  expect(directionReads.slice(readsBeforeReverse)).toEqual([destination]);
  expect(writes).toHaveLength(2);
});
