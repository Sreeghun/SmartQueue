import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test('calendar distinguishes an empty filter from an unavailable page at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T20:00:00Z'));
    const day='2030-01-08';
    const tenant={id:'calendar-filter-tenant',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'calendar-filter-session',user_id:'calendar-filter-staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const intervals=Array.from({length:100},(_,index)=>({
      id:'f'+index,professional:'Sample professional',service:'Synthetic consultation',
      starts_at:'2030-01-08T03:30:00Z',allocation:'walk_in',available:true,published:false,duration_min:30,buffer_min:0,
    }));
    const reads=[],writes=[];
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        const offset=Number(url.searchParams.get('offset')??0);
        reads.push({day:url.searchParams.get('day'),offset});
        expect(url.searchParams.get('day')).toBe(day);
        if(offset===100){
          await pending;
          return route.fulfill({status:503,json:{message:'Temporary outage'}});
        }
        return route.fulfill({json:intervals});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=calendar');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    const pages=calendar.getByRole('group',{name:'Interval pages'});
    const next=pages.getByRole('button',{name:'Next intervals'}),previous=pages.getByRole('button',{name:'Previous intervals'});
    await expect(next).toBeEnabled();
    await calendar.getByLabel('Capacity').selectOption('appointment');
    await expect(calendar.getByRole('status').filter({hasText:'No matches for this capacity filter on this page.'})).toBeVisible();
    await expect(calendar.getByRole('button',{pressed:true,name:/January/})).toContainText('100 loaded');
    await expect(calendar.getByRole('list',{name:'Loaded intervals'})).toHaveCount(0);
    const reset=calendar.getByRole('button',{name:'Show all intervals'});
    await expect(reset).toBeVisible();
    const checkFit=async()=>expect(await calendar.evaluate(el=>{
      const bounds=el.getBoundingClientRect();
      const css=getComputedStyle(el);
      const beyond=el.scrollWidth<=el.clientWidth?[]:[...el.querySelectorAll('*')].flatMap(node=>{
        const r=node.getBoundingClientRect();
        return node.checkVisibility()&&r.width>0&&r.right>bounds.right+1?
          [{node:node.tagName,label:(node.textContent??'').slice(0,35),right:r.right}]:[];
      }).slice(0,8);
      const controls=[...el.querySelectorAll('[aria-label="Interval pages"] button')].map(button=>button.getBoundingClientRect());
      return {page:document.documentElement.scrollWidth<=innerWidth,region:el.scrollWidth<=el.clientWidth,beyond,
        gutters:innerWidth>520||[css.paddingInlineStart,css.paddingInlineEnd].every(value=>parseFloat(value)>=10&&parseFloat(value)<=16),
        controls:controls.every(r=>r.width>=44&&r.height>=44&&r.left>=bounds.left&&r.right<=bounds.right)&&
          (controls[0].right<=controls[1].left||controls[0].bottom<=controls[1].top)};
    })).toEqual({page:true,region:true,beyond:[],gutters:true,controls:true});
    await checkFit();
    await calendar.screenshot({path:info.outputPath('calendar-filter-no-matches.png'),animations:'disabled'});
    await reset.focus();
    await page.keyboard.press('Enter');
    const context=calendar.getByText(/8 January 2030 · Asia\/Kolkata/);
    await expect(context).toBeFocused();
    await expect(calendar.getByRole('listitem')).toHaveCount(100);
    await next.focus();
    await page.keyboard.press('Enter');
    await expect(next).toBeDisabled();
    await expect(next).toBeFocused();
    await expect(calendar.getByRole('listitem')).toHaveCount(0);
    await page.keyboard.press('Enter');
    expect(reads).toEqual([{day,offset:0},{day,offset:100}]);
    release();
    await expect(calendar.getByRole('alert')).toContainText('Couldn’t load this date’s intervals.');
    await expect(next).toBeFocused();
    await expect(previous).toBeEnabled();
    await previous.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByRole('listitem')).toHaveCount(100);
    await expect(previous).toBeFocused();
    await expect(previous).toBeDisabled();
    expect(reads).toEqual([{day,offset:0},{day,offset:100},{day,offset:0}]);
    expect(writes).toEqual([]);
    await checkFit();
  });
}
