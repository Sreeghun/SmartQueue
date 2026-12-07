import { expect, test } from '@playwright/test';

test('service discovery survives opening availability and can be cleared', async ({ page }) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:844});
  const start=new Date(Date.now()+86400000).toISOString();
  const end=new Date(Date.parse(start)+1800000).toISOString();
  const base={tenant_id:'service-fixture',business:'Sample Studio',category:'salon',timezone:'UTC',professional:'Test stylist',
    specialty:'Hair',starts_at:start,ends_at:end,duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,
    estimated_start:start,estimated_finish:end,upper_finish:end};
  const trim={...base,id:'trim',service:'Trim'};
  const colour={...base,id:'colour',service:'Colour consultation'};
  const catalogRequests=[];
  await page.route('**/api/v1/schedule/catalog?*',route=>{
    const params=new URL(route.request().url()).searchParams;
    const service=params.get('service');
    catalogRequests.push([params.has('day'),service,params.get('one_per_business')]);
    return route.fulfill({json:service==='Colour & gloss'?[]:service==='Colour'?[colour]:params.has('day')?[trim,colour]:[trim]});
  });
  await page.goto('/book');
  await expect(page.getByRole('heading',{name:'Sample Studio'})).toBeVisible();
  const service=page.getByRole('textbox',{name:'Search by service'});
  await service.fill('Colour & gloss');
  await page.getByRole('button',{name:'Find service'}).click();
  await expect(page.getByText('No published appointments found')).toBeVisible();
  await service.fill(' Colour ');
  await page.getByRole('button',{name:'Find service'}).click();
  await expect(page.getByText('Next available service: Colour consultation')).toBeVisible();
  await page.getByRole('button',{name:'Explore availability'}).click();
  const dialog=page.getByRole('dialog',{name:'Book your visit'});
  await expect(dialog.getByRole('button',{name:/Test stylist.*Colour consultation/})).toBeVisible();
  await expect(dialog.getByRole('button',{name:/Test stylist.*Trim/})).toHaveCount(0);
  await dialog.getByRole('button',{name:'Show all services here'}).click();
  await expect(dialog.getByRole('button',{name:/Test stylist.*Trim/})).toBeVisible();
  await dialog.getByRole('button',{name:'Close booking'}).click();
  await page.getByRole('button',{name:'Clear service'}).click();
  await expect(page.getByText('Next available service: Colour consultation')).toHaveCount(0);
  expect(catalogRequests).toEqual(expect.arrayContaining([[false,'Colour & gloss','true'],[false,'Colour','true'],
    [true,'Colour',null],[true,null,null]]));
});
