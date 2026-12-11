import {test,expect} from '@playwright/test';

for(const [width,zoom] of [[320,175],[390,175],[1280,150]])test(`stale service filter can be cleared without choosing another time at ${width}px`,async({page},info)=>{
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
  let available=true;
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/v1','');
    if(request.method()!=='GET'){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'session',user_id:'customer',
      expires_at:'2099-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false}});
    if(path==='/schedule/catalog')return route.fulfill({json:available?[first,second]:[second]});
    if(path.includes('/waitlist')||path==='/account/dependents')return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto('/book');
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await page.getByRole('button',{name:'Explore availability'}).click();
  const dialog=page.getByRole('dialog',{name:'Book your visit'});
  const clear=dialog.getByRole('button',{name:'Clear filters'});
  const service=dialog.getByRole('button',{name:'Haircut 30 min',exact:true});
  const maple=dialog.getByRole('button',{name:/^10:00.*Maple stylist.*Haircut/});
  const aster=dialog.getByRole('button',{name:/^11:00.*Aster stylist.*Consultation/});
  const confirm=dialog.getByRole('button',{name:'Confirm appointment'});
  await expect(clear).toBeHidden();
  await service.press('Enter');
  await expect(service).toHaveAttribute('aria-pressed','true');
  await maple.press('Enter');
  await expect(confirm).toBeVisible();
  available=false;
  await page.clock.fastForward(15_100);
  await expect(dialog.getByText('Your previous selection is no longer listed.',{exact:false})).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(aster).toBeHidden();
  await clear.focus();
  await clear.scrollIntoViewIfNeeded();
  const hit=await clear.evaluate(el=>{
    const r=el.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    const sheet=el.closest("dialog"),body=el.closest(".wf-booking-body");
    if(!sheet||!body)return false;
    const shell=sheet.getBoundingClientRect(),scroller=body.getBoundingClientRect();
    const right=Math.min(shell.right,scroller.left+body.clientWidth);
    const left=Math.max(shell.left,scroller.left);
    const message=el.parentElement.querySelector('[role="status"]');
    return message.getBoundingClientRect().right<=right&&r.height>=44&&r.left>=left+4&&r.right<=right-4&&el.contains(target);
  });
  expect(hit).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await page.screenshot({path:info.outputPath('stale-availability-filters.png')});
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading',{name:'Choose your service'})).toBeFocused();
  await expect(clear).toBeHidden();
  await expect(aster).toHaveAttribute('aria-pressed','false');
  await expect(confirm).toBeHidden();
  expect(writes).toEqual([]);
});
