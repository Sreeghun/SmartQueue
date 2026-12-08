import {expect,test} from '@playwright/test';

const cover='38cf6bda-93f9-464c-bd27-3f9a6c97feb0';
const noCover={version:0,media_id:null,review_revision:null,approval_current:false};
const session={session_id:'staff-fixture',user_id:'staff-user',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
async function fixture(page,{role='owner',disabled=false}={}){
  const tenant={id:'fixture-tenant',name:'Sample Photo Studio',role,timezone:'UTC',status:'active'};
  const stats={gets:0,writes:[],conflict:true};
  let publication=noCover;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path.includes('/profile'))return route.fulfill({json:{...tenant,description:'Example studio',locality:'Sample district'}});
    if(path==='/business-media')return route.fulfill({json:[{id:cover,purpose:'cover',content_type:'image/png',byte_count:12043,status:'quarantined',created_at:'2026-12-08T10:00:00Z'}]});
    if(path==='/business-media/'+cover+'/review')return route.fulfill({json:{id:cover,processing:'ready',review:'approved',revision:1,reviewed_at:'2026-12-08T10:01:00Z'}});
    if(!path.startsWith('/business-cover-publication'))return route.fulfill({status:404,json:{}});
    expect(req.headers()['x-tenant-id']).toBe(tenant.id);
    expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    if(req.method()==='GET'){
      stats.gets++;
      return disabled?route.fulfill({status:404,json:{}}):route.fulfill({json:publication});
    }
    const data=req.postDataJSON();
    stats.writes.push(data);
    if(path.endsWith('/revoke')){
      expect(data).toEqual({expected_version:publication.version});
      publication={...noCover,version:publication.version+1};
      return route.fulfill({json:publication});
    }
    expect(data).toEqual({media_id:cover,review_revision:1,expected_version:publication.version});
    if(stats.conflict){
      stats.conflict=false;
      publication={...noCover,version:1};
      return route.fulfill({status:409,json:{code:'MEDIA_PUBLICATION_CONFLICT'}});
    }
    publication={version:publication.version+1,media_id:cover,review_revision:1,approval_current:true};
    return route.fulfill({json:publication});
  });
  await page.goto('/operations?tab=business-profile');
  await page.getByText('Private business photos',{exact:true}).click();
  await expect(page.getByRole('list',{name:'Private photo records'})).toBeVisible();
  return stats;
}

test.skip(process.env.SMARTQUEUE_TEST_COVER_UI!=='1','Requires dedicated loopback frontend with test cover feature flag');

test('owner explicitly confirms test cover publication and unpublish, and does not retry a stale write',async({page})=>{
  const stats=await fixture(page);
  const panel=page.getByRole('region',{name:'Test cover publication'});
  const publish=panel.getByRole('button',{name:'Publish test cover',exact:true});
  await expect(panel.getByText('No test cover is published.')).toBeVisible();
  await expect(publish).toBeDisabled();
  await page.getByRole('button',{name:'Review cover photo 1'}).click();
  await publish.click();
  expect(stats.writes).toEqual([]);
  await panel.getByRole('button',{name:'Confirm test publication'}).click();
  await expect(panel.getByRole('alert')).toContainText('Cover publication or its approval changed');
  await expect(publish).toBeDisabled();
  expect(stats.writes).toHaveLength(1);
  await panel.getByRole('button',{name:'Refresh test cover status'}).click();
  await publish.click();
  await panel.getByRole('button',{name:'Confirm test publication'}).click();
  await expect(panel.getByRole('status')).toHaveText('Cover published to the local test endpoint only.');
  await panel.getByRole('button',{name:'Unpublish test cover',exact:true}).click();
  expect(stats.writes).toHaveLength(2);
  await panel.getByRole('button',{name:'Confirm unpublish'}).click();
  await expect(panel.getByRole('status')).toHaveText('Test cover unpublished. Private approval is unchanged.');
  expect(stats.writes).toHaveLength(3);
});

test('cover controls stay absent for a manager and backend opt-out disables owner actions',async({page})=>{
  const manager=await fixture(page,{role:'manager'});
  await expect(page.getByRole('heading',{name:'Test cover publication'})).toHaveCount(0);
  expect(manager.gets).toBe(0);
  await page.unrouteAll();
  const disabled=await fixture(page,{disabled:true});
  const panel=page.getByRole('region',{name:'Test cover publication'});
  await expect(panel.getByRole('alert')).toContainText('disabled or unavailable');
  await expect(panel.getByRole('button',{name:'Publish test cover',exact:true})).toHaveCount(0);
  expect(disabled.writes).toEqual([]);
});
