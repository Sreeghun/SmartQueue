import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`Locations resource retry wraps its branch status and preserves focus at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'long-location-status',name:'Sample studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'long-location-session',user_id:'fixture-user',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const branch={id:'fixture-branch',name:'SyntheticLongBranch'.repeat(4),active:true,version:1,timezone:tenant.timezone};
    const writes=[],reads=[];
    let failRead,finishRetry;
    const pending=new Promise(resolve=>{failRead=resolve;});
    const retrying=new Promise(resolve=>{finishRetry=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET'){writes.push([path,req.method()]);return route.fulfill({status:409,json:{}});}
      if(path==='/resources'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        reads.push(url.searchParams.get('branch_id'));
        if(reads.length===1){
          await pending;
          return route.fulfill({status:503,json:{message:'Fixture temporarily unavailable'}});
        }
        await retrying;
        return route.fulfill({json:{items:[],next_cursor:null}});
      }
      const fixtures={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[]},'/branches':{items:[branch],next_cursor:null}};
      return route.fulfill({json:fixtures[path]??[]});
    });
    try{
      await page.goto('/operations?tab=locations');
      await page.addStyleTag({content:`html{font-size:${text}%!important}`});
      const inventory=page.locator('#locations-inventory');
      await inventory.locator('summary').first().press('Enter');
      await inventory.getByRole('button',{name:'View resources for '+branch.name}).press('Enter');
      await expect(inventory.getByRole('heading',{name:'Resources',exact:true})).toBeFocused();
      const measure=()=>inventory.evaluate(node=>({outer:node.clientWidth,actual:node.scrollWidth,
        page:document.documentElement.scrollWidth,viewport:innerWidth}));
      await expect(inventory.getByText('Loading resources for '+branch.name+'.',{exact:true})).toBeVisible();
      const loading=await measure();
      failRead();
      await expect(inventory.getByRole('alert')).toHaveText('Could not load resources for '+branch.name+'.');
      const failed=await measure();
      const retry=inventory.getByRole('button',{name:'Retry loading resources'});
      await retry.press('Enter');
      await expect.poll(()=>reads.slice()).toEqual([branch.id,branch.id]);
      await expect(inventory.getByText('Loading resources for '+branch.name+'.',{exact:true})).toBeVisible();
      const retryLayout=await measure();
      finishRetry();
      await expect(inventory.getByText('No resources in this branch.',{exact:true})).toBeVisible();
      const picker=inventory.getByLabel('Branch for resources');
      await expect(picker).toBeFocused();
      await expect(picker).toHaveValue(branch.id);
      await expect(inventory.getByRole('alert')).toHaveCount(0);
      expect(reads).toEqual([branch.id,branch.id]);
      expect(writes).toEqual([]);
      for(const [state,geometry] of Object.entries({loading,failed,retryLayout,settled:await measure()})){
        expect(geometry.actual,`inventory width when ${state}`).toBeLessThanOrEqual(geometry.outer+1);
        expect(geometry.page,`page width when ${state}`).toBeLessThanOrEqual(geometry.viewport);
      }
    }finally{failRead();finishRetry();await page.unrouteAll({behavior:'wait'});}
  });
}
