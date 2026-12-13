import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[768,150]]) {
  test(`Service Modes fits long labels and discards a stale draft at ${width}px`, async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'mode-long-label',name:'Sample studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'fixture-mode',user_id:'fixture-user',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    let service={id:'fixture-service',name:'SyntheticConsultationAndEquipment'.repeat(3),active:true,
      duration_min:30,capacity:1,mode:'hybrid',mode_version:1};
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET'){writes.push([path,req.method()]);return route.fulfill({status:409,json:{}});}
      const data={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[service]}};
      return route.fulfill({json:data[path]??[]});
    });
    await page.goto('/operations?tab=configuration');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const editor=page.getByRole('form',{name:service.name+' service mode'});
    const mode=editor.getByRole('combobox');
    const save=editor.getByRole('button',{name:'Save service mode'});
    await mode.focus();
    await mode.selectOption('queue_only');
    await expect(mode).toBeFocused();
    await expect(save).toBeEnabled();
    await expect(editor).toContainText('Already-booked appointments stay in place.');
    const geometry=await editor.evaluate(node=>{
      const select=node.querySelector('select').getBoundingClientRect();
      const button=node.querySelector('button').getBoundingClientRect();
      return {actual:node.scrollWidth,outer:node.clientWidth,viewport:innerWidth,
        document:document.documentElement.scrollWidth,select:select.right,save:button.right,nonoverlap:select.bottom<=button.top};
    });
    service={...service,mode:'appointment_only',mode_version:2};
    const refresh=page.getByRole('button',{name:'Refresh',exact:true});
    await refresh.press('Enter');
    await expect(editor.getByText('Current mode: Appointments only',{exact:false})).toBeVisible();
    await expect(mode).toHaveValue('appointment_only');
    await expect(save).toBeDisabled();
    await expect(refresh).toBeFocused();
    expect(writes).toEqual([]);
    expect(geometry.actual).toBeLessThanOrEqual(geometry.outer+1);
    expect(geometry.document).toBeLessThanOrEqual(geometry.viewport);
    expect(geometry.select).toBeLessThanOrEqual(geometry.viewport);
    expect(geometry.save).toBeLessThanOrEqual(geometry.viewport);
    expect(geometry.nonoverlap).toBe(true);
  });
}
