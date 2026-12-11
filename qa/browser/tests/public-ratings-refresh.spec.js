import {expect,test} from '@playwright/test';

const id='31883db4-e390-4d0c-9b74-20bee9a960ff';
const profile={id,name:'Sample directory studio',category:'salon',description:'Synthetic profile description',
  locality:'',timezone:'Asia/Kolkata',rating:4.5,rating_count:2};

for(const [width,zoom] of [[320,200],[390,175],[1280,150]])test(`stale moderated rating is removed and refreshes without writes at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2026-12-11T10:00:00Z')});
  let reads=0;
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=='GET')writes.push(path);
    if(path.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    expect(request.headers()['x-winterfell-session']).toBeUndefined();
    if(path.endsWith('/profile')){
      if(++reads===1)return route.fulfill({json:profile});
      if(reads===2)return route.fulfill({status:503,json:{}});
      if(reads===3)return route.fulfill({json:{...profile,id:'wrong-tenant',rating:5,rating_count:999}});
      return route.fulfill({json:{...profile,rating:null,rating_count:0}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/business/'+id);
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  const ratings=page.getByRole('group',{name:'Business ratings'});
  const summary=ratings.getByRole('status');
  const refresh=ratings.getByRole('button',{name:'Refresh ratings'});
  await expect(summary).toHaveText('4.5 out of 5 from 2 verified ratings');
  await expect(refresh).toBeHidden();
  await page.clock.fastForward(61_000);
  await expect(summary).toHaveText('Ratings may have changed. Refresh to see the current summary.');
  await expect(refresh).toBeVisible();
  await refresh.press('Enter');
  await expect(summary).toHaveText('Could not refresh ratings right now.');
  await expect(ratings).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(refresh).toBeFocused();
  await refresh.press('Enter');
  await expect(summary).toHaveText('Could not refresh ratings right now.');
  await expect(ratings).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(refresh).toBeFocused();
  await refresh.scrollIntoViewIfNeeded();
  expect(await refresh.evaluate(node=>{
    const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(hit);
  })).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await ratings.screenshot({path:info.outputPath('public-ratings-retry.png'),animations:'disabled'});
  await refresh.press('Enter');
  await expect(summary).toHaveText('No verified ratings yet.');
  await expect(ratings).toBeFocused();
  await expect(page.getByRole('heading',{name:profile.name})).toBeVisible();
  await expect(page.getByText(profile.description)).toBeVisible();
  expect(reads).toBe(4);
  expect(writes).toEqual([]);
});
