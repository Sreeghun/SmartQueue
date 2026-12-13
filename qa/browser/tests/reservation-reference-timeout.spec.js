import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[1280,125]]){
  test('reservation reference lookup times out and retries without stale actions at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'reference-timeout-tenant',name:'Sample studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'reference-timeout-session',user_id:'fixture-staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const date='2030-03-04T05:00:00Z';
    const row=(id,token,service)=>({id,token_number:token,status:'confirmed',source:'reception',version:1,
      deadline:null,risk:'none',slot:{tenant_id:tenant.id,timezone:tenant.timezone,professional:'Sample professional',
        service,starts_at:date,estimated_finish:'2030-03-04T05:30:00Z'}});
    const old=row('sample-old',12,'Original board fixture'),late=row('sample-late',73,'Late answer fixture');
    const current=row('sample-current',73,'Current answer fixture');
    const reads=[],writes=[];
    let release,lateFinished=false;
    const deferred=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/reception-bookings'){
        if(!url.searchParams.has('token_number'))return route.fulfill({json:[old]});
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        expect(url.search).toBe('?token_number=73');
        reads.push(req.method());
        if(reads.length===1){
          await deferred;
          try { return await route.fulfill({json:[late]}); }
          catch(error) {
            if(!/Target page, context or browser has been closed|Invalid InterceptionId/.test(String(error)))throw error;
          } finally { lateFinished=true; }
          return;
        }
        return route.fulfill({json:[current]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reservations');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const panel=page.locator('#ops-bookings');
    await expect(panel.getByText(/Original board fixture/)).toBeVisible();
    await page.clock.install();
    const input=panel.getByRole('searchbox',{name:'Booking reference'}),find=panel.getByRole('button',{name:'Find booking'});
    await input.fill('WF-0073');
    await input.press('Enter');
    await expect(find).toBeDisabled();
    await expect(input).toBeFocused();
    await expect(panel.getByText(/Original board fixture/)).toHaveCount(0);
    await expect(panel.getByRole('button',{name:'cancel',exact:true})).toHaveCount(0);
    await input.press('Enter');
    await expect.poll(()=>reads.length).toBe(1);
    await page.clock.fastForward(10_100);
    const alert=panel.getByRole('alert').filter({hasText:'Booking lookup timed out.'});
    await expect(alert).toBeVisible();
    await expect(input).toHaveValue('WF-0073');
    await expect(input).toBeFocused();
    await expect(find).toBeEnabled();
    await expect(panel.getByRole('button',{name:'cancel',exact:true})).toHaveCount(0);
    await panel.screenshot({path:info.outputPath('reservation-reference-timeout.png'),animations:'disabled'});
    expect(await panel.evaluate(el=>{
      const withinPage=document.documentElement.scrollWidth<=innerWidth,withinPanel=el.scrollWidth<=el.clientWidth;
      const form=el.querySelector('form');
      const buttons=[...form.querySelectorAll('button')].map(b=>b.getBoundingClientRect());
      const outside=withinPage&&withinPanel?[]:[...document.querySelectorAll('body *')].flatMap(node=>{
        const r=node.getBoundingClientRect();return node.checkVisibility()&&r.width>0&&r.right>innerWidth+1?
          [{kind:node.getAttribute('class')??node.tagName,text:(node.textContent??'').slice(0,45),right:r.right}]:[];
      }).slice(-12);
      return {withinPage,withinPanel,outside,controls:buttons.every(r=>r.left>=0&&r.right<=innerWidth&&r.height>=44),
        noOverlap:buttons[0].right<=buttons[1].left||buttons[0].bottom<=buttons[1].top};
    })).toEqual({withinPage:true,withinPanel:true,outside:[],controls:true,noOverlap:true});
    await input.press('Enter');
    await expect(panel.getByText(/Current answer fixture/)).toBeVisible();
    const result=panel.getByRole('heading',{name:'Booking result'});
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport();
    release();
    await expect.poll(()=>lateFinished).toBe(true);
    await expect(result).toBeFocused();
    await expect(result).toBeInViewport();
    await expect(panel.getByText(/Current answer fixture/)).toBeVisible();
    await expect(panel.getByText(/Late answer fixture/)).toHaveCount(0);
    await expect(alert).toHaveCount(0);
    expect(reads).toEqual(['GET','GET']);
    expect(writes).toEqual([]);
  });
}
