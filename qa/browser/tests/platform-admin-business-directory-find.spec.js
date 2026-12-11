import {expect,test} from '@playwright/test';

const session={session_id:'synthetic-admin',user_id:'fixture',expires_at:'2099-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false};
const row=(name,category)=>({name,category,registeredAt:'2030-01-07T13:00:00Z',verification:'pending'});
for(const width of [320,390,1280])test(`find scans only the loaded authorized page at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:1000});
  await page.emulateMedia({reducedMotion:'reduce'});
  const requests=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname.endsWith('/auth/web/session'))return route.fulfill({json:session});
    if(url.pathname.endsWith('/platform/admin/businesses')){
      expect(req.method()).toBe('GET');
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      requests.push(Object.fromEntries(url.searchParams));
      if(requests.length===1)return route.fulfill({json:{items:[row('Synthetic Maple','Skin care'),row('Synthetic Coral','Hair studio')],nextCursor:'fixture_page_2='}});
      if(requests.length===2)return route.fulfill({json:{items:[row('Synthetic Marigold','Nail studio')],nextCursor:null}});
      return route.fulfill({status:403,json:{}});
    }
    return route.fulfill({status:403,json:{}});
  });
  await page.goto('/platform-admin');
  if(width<500)await page.addStyleTag({content:'html{font-size:150%!important}'});
  const dir=page.getByRole('region',{name:'Verification directory'});
  const find=dir.getByRole('searchbox',{name:'Find on this page'});
  await expect(find).toHaveCount(0);
  await dir.getByRole('button',{name:'Awaiting verification'}).click();
  await expect(find).toHaveAccessibleDescription('Match a business name or category on this page only.');
  await find.fill('SKIN  care');
  await expect(dir.getByRole('status')).toHaveText('1 of 2 businesses match on page 1.');
  await expect(dir.getByText('Synthetic Maple')).toBeVisible();
  await expect(dir.getByText('Synthetic Coral')).toHaveCount(0);
  expect((await find.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await dir.screenshot({path:info.outputPath('directory-find-synthetic.png'),animations:'disabled'});
  await find.fill('marigold');
  await expect(dir.getByRole('status')).toHaveText('No matches on page 1. Try the next page or clear your search.');
  expect(requests).toEqual([{limit:'20',status:'pending'}]);
  const next=dir.getByRole('button',{name:'Next page'});
  await next.press('Enter');
  await expect(dir.getByRole('heading',{name:'Awaiting verification',exact:true})).toBeFocused();
  await expect(dir.getByText('Synthetic Marigold')).toBeVisible();
  await expect(find).toHaveValue('marigold');
  await dir.getByRole('button',{name:'Clear search'}).press('Enter');
  await expect(find).toBeFocused();
  await expect(find).toHaveValue('');
  await expect(dir.getByRole('status')).toHaveText('1 business on page 2.');
  await find.fill('synthetic');
  await dir.getByRole('button',{name:'Refresh list'}).click();
  await expect(dir.getByRole('alert')).toHaveText('This account cannot view the verification directory.');
  await expect(dir.getByText('Synthetic Marigold')).toHaveCount(0);
  await expect(find).toHaveCount(0);
  expect(requests).toEqual([{limit:'20',status:'pending'},
    {limit:'20',status:'pending',cursor:'fixture_page_2='},{limit:'20',status:'pending',cursor:'fixture_page_2='}]);
});
