import {expect,test} from '@playwright/test';

const id='31883db4-e390-4d0c-9b74-20bee9a960ff',professional='60706775-c87c-458f-bf25-6b50d716679d';
const name='Synthetic Studio',branch='North Consultation and Workshop Centre',provider='Maple Specialist for Extended Consultations';
const profile={id,name,category:'salon',description:'Synthetic profile',locality:'',timezone:'UTC',rating:null,rating_count:0};
const start='2026-12-14T10:00:00Z';
const row={id:'slot',tenant_id:id,business:name,category:'salon',professional_id:professional,
  service:'Sample consultation',professional:provider,specialty:'Consultation',timezone:'UTC',branch_name:branch,
  starts_at:start,allocation:'appointment',available:true,published:true};

for(const [width,zoom,kind] of [[320,175,'professional'],[390,175,'branch'],[1280,150,'professional']])test(`comparison expiry restores a reachable retry at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2026-12-11T10:00:00Z')});
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=='GET')writes.push(path);
    if(path.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    if(path.endsWith('/profile'))return route.fulfill({json:profile});
    if(path.endsWith('/branches'))return route.fulfill({json:[{name:branch,timezone:'UTC',next_appointment:start}]});
    if(path.endsWith('/schedule/catalog'))return route.fulfill({json:[row]});
    return route.fulfill({json:[]});
  });
  await page.goto('/business/'+id);
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  const section=page.getByRole('region',{name:kind==='professional'?'Upcoming published times':'Branches with published availability'});
  const link=section.getByRole('link',{name:kind==='professional'?provider:branch});
  const refresh=section.getByRole('button',{name:kind==='professional'?'Refresh availability':'Refresh branches'});
  await expect(link).toBeVisible();
  await link.focus();
  await expect(link).toBeFocused();
  await page.clock.fastForward(61_000);
  await expect(link).toBeHidden();
  await expect(section).toBeFocused();
  await expect(section.getByRole('status')).toContainText('expired');
  await page.keyboard.press('Tab');
  await expect(refresh).toBeFocused();
  await refresh.scrollIntoViewIfNeeded();
  expect(await refresh.evaluate(node=>{
    const r=node.getBoundingClientRect(),p=node.closest('section').getBoundingClientRect();
    const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return r.height>=44&&r.left>=p.left+4&&r.right<=p.right-4&&node.contains(hit);
  })).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await section.screenshot({path:info.outputPath('comparison-expiry-keyboard.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(link).toBeVisible();
  await expect(section).toBeFocused();
  const outside=page.getByRole('link',{name:'Back to discovery'});
  await outside.focus();
  await page.clock.fastForward(61_000);
  await expect(link).toBeHidden();
  await expect(outside).toBeFocused();
  expect(writes).toEqual([]);
});
