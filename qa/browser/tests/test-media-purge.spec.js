import {expect,test} from '@playwright/test';

const id='38cf6bda-93f9-464c-bd27-3f9a6c97feb0';
const session={session_id:'staff-fixture',user_id:'staff-user',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
const completed='2026-12-09T12:00:00.000Z';
test.use({viewport:{width:390,height:844},reducedMotion:'reduce'});

async function fixture(page,{role='owner',backendDisabled=false}={}){
  const tenant={id:'fixture-tenant',name:'Sample Studio',role,timezone:'UTC',status:'active'};
  const stats={reads:0,writes:[]};
  let status='ready';
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path.startsWith('/schedule/'))return route.fulfill({json:[]});
    if(path.includes('/profile'))return route.fulfill({json:{...tenant,description:'Synthetic studio',locality:'Sample district'}});
    if(path==='/business-media')return route.fulfill({json:[{id,purpose:'gallery',content_type:'image/png',byte_count:2048,status:'withdrawn',created_at:'2026-12-08T10:00:00Z'}]});
    if(path!=='/business-media/'+id+'/test-purge')return route.fulfill({status:404,json:{}});
    expect(req.headers()['x-tenant-id']).toBe(tenant.id);
    expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    if(req.method()==='GET'){
      stats.reads++;
      if(backendDisabled)return route.fulfill({status:404,json:{}});
      return route.fulfill({json:{status,completed_at:status==='complete'?completed:null}});
    }
    expect(req.method()).toBe('POST');
    stats.writes.push(req.postDataJSON());
    if(status==='ready'){
      status='pending';
      return route.fulfill({status:503,json:{}});
    }
    status='complete';
    return route.fulfill({json:{media_id:id,completed_at:completed}});
  });
  await openPhotoList(page);
  return stats;
}

async function openPhotoList(page){
  await page.goto('/operations?tab=business-profile');
  await page.getByText('Private business photos',{exact:true}).click();
  await expect(page.getByRole('list',{name:'Private photo records'})).toBeVisible();
}

test.skip(process.env.SMARTQUEUE_TEST_PURGE_UI!=='1','Requires loopback dev frontend with test purge opt-in');

test('owner must confirm, checks status after interruption and sees saved completion after reload',async({page})=>{
  const stats=await fixture(page);
  await page.getByText('Test file deletion',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Delete withdrawn test photo files'});
  await panel.getByRole('button',{name:'Review test file deletion'}).click();
  expect(stats.writes).toEqual([]);
  if(process.env.WINTERFELL_PURGE_SCREENSHOT)await panel.screenshot({path:process.env.WINTERFELL_PURGE_SCREENSHOT,animations:'disabled',style:'nextjs-portal { display: none !important; }'});
  await panel.getByRole('button',{name:'Cancel deletion'}).click();
  expect(stats.writes).toEqual([]);
  await panel.getByRole('button',{name:'Review test file deletion'}).click();
  await panel.getByRole('button',{name:'Confirm test file deletion'}).click();
  await expect(panel.getByRole('alert')).toContainText('Refresh status before retrying');
  expect(stats.writes).toEqual([{confirmed:true}]);
  await panel.getByRole('button',{name:'Refresh deletion status'}).click();
  await panel.getByRole('button',{name:'Review test deletion retry'}).click();
  await panel.getByRole('button',{name:'Confirm test file deletion'}).click();
  await expect(panel.getByRole('status')).toContainText('Audit history retained');
  expect(stats.writes).toEqual([{confirmed:true},{confirmed:true}]);
  await openPhotoList(page);
  await page.getByText('Test file deletion',{exact:true}).click();
  await expect(panel.getByRole('status')).toContainText('Audit history retained');
  await expect(panel.getByRole('button',{name:'Review test file deletion'})).toHaveCount(0);
});

test('managers cannot open deletion and a disabled API never exposes a submit button',async({page})=>{
  const manager=await fixture(page,{role:'manager'});
  await expect(page.getByText('Test file deletion',{exact:true})).toHaveCount(0);
  expect(manager.reads).toBe(0);
  await page.unrouteAll();
  const owner=await fixture(page,{backendDisabled:true});
  await page.getByText('Test file deletion',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Delete withdrawn test photo files'});
  await expect(panel.getByRole('alert')).toContainText('disabled');
  await expect(panel.getByRole('button')).toHaveCount(0);
  expect(owner.writes).toEqual([]);
});
