import {expect,test} from '@playwright/test';

const id='31883db4-e390-4d0c-9b74-20bee9a960ff',name='Sample Central';
const professional='5a93f0c5-a1cd-4c32-a248-aced824ff8c0';
const start='2030-01-07T13:00:00Z',end='2030-01-07T13:30:00Z';
const profile={id,name:'Synthetic Studio',category:'salon',description:'Appointments only.',locality:'Sample neighbourhood',timezone:'UTC',rating:null,rating_count:0};
const branch={name,timezone:'UTC',next_appointment:start};
const slot={id:'31883db4-e390-4d0c-9b74-20bee9a96044',tenant_id:id,professional_id:professional,
  service:'Sample consultation',professional:'Sample professional',published:true,available:true,allocation:'appointment',
  starts_at:start,ends_at:end,estimated_finish:end,timezone:'UTC',branch_name:name};
for(const width of [320,390,1280])test(`public branch only shows a scoped booking action after a verified preview at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
  let releaseInitial,releaseRetry;
  const initial=new Promise(resolve=>{releaseInitial=resolve;});
  const retryRead=new Promise(resolve=>{releaseRetry=resolve;});
  let reads=0;
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    if(url.pathname.endsWith('/profile'))return route.fulfill({json:profile});
    if(url.pathname.endsWith('/branches'))return route.fulfill({json:[branch]});
    if(url.pathname.endsWith('/schedule/catalog')){
      expect(url.searchParams.get('tenant_id')).toBe(id);
      expect(request.headers()['x-winterfell-session']).toBeUndefined();
      if(++reads===1){await initial;return route.fulfill({status:503,json:{message:'Temporary outage'}});}
      await retryRead;
      return route.fulfill({json:[slot]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/business/'+id+'/branches/'+Buffer.from(name).toString('hex'));
  await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const panel=page.getByRole('heading',{name:'Professionals and services at this branch'}).locator('..');
  const action=panel.getByRole('link',{name:'Go to appointment booking'});
  const fallback=panel.getByRole('link',{name:'Browse other appointments'});
  await expect(panel.getByText('Checking published times…')).toBeVisible();
  await expect(action).toHaveCount(0);
  await expect(fallback).toHaveCount(0);
  releaseInitial();
  await expect(fallback).toHaveAttribute('href','/book#discover');
  await expect(fallback).toHaveClass(/sq-outline/);
  await expect(action).toHaveCount(0);
  await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(width===320)await panel.screenshot({path:info.outputPath('branch-availability-fallback.png'),animations:'disabled'});
  await panel.getByRole('button',{name:'Refresh branch appointments'}).focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Checking published times…')).toBeVisible();
  await expect(panel).toBeFocused();
  await expect(fallback).toHaveCount(0);
  releaseRetry();
  const query=new URLSearchParams({business:id,day:'2030-01-07',branch:name}).toString();
  await expect(action).toHaveAttribute('href','/book?'+query+'#discover');
  await expect(fallback).toHaveCount(0);
  await expect(action).toHaveClass(/sq-primary/);
  expect(reads).toBe(2);
  expect(writes).toEqual([]);
});
