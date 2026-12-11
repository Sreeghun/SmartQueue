import {expect,test} from '@playwright/test';

for(const width of [320,390]){
  test(`locality failure hides old appointments and retries the exact keyboard search at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const start=new Date(Date.now()+3600000).toISOString();
    const end=new Date(Date.parse(start)+30*60000).toISOString();
    const slot=(id,name)=>({id,tenant_id:id,business:name,category:'salon',service:'Haircut',
      timezone:'Asia/Kolkata',professional:'Sample Stylist',specialty:'Styling',available:true,published:true,
      allocation:'appointment',starts_at:start,estimated_start:start,ends_at:end,estimated_finish:end,
      upper_finish:end,duration_min:30,buffer_min:0});
    const nearby=slot('demo-local','Sample Park Studio'), other=slot('demo-other','Sample Garden Studio');
    let unavailable=false;
    const queries=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET')writes.push(url.pathname);
      if(url.pathname.endsWith('/schedule/catalog')){
        const area=url.searchParams.get('locality');
        queries.push({area,service:url.searchParams.get('service')});
        if(area&&unavailable)return route.fulfill({status:503,json:{detail:{code:'UNAVAILABLE'}}});
        return route.fulfill({json:area?[nearby]:[nearby,other]});
      }
      return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
    });
    await page.goto('/book');
    await page.addStyleTag({content:'html{font-size:150%}'});
    const search=page.getByRole('region',{name:'Appointment search'});
    const area=search.getByRole('textbox',{name:'Search by locality'});
    await expect(page.getByRole('heading',{name:other.business})).toBeVisible();
    await search.getByRole('textbox',{name:'Search by service'}).fill('Haircut');
    await search.getByRole('button',{name:'Find service'}).click();
    await expect.poll(()=>queries.at(-1)).toEqual({area:null,service:'Haircut'});
    await area.fill('Sample Park');
    await area.press('Enter');
    await expect.poll(()=>queries.at(-1)).toEqual({area:'Sample Park',service:'Haircut'});
    await expect(page.getByText(/not your device location/)).toBeVisible();
    await expect(page.getByRole('heading',{name:nearby.business})).toBeVisible();
    const retry=search.getByRole('button',{name:'Find locality'});
    unavailable=true;
    await retry.focus();
    await retry.press('Enter');
    await expect(page.getByRole('alert').filter({hasText:'Locality results could not be refreshed'})).toBeVisible();
    await expect(retry).toBeFocused();
    await expect(page.getByRole('heading',{name:nearby.business})).toHaveCount(0);
    await expect(page.getByRole('heading',{name:'No published appointments found'})).toHaveCount(0);
    await expect(area).toHaveValue('Sample Park');
    if(width===390){
      await page.getByRole('alert').filter({hasText:'Locality results could not be refreshed'}).scrollIntoViewIfNeeded();
      await page.screenshot({path:info.outputPath('locality-recheck.png'),animations:'disabled'});
    }
    unavailable=false;
    await retry.press('Enter');
    await expect(page.getByRole('heading',{name:nearby.business})).toBeVisible();
    await expect.poll(()=>queries.at(-1)).toEqual({area:'Sample Park',service:'Haircut'});
    await expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await search.getByRole('button',{name:'Clear locality'}).press('Enter');
    await expect(area).toBeFocused();
    await expect.poll(()=>queries.at(-1)).toEqual({area:null,service:'Haircut'});
    await expect(page.getByRole('heading',{name:other.business})).toBeVisible();
    expect(writes).toEqual([]);
  });
}
