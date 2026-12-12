import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`inventory refresh verifies a later-page selected branch at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'paged-branch-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'paged-branch-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_queue:true,can_use_operations:true};
    const branch=(id,name,version=1)=>({id,name,version,active:true,timezone:tenant.timezone});
    const first=Array.from({length:25},(_,i)=>branch('11111111-1111-4111-8111-'+String(i).padStart(12,'0'),'Sample branch '+(i+1)));
    const later=branch('22222222-2222-4222-8222-222222222222','Later Page Sample Branch',3);
    const resource={
      id:'33333333-3333-4333-8333-333333333333',branch_id:later.id,name:'Previous equipment',kind:'Equipment',active:true,version:1,
    };
    let release,firstReads=0;
    const held=new Promise(resolve=>{release=resolve;});
    const branchReads=[],resourceReads=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[]}});
      if(p==='/branches'||p==='/resources'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      }
      if(p==='/branches'){
        const cursor=url.searchParams.get('cursor');
        branchReads.push(cursor);
        if(!cursor){
          firstReads++;
          return route.fulfill({json:{items:first,next_cursor:firstReads===1?'initial-page-2':firstReads===2?'fresh-page-2':null}});
        }
        if(cursor==='initial-page-2')return route.fulfill({json:{items:[later],next_cursor:null}});
        expect(cursor).toBe('fresh-page-2');
        await held;
        return route.fulfill({json:{items:[{...later,version:4}],next_cursor:null}});
      }
      if(p==='/resources'){
        const id=url.searchParams.get('branch_id');
        resourceReads.push(id);
        expect(id).toBe(later.id);
        return route.fulfill({json:{items:[
          resourceReads.length===1?resource:{...resource,name:'Current equipment',version:2},
        ],next_cursor:null}});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=locations');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#locations-inventory');
    await panel.locator('summary').first().click();
    await panel.getByRole('button',{name:'Load more branches'}).press('Enter');
    const picker=panel.getByLabel('Branch for resources');
    await picker.selectOption(later.id);
    await expect(panel.getByRole('heading',{name:'Previous equipment'})).toBeVisible();
    const refresh=panel.getByRole('button',{name:'Refresh inventory'});
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>branchReads).toEqual([null,'initial-page-2',null,'fresh-page-2']);
    await expect(refresh).toBeFocused();
    await expect(picker).toHaveValue(later.id);
    await expect(picker).toBeDisabled();
    expect(resourceReads).toEqual([later.id]);
    release();
    await expect(panel.getByRole('heading',{name:'Current equipment'})).toBeVisible();
    await expect(panel.getByRole('heading',{name:'Previous equipment'})).toHaveCount(0);
    await expect(picker).toHaveValue(later.id);
    await expect(picker).toBeEnabled();
    await expect(refresh).toBeFocused();
    const box=await picker.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status').filter({hasText:'The selected branch isn’t in the refreshed list.'})).toBeVisible();
    await expect(picker).toHaveValue('');
    await expect(panel.getByRole('heading',{name:'Current equipment'})).toHaveCount(0);
    expect(branchReads).toEqual([null,'initial-page-2',null,'fresh-page-2',null]);
    expect(resourceReads).toEqual([later.id,later.id]);
    expect(writes).toEqual([]);
  });
}
