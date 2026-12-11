import {test,expect} from '@playwright/test';

const first='V'.repeat(43),second='D'.repeat(43);
const ticket={token_number:77,business_date:'2026-12-12',status:'waiting'};
const unverified='We couldn’t verify your ticket details. We’ll check again shortly.';

for(const [width,zoom] of [[320,200],[390,175],[1280,150]])test(`ticket details fail closed without replacing the current ticket at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2026-12-11T10:00:00Z')});
  let reads=0;
  const requests=[];
  await page.route('**/api/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url()),headers=await request.allHeaders();
    expect(url.pathname).toBe('/api/v1/ticket-status');
    expect(url.search).toBe('');
    expect(request.method()).toBe('GET');
    for(const field of ['cookie','referer','x-winterfell-session','x-tenant-id'])expect(headers[field]).toBeUndefined();
    requests.push(headers.authorization);
    if(headers.authorization==='Ticket '+second)
      return route.fulfill({json:{...ticket,token_number:99,business_date:'2026-12-13'}});
    expect(headers.authorization).toBe('Ticket '+first);
    switch(++reads){
      case 1:return route.fulfill({json:{...ticket,business_date:'2026-02-30'}});
      case 2:return route.fulfill({json:ticket});
      case 3:return route.fulfill({json:{...ticket,token_number:88,status:'called'}});
      case 4:return route.fulfill({json:{...ticket,business_date:'2026-12-13',status:'called'}});
      case 5:return route.fulfill({json:{...ticket,status:'held'}});
      default:return route.fulfill({status:410,json:{}});
    }
  });
  await page.goto('/ticket-status#'+first);
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  const region=page.getByRole('region',{name:'Your walk-in ticket'});
  const retry=region.getByRole('button',{name:'Check again'});
  await expect(region.getByText(unverified,{exact:true})).toBeVisible();
  await expect(region.getByText('2026-02-30')).toBeHidden();
  await expect(region.getByText('WF-0077',{exact:true})).toBeHidden();
  await retry.press('Enter');
  await expect(page.getByRole('heading',{name:'Ticket status'})).toBeFocused();
  await expect(region.getByText('Waiting',{exact:true})).toBeVisible();
  await page.clock.fastForward(5_100);
  await expect(region.getByText(unverified,{exact:true})).toBeVisible();
  for(const entry of ['WF-0088','WF-0077','Called'])await expect(region.getByText(entry,{exact:true})).toBeHidden();
  await retry.press('Enter');
  await expect(region.getByText(unverified,{exact:true})).toBeVisible();
  await expect(region.getByText('2026-12-13')).toBeHidden();
  await retry.focus();
  const hit=await retry.evaluate(node=>{
    const r=node.getBoundingClientRect(),target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(target);
  });
  expect(hit).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await page.screenshot({path:info.outputPath('ticket-details-unverified.png')});
  await page.keyboard.press('Enter');
  await expect(region.getByText('On hold',{exact:true})).toBeVisible();
  await expect(region.getByText('WF-0077',{exact:true})).toBeVisible();
  await page.clock.fastForward(5_100);
  await expect(region.getByText('This ticket link is unavailable. Ask reception for help.')).toBeVisible();
  await expect(retry).toBeHidden();
  await page.evaluate(ref=>{window.location.hash=ref;},second);
  await expect(region.getByText('WF-0099',{exact:true})).toBeVisible();
  expect(requests).toEqual([...Array(6).fill('Ticket '+first),'Ticket '+second]);
  expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);
});
