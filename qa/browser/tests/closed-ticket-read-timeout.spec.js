import {expect,test} from '@playwright/test';

for(const [width,textSize] of [[320,200],[390,150]]){
  test('closed tickets recover without showing a late result at '+width+'px',async({page})=>{
    await page.setViewportSize({width,height:760});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install();
    const day='2030-02-03';
    const tenant={id:'sample-tenant',name:'Sample studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'sample-staff-session',user_id:'sample-staff',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
    const service={id:'sample-service',name:'Consultation',active:true};
    const row=token_number=>({token_number,closed_at:day+'T06:00:00Z',status:'completed'});
    let reads=0,release;
    const pending=new Promise(resolve=>{release=resolve;});
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[service]}});
      if(path==='/queue/sessions')return route.fulfill({json:[
        {id:'sample-lane',service_id:service.id,status:'open',version:1,business_date:day},
      ]});
      if(path==='/queue/sessions/sample-lane/closed-tickets'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(url.search).toBe('?include_completed=true');
        const number=++reads;
        if(number===2)await pending;
        await route.fulfill({json:{items:[row(number===1?12:number===2?98:34)],capped:false}})
          .catch(error=>{if(number!==2)throw error;});
        return;
      }
      return route.fulfill({json:[]});
    });
    try{
      await page.goto('/queue');
      await page.addStyleTag({content:'html{font-size:'+textSize+'%!important}'});
      await page.getByText('Service queue sessions',{exact:true}).click();
      await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
      await page.getByText('Recently closed tickets',{exact:true}).click();
      const panel=page.getByRole('region',{name:'Recently closed tickets'});
      const refresh=panel.getByRole('button',{name:'Refresh closed tickets'});
      await expect(panel.getByText('WF-0012',{exact:true})).toBeVisible();
      await refresh.focus();
      await page.keyboard.press('Enter');
      await expect.poll(()=>reads).toBe(2);
      await expect(refresh).toBeDisabled();
      await expect(panel.getByRole('listitem')).toHaveCount(0);
      await page.clock.fastForward(10100);
      await expect(panel.getByRole('alert')).toHaveText(/Closed tickets took too long/);
      await expect(refresh).toBeFocused();
      await expect(refresh).toBeEnabled();
      expect(await refresh.evaluate(el=>{
        const box=el.getBoundingClientRect();
        const target=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
        return box.width>=44&&box.height>=44&&el.contains(target)&&document.documentElement.scrollWidth<=innerWidth;
      })).toBe(true);
      expect(reads).toBe(2);
      await page.keyboard.press('Enter');
      await expect(panel.getByText('WF-0034',{exact:true})).toBeVisible();
      release();
      await page.unrouteAll({behavior:'wait'});
      await expect(panel.getByText('WF-0098',{exact:true})).toHaveCount(0);
      await expect(refresh).toBeFocused();
      expect(reads).toBe(3);
      expect(writes).toEqual([]);
    }finally{
      release();
      await page.unrouteAll({behavior:'wait'});
    }
  });
}
