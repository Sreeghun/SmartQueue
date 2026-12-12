import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[1280,125]]) {
  test(`branch card opens only its scoped resource inventory at ${width}px`,async ({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'location-resource-fixture',name:'Sample Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'location-resource-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true};
    const first={id:'west',name:'Sample West Studio Branch',active:true,version:1,timezone:tenant.timezone};
    const second={id:'east',name:'Sample East Studio Branch',active:true,version:1,timezone:tenant.timezone};
    const reads=[],writes=[];
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/branches')return route.fulfill({json:{items:[first,second],next_cursor:null}});
      if(path==='/resources'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        const branch_id=url.searchParams.get('branch_id');
        reads.push(branch_id);
        if(branch_id===second.id)await held;
        const name=branch_id===first.id?'West diagnostic equipment':'East diagnostic equipment';
        return route.fulfill({json:{items:[{id:branch_id===first.id?'11111111-1111-4111-8111-111111111111':'22222222-2222-4222-8222-222222222222',branch_id,name,kind:'Equipment',active:true,version:1}],next_cursor:null}});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=locations');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#locations-inventory');
    await panel.locator('summary').first().click();
    const picker=panel.getByLabel('Branch for resources');
    await picker.selectOption(first.id);
    await expect(panel.getByRole('heading',{name:'West diagnostic equipment'})).toBeVisible();
    const east=panel.getByRole('button',{name:'View resources for '+second.name});
    const eastCard=east.locator('xpath=ancestor::article');
    await expect(eastCard.getByText('Archive this branch only after all its active resources have been archived.')).toBeVisible();
    const box=await east.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    await east.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('heading',{name:'Resources',exact:true})).toBeFocused();
    await expect(panel.getByText('Loading resources for '+second.name+'.')).toBeVisible();
    await expect(panel.getByRole('heading',{name:'West diagnostic equipment'})).toHaveCount(0);
    release();
    await expect(picker).toHaveValue(second.id);
    await expect(panel.getByRole('heading',{name:'East diagnostic equipment'})).toBeVisible();
    expect(reads).toEqual([first.id,second.id]);
    expect(writes).toEqual([]);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
