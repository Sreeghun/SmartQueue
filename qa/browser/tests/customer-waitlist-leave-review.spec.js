import {expect,test} from '@playwright/test';

for(const [width,height,zoom] of [[320,710,200],[390,844,175],[1280,900,150]]){
  test(`review an exact waitlist entry before leaving at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:'reduce'});
    const day='2026-12-15';
    const session={session_id:'leave-review-session',user_id:'fixture-user',
      expires_at:'2027-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false};
    const entry={id:'long-entry',service_id:'st-1',business:'Marigold Studio and Consultation Centre',
      service:'Extended private consultation and follow-up',day,status:'waiting',version:4};
    const other={...entry,id:'other-entry',service_id:'st-2',service:'Express consultation'};
    const writes=[];
    let cancelled=false;
    await page.route('**/api/v1/**',route=>{
      const request=route.request(),path=new URL(request.url()).pathname.replace('/api/v1','');
      if(request.method()!=='GET'){
        writes.push({method:request.method(),path,body:request.postDataJSON(),session:request.headers()['x-winterfell-session']});
        if(path==='/appointment-waitlist/long-entry/cancel'&&request.method()==='PATCH'){
          cancelled=true;
          return route.fulfill({json:{...entry,status:'cancelled',version:5}});
        }
        return route.fulfill({status:405,json:{}});
      }
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/appointment-waitlist/options')return route.fulfill({json:{items:[]}});
      if(path==='/appointment-waitlist')return route.fulfill({json:{items:[{...entry,status:cancelled?'cancelled':'waiting'},other]}});
      return route.fulfill({json:[]});
    });
    await page.goto('/book');
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    const section=page.getByRole('region',{name:'Appointment waitlist',exact:true});
    const row=section.getByRole('article').filter({hasText:entry.service});
    const unaffected=section.getByRole('article').filter({hasText:other.service});
    const review=row.getByRole('button',{name:/Cancel waitlist entry for/});
    const keep=row.getByRole('button',{name:/Keep my place for/});
    const confirm=row.getByRole('button',{name:'Confirm leaving waitlist'});
    await expect(confirm).toBeHidden();
    await review.press('Enter');
    await expect(keep).toBeFocused();
    await expect(keep).toHaveAttribute('aria-expanded','true');
    await expect(confirm).toBeVisible();
    await expect(unaffected.getByRole('button',{name:'Confirm leaving waitlist'})).toBeHidden();
    await keep.press('Enter');
    await expect(review).toBeFocused();
    await expect(confirm).toBeHidden();
    expect(writes).toEqual([]);
    await review.press('Enter');
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await confirm.scrollIntoViewIfNeeded();
    expect(await confirm.evaluate(node=>{
      const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(hit);
    })).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===390)await page.screenshot({path:info.outputPath('waitlist-leave-review.png')});
    await page.keyboard.press('Enter');
    await expect(section.getByRole('heading',{name:'Appointment waitlist',exact:true})).toBeFocused();
    await expect(row.getByText(/Cancelled$/)).toBeVisible();
    await expect(unaffected.getByText(/Waiting$/)).toBeVisible();
    expect(writes).toEqual([{method:'PATCH',path:'/appointment-waitlist/long-entry/cancel',body:{expected_version:4},session:session.session_id}]);
  });
}
