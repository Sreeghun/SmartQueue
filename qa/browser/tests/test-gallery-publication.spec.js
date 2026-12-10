import {expect,test} from '@playwright/test';

const A='38cf6bda-93f9-464c-bd27-3f9a6c97feb0', B='38cf6bda-93f9-464c-bd27-3f9a6c97feb1';
const session={session_id:'staff-fixture',user_id:'staff-user',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
async function fixture(page,{role='owner',disabled=false,stale=false}={}){
  const tenant={id:'fixture-tenant',name:'Sample Studio',role,timezone:'UTC',status:'active'};
  const stats={gets:0,writes:[]};
  let version=1,selected=[{media_id:A,approval_current:!stale}];
  const state=()=>({version,selected,approved_candidates:stale?[B]:[A,B]});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path.startsWith('/schedule/'))return route.fulfill({json:[]});
    if(path.includes('/profile'))return route.fulfill({json:{...tenant,description:'Example studio',locality:'Sample district'}});
    if(path==='/business-media')return route.fulfill({json:[A,B].map(id=>({id,purpose:'gallery',content_type:'image/png',byte_count:2048,status:'quarantined',created_at:'2026-12-08T10:00:00Z'}))});
    if(path==='/business-media/'+B+'/review')return route.fulfill({json:{id:B,processing:'ready',review:'approved',revision:1,reviewed_at:'2026-12-08T10:01:00Z'}});
    if(path!=='/test-business-gallery')return route.fulfill({status:404,json:{}});
    expect(req.headers()['x-tenant-id']).toBe(tenant.id);
    expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    if(req.method()==='GET'){
      stats.gets++;
      return disabled?route.fulfill({status:404,json:{}}):route.fulfill({json:state()});
    }
    expect(req.method()).toBe('PUT');
    const body=req.postDataJSON();stats.writes.push(body);
    expect(body.expected_version).toBe(version);
    version++;
    if(stats.writes.length===1&&!stale)return route.fulfill({status:409,json:{code:'MEDIA_PUBLICATION_CONFLICT'}});
    selected=body.media_ids.map(media_id=>({media_id,approval_current:true}));
    return route.fulfill({json:state()});
  });
  await page.goto('/operations?tab=business-profile');
  await page.getByText('Private business photos',{exact:true}).click();
  await expect(page.getByRole('list',{name:'Private photo records'})).toBeVisible();
  return stats;
}

test.skip(process.env.SMARTQUEUE_TEST_GALLERY_UI!=='1','Requires loopback dev frontend with gallery opt-in');

test('gallery drafts add and reorder, explicitly confirm, and never replay a conflicted write',async({page})=>{
  const stats=await fixture(page);
  const panel=page.getByRole('region',{name:'Test gallery publication'});
  const add=panel.getByRole('button',{name:'Add reviewed photo'});
  const review=panel.getByRole('button',{name:'Review test gallery changes'});
  const confirm=panel.getByRole('button',{name:'Confirm test gallery changes'});
  await expect(add).toBeDisabled();
  await page.getByRole('button',{name:'Review gallery photo 2'}).click();
  async function draft(){
    await add.click();
    await panel.getByRole('button',{name:'Move gallery photo 2 up'}).click();
    await expect(panel.getByRole('list',{name:'Test gallery order'}).locator('li').first()).toContainText('Gallery photo 2');
    await review.click();
  }
  await draft();expect(stats.writes).toEqual([]);
  if(process.env.SMARTQUEUE_GALLERY_SCREENSHOT)await panel.screenshot({path:process.env.SMARTQUEUE_GALLERY_SCREENSHOT,animations:'disabled'});
  await confirm.click();
  await expect(panel.getByRole('alert')).toContainText('Refresh before making another change');
  await expect(review).toHaveCount(0);
  expect(stats.writes).toEqual([{expected_version:1,media_ids:[B,A]}]);
  await panel.getByRole('button',{name:'Refresh test gallery status'}).click();
  await draft();await confirm.click();
  await expect(panel.getByRole('status')).toContainText('Test gallery updated');
  expect(stats.writes[1]).toEqual({expected_version:2,media_ids:[B,A]});
});
test('owner can remove a photo with revoked approval without deleting private media',async({page})=>{
  const stats=await fixture(page,{stale:true});
  const panel=page.getByRole('region',{name:'Test gallery publication'});
  await expect(panel.getByText(/Approval no longer current/)).toBeVisible();
  await panel.getByRole('button',{name:'Remove gallery photo 1'}).click();
  await panel.getByRole('button',{name:'Review test gallery changes'}).click();
  await panel.getByRole('button',{name:'Confirm test gallery changes'}).click();
  await expect(panel.getByRole('status')).toContainText('Private photos and approvals are unchanged');
  expect(stats.writes).toEqual([{expected_version:1,media_ids:[]}]);
});
test('manager has no gallery calls and disabled API leaves owner no controls',async({page})=>{
  const manager=await fixture(page,{role:'manager'});
  await expect(page.getByRole('heading',{name:'Test gallery publication'})).toHaveCount(0);
  expect(manager.gets).toBe(0);
  await page.unrouteAll();
  const owner=await fixture(page,{disabled:true});
  const panel=page.getByRole('region',{name:'Test gallery publication'});
  await expect(panel.getByRole('alert')).toContainText('disabled or unavailable');
  await expect(panel.getByRole('button')).toHaveCount(0);
  expect(owner.writes).toEqual([]);
});

for(const width of [320,390])test(`gallery confirmation keeps keyboard focus and requires a separate save at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:850});
  const stats=await fixture(page,{stale:true});
  await page.addStyleTag({content:'html {font-size:125% !important;}'});
  const panel=page.getByRole('region',{name:'Test gallery publication'});
  await panel.getByRole('button',{name:'Remove gallery photo 1'}).click();
  const review=panel.getByRole('button',{name:'Review test gallery changes'});
  const group=panel.getByRole('group',{name:'Confirm test gallery changes'});
  const cancel=group.getByRole('button',{name:'Cancel confirmation'});
  await review.focus();
  await page.keyboard.press('Enter');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(review).toBeFocused();
  expect(stats.writes).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(cancel).toBeFocused();
  await expect.poll(()=>group.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(width===390)await group.screenshot({path:info.outputPath('gallery-confirmation-keyboard.png'),animations:'disabled'});
  await page.keyboard.press('Tab');
  await expect(group.getByRole('button',{name:'Confirm test gallery changes'})).toBeFocused();
  await page.keyboard.press('Enter');
  const result=panel.getByRole('status').filter({hasText:'Test gallery cleared.'});
  await expect(result).toBeFocused();
  expect(stats.writes).toEqual([{expected_version:1,media_ids:[]}]);
});
