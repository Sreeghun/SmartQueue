import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,200],[390,175]]) {
  test(`Reservations proposal Escape returns to its opener at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T08:00:00Z'));
    const days=['2030-01-07','2030-01-08','2030-01-09'];
    const tenant={id:'staff-proposal-focus',name:'Sample studio',role:'receptionist',timezone:'UTC',status:'active'};
    const session={session_id:'proposal-focus-session',user_id:'fixture-user',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const slot=(id,date,name,available=true)=>({id,tenant_id:tenant.id,timezone:tenant.timezone,
      service_id:'fixture-service',service:'SyntheticConsultation'.repeat(4),professional_id:'fixture-professional',professional:name,
      branch_name:'Sample branch',allocation:'appointment',available,published:true,
      starts_at:date+'T10:00:00Z',estimated_finish:date+'T10:30:00Z'});
    const booking={id:'fixture-booking',token_number:42,status:'confirmed',source:'self',version:3,
      slot:slot('original',days[0],'Original professional',false)};
    const reads=[],writes=[];
    let releaseStale,markStaleDone;
    const stale=new Promise(resolve=>{releaseStale=resolve;});
    const staleDone=new Promise(resolve=>{markStaleDone=resolve;});
    await page.route('**/api/v1/**', async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET'){writes.push([req.method(),path]);return route.fulfill({status:409,json:{}});}
      if(path==='/schedule/catalog'){
        const day=url.searchParams.get('day');
        expect(url.searchParams.get('tenant_id')).toBe(tenant.id);
        reads.push(day);
        if(day===days[0])return route.fulfill({json:[slot('first',day,'First replacement')]});
        if(day===days[2])return route.fulfill({json:[slot('fresh',day,'Fresh replacement')]});
        expect(day).toBe(days[1]);
        await stale;
        try{await route.fulfill({json:[slot('stale',day,'Superseded replacement')]});}
        catch{/* Date change aborts the old read; the route can already be closed. */}
        finally{markStaleDone();}
        return;
      }
      const prepared={
        '/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[]},
        '/schedule/professionals':[],'/schedule/slots':[],'/schedule/reception-bookings':[booking],
      };
      return route.fulfill(prepared[path]!==undefined?{json:prepared[path]}:{status:404,json:{}});
    });
    try{
      await page.goto('/operations?tab=reservations');
      await page.addStyleTag({content:`html{font-size:${zoom}%!important}`});
      const opener=page.getByRole('button',{name:'Propose a new time',exact:true});
      await opener.press('Enter');
      const sheet=page.getByRole('dialog',{name:'Propose a new time'});
      const send=sheet.getByRole('button',{name:'Send proposal to customer'});
      const date=sheet.getByLabel(/New appointment date/);
      await sheet.getByRole('button',{name:/First replacement/}).press('Enter');
      await expect(send).toBeDisabled();
      await sheet.getByRole('button',{name:'Review selection'}).press('Enter');
      await expect(send).toBeEnabled();
      await date.fill(days[1]);
      await expect.poll(()=>reads.slice()).toEqual(days.slice(0,2));
      await expect(send).toBeDisabled();
      await date.fill(days[2]);
      await expect(sheet.getByRole('button',{name:/Fresh replacement/})).toBeVisible();
      releaseStale();
      await staleDone;
      await expect(sheet.getByRole('button',{name:/Superseded replacement/})).toHaveCount(0);
      await expect(send).toBeDisabled();
      expect(await sheet.evaluate(node=>node.scrollWidth<=node.clientWidth+1
        &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(reads).toEqual(days);
      expect(writes).toEqual([]);
    }finally{releaseStale();await page.unrouteAll({behavior:'wait'});}
  });
}
