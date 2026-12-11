import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test('staff filter only the scoped loaded closed-ticket history at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'history-test-studio',name:'Sample studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'history-outcomes',user_id:'fixture-staff',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
    const service={id:'history-fixture-service',name:'Consultation',active:true};
    const date='2030-01-08',closed_at=date+'T06:00:00Z';
    const rows=Array.from({length:50},(_,index)=>({token_number:51-index,status:'cancelled',closed_at}));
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
        {id:'fixture-lane',service_id:service.id,status:'open',version:1,business_date:date},
      ]});
      if(path==='/queue/sessions/fixture-lane/closed-tickets'){
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(url.search).toBe('?include_completed=true');
        if(++reads===1)return route.fulfill({json:{items:rows,capped:true}});
        if(reads===2){
          await pending;
          return route.fulfill({json:{items:[
            {token_number:51,status:'completed',closed_at},{token_number:50,status:'cancelled',closed_at},
          ],capped:false}});
        }
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/queue');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
    const disclosure=page.getByText('Recently closed tickets',{exact:true});
    await disclosure.click();
    const panel=page.getByRole('region',{name:'Recently closed tickets'});
    const filter=panel.getByRole('combobox',{name:'Ticket outcome'});
    await expect(panel.getByRole('listitem')).toHaveCount(50);
    await filter.focus();
    await page.keyboard.press('ArrowDown');
    await expect(filter).toHaveValue('completed');
    await expect(filter).toBeFocused();
    await expect(panel.getByRole('status')).toHaveText('No completed tickets in the latest 50 closed tickets.');
    await expect(panel.getByRole('listitem')).toHaveCount(0);
    expect(reads).toBe(1);
    await panel.screenshot({path:info.outputPath('closed-ticket-outcome-filter.png'),animations:'disabled'});
    expect(await panel.evaluate(el=>{
      const b=el.getBoundingClientRect(),r=el.querySelector('select').getBoundingClientRect();
      const withinPage=document.documentElement.scrollWidth<=innerWidth;
      const withinPanel=el.scrollWidth<=el.clientWidth;
      const outside=withinPage&&withinPanel?[]:[...document.querySelectorAll('body *')].flatMap(node=>{
        const rect=node.getBoundingClientRect();
        return node.checkVisibility()&&rect.width>0&&rect.right>innerWidth+1?
          [{kind:node.getAttribute('class')??node.tagName,text:(node.textContent??'').slice(0,55),right:rect.right}]:[];
      }).slice(-10);
      const nav=document.querySelector('.wf-command-sidebar nav');
      const navBox=nav.getBoundingClientRect();
      const navFits=innerWidth>480||[...nav.querySelectorAll('a span')].every(label=>{
        const box=label.getBoundingClientRect();return box.left>=navBox.left&&box.right<=navBox.right;
      });
      return {withinPage,withinPanel,outside,navFits,select:r.left>=b.left&&r.right<=b.right&&r.height>=44&&r.width>=44};
    })).toEqual({withinPage:true,withinPanel:true,outside:[],navFits:true,select:true});
    const refresh=panel.getByRole('button',{name:'Refresh closed tickets'});
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(refresh).toBeFocused();
    await expect(refresh).toBeDisabled();
    await expect(panel.getByRole('status')).toHaveText('Loading closed tickets.');
    await expect(panel.getByRole('listitem')).toHaveCount(0);
    release();
    await expect(filter).toHaveValue('completed');
    await expect(panel.getByRole('status')).toHaveText('Showing 1 completed ticket in today’s closed tickets.');
    await expect(panel.getByRole('listitem')).toHaveCount(1);
    await expect(panel.getByText('WF-0051',{exact:true})).toBeVisible();
    await expect(refresh).toBeFocused();
    await filter.focus();
    await page.keyboard.press('ArrowDown');
    await expect(filter).toHaveValue('cancelled');
    await expect(panel.getByText('WF-0050',{exact:true})).toBeVisible();
    await expect(panel.getByText('WF-0051',{exact:true})).toHaveCount(0);
    await expect(filter).toBeFocused();
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
  });
}
