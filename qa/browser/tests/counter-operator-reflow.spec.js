import {expect,test} from '@playwright/test';

test('long counter, service and reserve names stay inside a narrow operator panel',async({page},info)=>{
  await page.setViewportSize({width:320,height:820});
  const tenant={id:'reflow-tenant',name:'Sample Studio',role:'counter_staff',status:'active',timezone:'UTC'};
  const session={session_id:'reflow-session',user_id:'operator',expires_at:new Date(Date.now()+1800000).toISOString(),
    can_use_operations:false,can_use_queue:true};
  const name='North'.repeat(20);
  const row={id:'reflow-counter',name,service:'Consultation'.repeat(9),session_id:'reflow-lane',session_status:'open',
    waiting:1,next_token:{id:'reflow-ticket',number:42,version:1},active:null};
  const methods=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request();
    const endpoint=new URL(req.url()).pathname.replace('/api/v1','');
    methods.push(req.method());
    const result={
      '/auth/web/session':session,'/tenants':{items:[tenant]},'/queue/my-counters':[row],
      '/queue/sessions/reflow-lane/dispatch-options':{
        counters:[{id:row.id}],slots:[{id:'reserve',professional:'Professional'.repeat(9),starts_at:new Date().toISOString()}],timezone:'UTC',
      },
    }[endpoint];
    return route.fulfill(result?{json:result}:{status:404});
  });
  await page.goto('/queue');
  const station=page.getByRole('region',{name});
  await station.getByRole('button',{name:'Find walk-in reserves'}).click();
  const reserve=station.getByRole('combobox',{name:'Walk-in reserve'});
  await expect(reserve).toBeVisible();
  await reserve.selectOption('reserve');
  const dimensions=()=>station.evaluate(panel=>{
    const select=panel.querySelector('select').getBoundingClientRect();
    return {pageOverflow:document.documentElement.scrollWidth>innerWidth,
      panelOverflow:panel.scrollWidth>panel.clientWidth,selectClipped:select.right>panel.getBoundingClientRect().right};
  });
  await expect.poll(dimensions).toEqual({pageOverflow:false,panelOverflow:false,selectClipped:false});
  await page.addStyleTag({content:'html {font-size:200% !important;}'});
  await expect.poll(dimensions).toEqual({pageOverflow:false,panelOverflow:false,selectClipped:false});
  for (const label of ['Sign out','Toggle theme']) {
    const control=page.getByRole('button',{name:label,exact:true});
    await control.scrollIntoViewIfNeeded();
    expect(await control.evaluate(node=>{
      const r=node.getBoundingClientRect();
      return r.left>=0&&r.right<=innerWidth&&node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })).toBe(true);
  }
  await expect(reserve).toHaveValue('reserve');
  await expect(station.getByRole('button',{name:'Call WF-0042'})).toBeEnabled();
  expect(methods).toContain('GET');
  expect(methods.every(method=>method==='GET')).toBe(true);
  await page.screenshot({path:info.outputPath('counter-operator-enlarged.png'),animations:'disabled'});
});
