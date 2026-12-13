import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`counter roster contains long labels before and during refresh at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'counter-roster-reflow',name:'Sample studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'fixture-counter-roster',user_id:'fixture-user',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const service={id:'fixture-service',name:'SyntheticDiagnosticEquipment'.repeat(4),active:true};
    const counter={id:'fixture-counter',name:'SyntheticCounterName'.repeat(3),service_id:service.id,assigned_user_ids:[]};
    const rawStaff=[{user_id:'e1a80b00-152c-4d44-9664-e18dfd9b293e',role:'counter_staff'}];
    let finish;
    const pending=new Promise(resolve=>{finish=resolve;});
    const writes=[],reads=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET'){writes.push([path,req.method()]);return route.fulfill({status:409,json:{}});}
      if(path==='/queue/counters'||path==='/queue/counter-staff'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        reads.push(path);
        if(path==='/queue/counters'&&reads.filter(path=>path==='/queue/counters').length>1)await pending;
        return route.fulfill({json:path==='/queue/counters'?[counter]:rawStaff});
      }
      const fixtures={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[service]}};
      return route.fulfill({json:fixtures[path]??[]});
    });
    try{
      await page.goto('/operations?tab=service-counters');
      await page.addStyleTag({content:`html{font-size:${text}%!important}`});
      const panel=page.locator('#service-counters');
      const row=panel.locator('article').filter({has:page.getByRole('heading',{name:counter.name,exact:true})});
      const refresh=panel.getByRole('button',{name:'Refresh counters'});
      const assign=row.getByRole('button',{name:'Assign staff'});
      const select=row.getByLabel('Staff for '+counter.name);
      await expect(assign).toBeEnabled();
      const geometry=()=>row.evaluate(node=>{
        const controls=[...node.querySelectorAll('button,select')].map(el=>el.getBoundingClientRect());
        return {client:node.clientWidth,scroll:node.scrollWidth,doc:document.documentElement.scrollWidth,
          within:controls.every(box=>box.left>=0&&box.right<=innerWidth),
          overlap:controls.some((a,i)=>controls.slice(i+1).some(b=>a.right>b.left&&b.right>a.left&&a.bottom>b.top&&b.bottom>a.top))};
      });
      const ready=await geometry();
      await refresh.press('Enter');
      await expect(panel.getByRole('status')).toContainText('Changes are paused until this check finishes.');
      await expect(refresh).toBeFocused();
      await expect(assign).toBeDisabled();
      await expect(select).toBeDisabled();
      await page.keyboard.press('Enter');
      await expect.poll(()=>reads.length).toBe(4);
      const checking=await geometry();
      finish();
      await expect(panel.getByRole('status')).toContainText('Counters and staff refreshed.');
      await expect(refresh).toBeFocused();
      await expect(assign).toBeEnabled();
      expect(writes).toEqual([]);
      expect(reads.filter(path=>path==='/queue/counters')).toHaveLength(2);
      expect(reads.filter(path=>path==='/queue/counter-staff')).toHaveLength(2);
      for(const g of [ready,checking,await geometry()]){
        expect(g.doc).toBeLessThanOrEqual(width);
        expect(g.scroll).toBeLessThanOrEqual(g.client+1);
        expect(g.within).toBe(true);
        expect(g.overlap).toBe(false);
      }
    }finally{finish();await page.unrouteAll({behavior:'wait'});}
  });
}
