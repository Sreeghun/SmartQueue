import {expect,test} from '@playwright/test';

const origin='11111111-1111-4111-8111-111111111111',destination='22222222-2222-4222-8222-222222222222',archived='33333333-3333-4333-8333-333333333333';
const tenant={id:'travel-fixture',name:'Sample Branch Studio',role:'manager',timezone:'UTC',status:'active'};
const session={session_id:'staff-fixture',user_id:'staff-user',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};

test('staff review one versioned travel direction and must refresh after a stale route',async({page})=>{
  let originVersion=3, routeVersion=4;
  const writes=[];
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
    ],next_cursor:null}});
    if(path.startsWith('/branch-travel/')){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(req.method()==='GET')return route.fulfill({json:{items:path.endsWith('/'+origin)?[row()]:[],next_destination:null}});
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
  await page.getByText('Branch travel settings',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Directed branch travel'});
  const from=panel.getByLabel('Origin branch');
  const to=panel.getByLabel('Destination branch');
  await from.selectOption(destination);
  await to.selectOption(origin);
  await expect(panel.getByText(/Missing routes are not usable/)).toBeVisible();
  await expect(panel.getByRole('button',{name:'Review travel change'})).toBeDisabled();
  await from.selectOption(origin);
  await to.selectOption(archived);
  await expect(panel.getByText(/Archived branches are read-only/)).toBeVisible();
  await expect(panel.getByLabel(/Travel minutes/)).toBeDisabled();
  await to.selectOption(destination);
  await panel.getByRole('button',{name:'Review reconfirmation'}).click();
  expect(writes).toEqual([]);
  await panel.getByRole('button',{name:'Confirm travel change',exact:true}).click();
  await expect(panel.getByRole('alert')).toContainText('The direction or a branch changed');
  expect(writes).toHaveLength(1);
  await panel.getByRole('button',{name:'Refresh branch travel'}).click();
  await expect(panel.getByText('Saved direction: 25 minutes · Needs reconfirmation')).toBeVisible();
  await panel.getByLabel(/Travel minutes/).fill('28');
  await panel.getByRole('button',{name:'Review reconfirmation'}).click();
  await expect(panel.getByText(/Confirm 28 minutes from Central Studio to North Studio/)).toBeVisible();
  expect(writes).toHaveLength(1);
  await panel.getByRole('button',{name:'Confirm travel change',exact:true}).click();
  await expect(panel.getByText('Travel direction confirmed. Existing bookings are unchanged.')).toBeVisible();
  await expect(panel.getByText('Saved direction: 28 minutes · Confirmed')).toBeVisible();
  expect(writes).toHaveLength(2);
});
