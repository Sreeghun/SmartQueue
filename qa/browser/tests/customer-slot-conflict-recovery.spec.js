import {expect,test} from '@playwright/test';

for(const [width,zoom,reopen=false] of [[320,200],[390,175],[1280,150],[320,200,true],[390,175,true]])test(
  `${reopen?'a reopened sheet can present the original slot without selecting it':'server-rejected slot cannot return through a stale refresh'} at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2026-12-11T10:00:00Z')});
  const day='2026-12-12';
  const session={session_id:'conflict-session',user_id:'customer',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:false,can_use_queue:false};
  const makeSlot=(id,hour,professional)=>{
    const starts_at=day+'T'+hour+':00:00Z',ends_at=day+'T'+hour+':30:00Z';
    return {id,tenant_id:'sample-studio',service_id:'sample-service',business:'Sample Studio',
      category:'salon',timezone:'UTC',professional,specialty:'Hair',service:'Haircut',
      duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,
      starts_at,ends_at,estimated_start:starts_at,estimated_finish:ends_at,upper_finish:ends_at};
  };
  const taken=makeSlot('taken','10','Sample stylist'),alternative=makeSlot('alternative','11','Second stylist');
  const booking={id:'second-booking',status:'confirmed',token_number:31,version:1,source:'self',risk:'none',deadline:null,slot:alternative};
  const writes=[];
  let dayReads=0;
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/account/dependents')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/catalog'){
      if(url.searchParams.has('day'))dayReads++;
      return route.fulfill({json:[taken,alternative]});
    }
    if(path==='/schedule/bookings'){
      if(request.method()==='GET')return route.fulfill({json:writes.length===2?[booking]:[]});
      writes.push({body:request.postDataJSON(),key:request.headers()['idempotency-key']});
      return writes.length===1?route.fulfill({status:409,json:{code:'SLOT_UNAVAILABLE',message:'Slot no longer available.'}}):
        route.fulfill({status:201,json:booking});
    }
    if(path.includes('/waitlist'))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto('/book');
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await page.getByRole('button',{name:'Explore availability'}).click();
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+'px');
  const dialog=page.getByRole('dialog',{name:'Book your visit'});
  const review=dialog.getByRole('complementary',{name:'Appointment summary'});
  const first=dialog.getByRole('button',{name:/Sample stylist.*Haircut/});
  const second=dialog.getByRole('button',{name:/Second stylist.*Haircut/});
  const confirm=dialog.getByRole('button',{name:'Confirm appointment'});
  await first.press('Enter');
  const deadline=dialog.getByLabel('Optional finish-by deadline (UTC)');
  await dialog.getByRole('button',{name:'+60 min',exact:true}).press('Enter');
  await expect(deadline).not.toHaveValue('');
  await confirm.press('Enter');
  const error=review.getByRole('alert');
  await expect(error).toContainText('No appointment was booked.');
  await expect(review).toBeFocused();
  await expect(first).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  await expect(second).toHaveAttribute('aria-pressed','false');
  const retry=review.getByRole('button',{name:'Look for another time'});
  await page.keyboard.press('Tab');
  await expect(retry).toBeFocused();
  await retry.scrollIntoViewIfNeeded();
  expect(await retry.evaluate(node=>{
    const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(hit);
  })).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390&&!reopen)await page.screenshot({path:info.outputPath('booking-slot-conflict.png')});
  await retry.press('Enter');
  const check=dialog.getByRole('button',{name:'Check this date again'});
  await expect(check).toBeFocused();
  await expect.poll(()=>dayReads).toBeGreaterThanOrEqual(2);
  await page.clock.fastForward(16_000);
  await expect(first).toHaveCount(0);
  await expect(second).toHaveAttribute('aria-pressed','false');
  expect(writes).toHaveLength(1);
  if(reopen){
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    const opener=page.getByRole('button',{name:'Explore availability'});
    await expect(opener).toBeFocused();
    const beforeReopen=dayReads;
    await opener.press('Enter');
    await expect.poll(()=>dayReads).toBeGreaterThan(beforeReopen);
    await expect(first).toHaveAttribute('aria-pressed','false');
    await expect(second).toHaveAttribute('aria-pressed','false');
    await expect(confirm).toHaveCount(0);
    expect(writes).toHaveLength(1);
    return;
  }
  await second.press('Enter');
  await expect(deadline).toHaveValue('');
  await expect(error).toHaveCount(0);
  await confirm.press('Enter');
  await expect(dialog).not.toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes.map(row=>row.body.slot_id)).toEqual(['taken','alternative']);
  expect(writes[0].key).not.toBe(writes[1].key);
});
