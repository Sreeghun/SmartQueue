import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,175],[390,175],[1280,150]])test(`clearing only the business search preserves appointment filters at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2026-12-11T10:00:00Z')});
  const day='2026-12-14';
  const slot={id:'sample-slot',tenant_id:'sample-tenant',service_id:'sample-service',business:'Maple Studio',
    category:'salon',timezone:'Asia/Kolkata',professional:'Sample stylist',specialty:'Hair',service:'Haircut',
    duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,
    starts_at:day+'T08:00:00Z',ends_at:day+'T08:30:00Z',estimated_start:day+'T08:00:00Z',estimated_finish:day+'T08:30:00Z',
    upper_finish:day+'T08:30:00Z'};
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const query=Object.fromEntries(url.searchParams);
      reads.push(query);
      return route.fulfill({json:query.service==='Not listed'?[]:[slot]});
    }
    return route.fulfill({status:401,json:{}});
  });
  await page.goto('/book');
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await page.getByRole('textbox',{name:'Search by service'}).fill('Haircut');
  await page.getByRole('button',{name:'Find service'}).press('Enter');
  await page.getByRole('textbox',{name:'Search by locality'}).fill('Hanamkonda');
  await page.getByRole('button',{name:'Find locality'}).press('Enter');
  await page.getByLabel('Visit date',{exact:true}).fill(day);
  await page.getByLabel('Estimated finish by',{exact:true}).fill('15:00');
  await expect.poll(()=>reads.at(-1)).toMatchObject({service:'Haircut',locality:'Hanamkonda',visit_day:day,finish_by:'15:00'});
  await expect(page.getByRole('heading',{name:slot.business})).toBeVisible();
  const query=page.getByRole('textbox',{name:'Search businesses and categories'});
  const clear=page.getByRole('button',{name:'Clear business search'});
  await query.fill('Unknown Studio');
  await expect(page.getByRole('heading',{name:'No matching businesses'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'No published appointments found'})).toBeHidden();
  await clear.focus();
  await clear.scrollIntoViewIfNeeded();
  expect(await clear.evaluate(node=>{
    const r=node.getBoundingClientRect(),parent=node.parentElement.getBoundingClientRect();
    const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return r.height>=44&&r.left>=parent.left+4&&r.right<=parent.right-4&&node.contains(hit);
  })).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await clear.locator('..').screenshot({path:info.outputPath('clear-business-search.png'),animations:'disabled'});
  const before=reads.length;
  await page.keyboard.press('Enter');
  await expect(query).toBeFocused();
  await expect(query).toHaveValue('');
  await expect(page.getByRole('heading',{name:slot.business})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Search by service'})).toHaveValue('Haircut');
  await expect(page.getByRole('textbox',{name:'Search by locality'})).toHaveValue('Hanamkonda');
  await expect(page.getByLabel('Visit date',{exact:true})).toHaveValue(day);
  await expect(page.getByLabel('Estimated finish by',{exact:true})).toHaveValue('15:00');
  expect(reads).toHaveLength(before);
  await query.fill('Unknown Studio');
  await page.getByRole('textbox',{name:'Search by service'}).fill('Not listed');
  await page.getByRole('button',{name:'Find service'}).press('Enter');
  await expect(page.getByRole('heading',{name:'No published appointments found'})).toBeVisible();
  await expect(clear).toBeHidden();
  await expect(page.getByRole('dialog',{name:'Book your visit'})).toBeHidden();
  expect(writes).toEqual([]);
});
