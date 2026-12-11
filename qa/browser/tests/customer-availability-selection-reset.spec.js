import {test,expect} from '@playwright/test';

for(const [width,zoom] of [[320,175],[390,175],[1280,150]])test(`returned availability never restores a previous time choice at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2026-12-11T10:00:00Z')});
  const day='2026-12-12';
  const make=(id,hour,service,professional)=>{
    const starts_at=day+'T'+hour+':00:00Z',ends_at=day+'T'+hour+':30:00Z';
    return {id,tenant_id:'studio',service_id:id+'-service',business:'Sample Studio',category:'salon',timezone:'UTC',
      professional,specialty:'Styling',service,duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,
      starts_at,ends_at,estimated_start:starts_at,estimated_finish:ends_at,upper_finish:ends_at};
  };
  const first=make('haircut','10','Haircut','Maple stylist'),second=make('assessment','11','Consultation','Aster stylist');
  let availability="normal";
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/v1','');
    if(request.method()!=='GET'){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'session',user_id:'customer',
      expires_at:'2099-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false}});
    if(path==='/schedule/catalog'){
      if(url.searchParams.has('tenant_id')&&availability==="outage")return route.fulfill({status:503,json:{detail:"Availability temporarily unavailable"}});
      return route.fulfill({json:url.searchParams.has('tenant_id')&&availability==="missing"?(width===390?[{...first,available:false},second]:[second]):[first,second]});
    }
    if(path.includes('/waitlist')||path==='/account/dependents')return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto('/book');
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await page.getByRole('button',{name:'Explore availability'}).click();
  const dialog=page.getByRole('dialog',{name:'Book your visit'});
  const service=dialog.getByRole('button',{name:'Haircut 30 min',exact:true});
  const maple=dialog.getByRole('button',{name:/^10:00.*Maple stylist.*Haircut/});
  const aster=dialog.getByRole('button',{name:/^11:00.*Aster stylist.*Consultation/});
  const confirm=dialog.getByRole('button',{name:'Confirm appointment'});
  await service.press('Enter');
  await expect(service).toHaveAttribute('aria-pressed','true');
  await maple.press('Enter');
  await expect(confirm).toBeVisible();
  await dialog.getByRole('button',{name:'+30 min',exact:true}).press('Enter');
  const deadline=dialog.getByLabel(/Optional finish-by deadline/);
  await expect(deadline).not.toHaveValue('');
  // Only recover focus if the removed time, not an independent control, held it.
  const timeHeading=dialog.getByRole("heading",{name:"Choose an available time"});
  const closeBooking=dialog.getByRole("button",{name:"Close booking"});
  if(width===390)await closeBooking.focus();
  else await maple.focus();
  availability="missing";
  await page.clock.fastForward(15_100);
  const cleared=dialog.getByText('Your earlier time choice was cleared when availability changed.',{exact:false});
  await expect(cleared).toBeVisible();
  await expect(width===390?closeBooking:timeHeading).toBeFocused();
  await expect(confirm).toBeHidden();
  availability="normal";
  await page.clock.fastForward(15_100);
  await expect(service).toHaveAttribute('aria-pressed','true');
  await expect(maple).toHaveAttribute('aria-pressed','false');
  await expect(aster).toBeHidden();
  await expect(width===390?closeBooking:timeHeading).toBeFocused();
  await expect(confirm).toBeHidden();
  if(width===390){
    await cleared.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('winterfell-availability-review.png')});
  }
  await maple.press('Enter');
  await expect(confirm).toBeVisible();
  await expect(deadline).toHaveValue('');
  await expect(cleared).toBeHidden();
  availability="outage";
  await page.clock.fastForward(15_100);
  await expect(confirm).toBeHidden();
  await expect(service).toBeHidden();
  availability="normal";
  const refresh=dialog.getByRole('button',{name:'Check this date again'});
  await refresh.press('Enter');
  await expect(refresh).toBeFocused();
  await expect(service).toHaveAttribute('aria-pressed','true');
  await expect(maple).toHaveAttribute('aria-pressed','false');
  await expect(confirm).toBeHidden();
  await refresh.scrollIntoViewIfNeeded();
  expect(await refresh.evaluate(button=>{
    const b=button.getBoundingClientRect(),body=button.closest('.wf-booking-body');
    const visible=body.getBoundingClientRect();
    return b.height>=44 && b.left>=visible.left && b.right<=visible.left+body.clientWidth
      && button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
  })).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(writes).toEqual([]);
});
