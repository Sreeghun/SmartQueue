import {expect,test} from '@playwright/test';

test('operations and queue use the editorial system without hiding staff actions on phones',async({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  const writes=[];
  const tenant={id:'editorial-staff',name:'Cedar Studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
  await page.route('**/api/v1/**',async route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname.replace('/api/v1','');
    if(request.method()!=='GET')writes.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'staff-preview',user_id:'staff-user',
      expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true}});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services'||path==='/branches'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    return route.fulfill({json:[]});
  });

  await page.goto('/operations');
  const overview=page.getByRole('heading',{name:'What would you like to do?',exact:true});
  await expect(overview).toHaveCSS('font-family','Georgia, "Times New Roman", serif');
  const active=page.getByRole('navigation',{name:'Operations sections'}).getByRole('link',{name:'Overview',exact:true});
  await expect(active).toHaveAttribute('aria-current','page');
  await page.getByLabel('Workspace account').press('Enter');
  const theme=page.getByRole('button',{name:'Light theme',exact:true});
  await expect(theme).toBeVisible();
  await theme.press('Enter');
  await expect(page.locator('.wf-editorial-workspace')).toHaveAttribute('data-theme','light');
  await expect(page.getByRole('button',{name:'Dark theme',exact:true})).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Active business'})).toHaveValue(tenant.id);
  await page.screenshot({path:info.outputPath('winterfell-operations-phone.png'),animations:'disabled'});

  await page.goto('/queue');
  await expect(page.getByRole('heading',{name:'Queue command',exact:true})).toHaveCSS('font-family','Georgia, "Times New Roman", serif');
  await expect(page.getByRole('button',{name:'Refresh',exact:true})).toBeEnabled();
  await expect(page.locator('.wf-metric').first()).toHaveCSS('animation-name','none');
  const dimensions=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:window.innerWidth}));
  expect(dimensions.width).toBeLessThanOrEqual(dimensions.viewport);
  await page.screenshot({path:info.outputPath('winterfell-queue-phone.png'),animations:'disabled'});
  expect(writes).toEqual([]);
});
