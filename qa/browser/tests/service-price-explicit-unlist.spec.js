import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`a blank price draft is not an automatic unlist at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'price-unlist-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'price-unlist-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    let service={id:'sample-consultation',name:'Sample consultation',active:true,duration_min:30,capacity:1,
      price_minor:35050,price_version:2};
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[service],next_cursor:null}});
      if(p==='/services/'+service.id+'/price'){
        expect(req.method()).toBe('PATCH');
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        const body=req.postDataJSON();
        writes.push(body);
        service={...service,price_minor:body.price_minor,price_version:service.price_version+1};
        return route.fulfill({json:service});
      }
      if(req.method()!=='GET')writes.push(p);
      if(p==='/branches'||p==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=configuration');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const editor=page.getByRole('form',{name:service.name+' listed price'});
    const input=editor.getByRole('textbox',{name:/Listed price for/});
    const remove=editor.getByRole('button',{name:'Remove listed price'});
    const restore=editor.getByRole('button',{name:'Restore saved price'});
    const save=editor.getByRole('button',{name:'Save listed price'});
    const formatted=amount=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amount);
    await expect(input).toHaveValue('350.5');
    await input.fill('');
    await input.press('Enter');
    await expect(input).toBeFocused();
    await expect(editor.getByText(formatted(350.5),{exact:false})).toBeVisible();
    await expect(remove).toHaveAccessibleDescription(/saved price stays listed.*Enter 0 to list/);
    expect(writes).toEqual([]);
    const [a,b]=await Promise.all([restore.boundingBox(),remove.boundingBox()]);
    for(const box of [a,b]){
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width);
    }
    expect(a.x+a.width<=b.x||a.y+a.height<=b.y).toBe(true);
    expect(await editor.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);

    await restore.focus();
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('350.5');
    await expect(remove).toHaveCount(0);
    expect(writes).toEqual([]);
    await input.fill('0');
    await save.click();
    await expect(editor.getByText(formatted(0),{exact:false})).toBeVisible();
    expect(writes).toEqual([{price_minor:0,expected_version:2}]);
    await input.fill('');
    await input.press('Enter');
    await expect(remove).toBeEnabled();
    expect(writes).toHaveLength(1);
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(editor.getByText('No price listed',{exact:false})).toBeVisible();
    expect(writes).toEqual([{price_minor:0,expected_version:2},{price_minor:null,expected_version:3}]);
  });
}
