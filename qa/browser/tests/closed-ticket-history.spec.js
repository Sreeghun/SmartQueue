import {expect,test} from '@playwright/test';

const day='2030-01-08';
const when='2030-01-08T06:00:00.000001Z';
const service={id:'history-service',name:'Consultation',active:true};
const session={session_id:'history-fixture',user_id:'history-staff',expires_at:'2099-01-01T00:00:00Z',
  can_use_operations:true,can_use_queue:true};
const tenant=(id,role)=>({id,name:id,role,status:'active',timezone:'Asia/Kolkata'});
const row=(number,closed_at=when,status='cancelled')=>({token_number:number,closed_at,status});

for(const [width,role] of [[320,'receptionist'],[390,'manager']]){
  test('staff history is scoped, on demand and read only at '+width+'px',async({page},info)=>{
    await page.setViewportSize({width,height:760});
    await page.emulateMedia({reducedMotion:'reduce'});
    let reads=0,deny;
    const pendingDenial=new Promise(resolve=>{deny=resolve;});
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant('Test East',role),tenant('Test West','counter_staff')]}});
      if(path==='/services')return route.fulfill({json:{items:[service]}});
      if(path==='/queue/sessions')return route.fulfill({json:[{id:'history-lane',service_id:service.id,status:'open',
        version:1,business_date:day}]});
      if(path==='/queue/sessions/history-lane/closed-tickets'){
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        expect(req.headers()['x-tenant-id']).toBe('Test East');
        expect(url.searchParams.get('include_completed')).toBe('true');
        if(++reads===1)return route.fulfill({json:{items:[row(8,'2030-02-31T06:00:00Z')],capped:false}});
        if(reads===2)return route.fulfill({json:{items:Array.from({length:50},(_,i)=>row(81-i,when,i===0?'completed':'cancelled')),capped:true}});
        if(reads===3){await pendingDenial;return route.fulfill({status:403,json:{code:'PERMISSION_DENIED'}});}
        return route.fulfill({json:{items:[],capped:false}});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
    const summary=page.getByText('Recently closed tickets',{exact:true});
    await expect(summary).toBeVisible();
    expect(reads).toBe(0);
    await summary.focus();
    await page.keyboard.press('Enter');
    const panel=page.getByRole('region',{name:'Recently closed tickets'});
    const refresh=panel.getByRole('button',{name:'Refresh closed tickets'});
    await expect(panel.getByRole('alert')).toContainText('Could not load closed tickets');
    await expect(panel.getByText('WF-0008')).toHaveCount(0);
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByText('WF-0081',{exact:true})).toBeVisible();
    await expect(panel.locator('li').first()).toContainText('Completed');
    await expect(panel.locator('li').nth(1)).toContainText('Cancelled');
    await expect(panel.getByRole('status')).toContainText('Showing the latest 50');
    await expect(refresh).toBeFocused();
    await expect(panel.locator('time').first()).toHaveAttribute('datetime',when);
    expect(await panel.locator('time').first().textContent()).toMatch(/11:30/);
    expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
    await panel.getByRole('status').scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('closed-ticket-history-'+width+'.png'),animations:'disabled'});
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status')).toContainText('Loading closed tickets');
    await expect(panel.getByText('WF-0081')).toHaveCount(0);
    deny();
    await expect(panel.getByRole('alert')).toContainText('not available for this queue or account');
    await expect(panel.getByText('WF-0081')).toHaveCount(0);
    await expect(refresh).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status')).toHaveText('No closed tickets for this queue today.');
    expect(reads).toBe(4);
    await page.getByLabel('Business',{exact:true}).selectOption('Test West');
    await expect(page.getByText('Recently closed tickets',{exact:true})).toHaveCount(0);
    expect(reads).toBe(4);
    expect(writes).toEqual([]);
  });
}
