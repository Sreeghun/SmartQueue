import {expect,test} from '@playwright/test';

for(const [width,textSize] of [[320,200],[390,100],[390,150],[1280,100]]){
  test('assigned counter explains hold, release and service at '+width+' / '+textSize+'%',async({page},info)=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    const now=Date.now();
    const tenant={id:'action-tenant',name:'Maple Studio',timezone:'UTC',status:'active',role:'counter_staff'};
    const session={session_id:'action-session',user_id:'operator',expires_at:new Date(now+3600000).toISOString(),
      can_use_operations:false,can_use_queue:true};
    const row={id:'action-counter',name:'Consultation station',service:'Consultation',session_id:'action-lane',
      session_status:'open',waiting:2,next_token:null,
      active:{id:'fixture-assigned-ticket',number:19,version:1,status:'checked_in',call_held:true,
        starts_at:new Date(now+600000).toISOString()}};
    const writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/schedule/reception-bookings/'+row.active.id){
        expect(req.method()).toBe('PATCH');
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        const data=req.postDataJSON();
        writes.push(data);
        row.active.version++;
        if(data.action==='resume_call')row.active.call_held=false;
        if(data.action==='start'){
          row.active.status='serving';
          row.active.expected_end=new Date(now+1200000).toISOString();
        }
        return route.fulfill({json:{status:row.active.status,version:row.active.version}});
      }
      const result={'/auth/web/session':session,'/tenants':{items:[tenant]},'/queue/my-counters':[row]}[path];
      return route.fulfill(result?{json:result}:{status:404});
    });
    await page.goto('/queue');
    await page.addStyleTag({content:'html{font-size:'+textSize+'%!important}'});
    const desk=page.getByRole('region',{name:row.name});
    const resume=desk.getByRole('button',{name:'Resume call'});
    const start=desk.getByRole('button',{name:'Start service'});
    await expect(resume).toHaveAccessibleDescription(/Resuming does not start service/,{timeout:15000});
    const guidance=desk.locator('[id][tabindex="-1"]');
    await expect(start).toBeDisabled();
    await expect(desk.getByText('Resume the call first')).toBeVisible();
    const checkLayout=async()=>{
      expect(await desk.evaluate(panel=>{
        const bounds=panel.getBoundingClientRect();
        const controls=Array.from(panel.querySelectorAll('.sq-actions button')).map(button=>button.getBoundingClientRect());
        return document.documentElement.scrollWidth<=innerWidth&&
          panel.scrollWidth<=panel.clientWidth&&controls.every(r=>r.width>=44&&r.height>=44&&
            r.left>=bounds.left&&r.right<=bounds.right&&controls.every(o=>o===r||r.right<=o.left||o.right<=r.left||r.bottom<=o.top||o.bottom<=r.top));
      })).toBe(true);
    };
    await checkLayout();
    const customerLink=page.getByRole('navigation',{name:'Business navigation'}).getByRole('link',{name:'Customer experience'});
    expect(await customerLink.evaluate(link=>{
      const nav=link.closest('nav'),span=link.querySelector('span');
      const label=span.getBoundingClientRect(),bounds=nav.getBoundingClientRect();
      return label.left>=bounds.left&&label.right<=bounds.right&&span.scrollWidth<=span.clientWidth;
    })).toBe(true);
    expect(writes).toHaveLength(0);
    await resume.scrollIntoViewIfNeeded();
    await desk.screenshot({path:info.outputPath('counter-held-next-step.png'),animations:'disabled'});
    await resume.focus();
    await page.keyboard.press('Enter');
    await expect(desk.getByText('Wait for the reserved time')).toBeVisible();
    await expect(start).toHaveAccessibleDescription(/Counter status refreshes automatically/);
    await expect(guidance).toBeFocused();
    await expect(start).toBeDisabled();
    expect(writes).toEqual([{action:'resume_call',expected_version:1}]);
    row.active.starts_at='invalid-start-time';
    await page.getByRole('button',{name:'Refresh counters'}).click();
    await expect(desk.getByText('The start time is unavailable.',{exact:false})).toBeVisible();
    await expect(start).toBeDisabled();
    row.active.starts_at=new Date(now-5000).toISOString();
    await page.getByRole('button',{name:'Refresh counters'}).click();
    await expect(desk.getByText('Start when the customer is ready')).toBeVisible();
    await expect(start).toBeEnabled();
    await checkLayout();
    await start.focus();
    await page.keyboard.press('Space');
    const complete=desk.getByRole('button',{name:'Complete service'});
    await expect(complete).toHaveAccessibleDescription(/Complete when service ends/);
    await expect(desk.getByText(/In service/)).toBeVisible();
    await expect(guidance).toBeFocused();
    await expect(complete).toHaveCSS('animation-name','none');
    await checkLayout();
    expect(writes).toEqual([{action:'resume_call',expected_version:1},{action:'start',expected_version:2}]);
  });
}
