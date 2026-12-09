import {expect,test} from '@playwright/test';

test('staff sees queue ages without implying continuous wait after rejoin',async({page},info)=>{
  const day=new Date(Date.now()+330*60000).toISOString().slice(0,10);
  const lane='31f9faba-f3d9-4541-9107-e61f566830b7';
  let mode='open',reads=0;
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.slice('/api/v1'.length);
    if(req.method()!=='GET')writes.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:{
      session_id:'monitor-session',user_id:'monitor-user',can_use_queue:true,can_use_operations:true,
      expires_at:'2099-01-01T00:00:00Z',
    }});
    if(path==='/tenants')return route.fulfill({json:{items:[{
      id:'monitor-tenant',name:'Sample Hanamkonda Studio',timezone:'Asia/Kolkata',role:'receptionist',status:'active',
    }]}});
    if(path==='/services')return route.fulfill({json:{items:[{id:'styling',name:'Styling'}]}});
    if(path==='/queue/sessions')return route.fulfill({json:[{id:lane,service_id:'styling',business_date:day,status:'open'}]});
    if(path==='/queue/sessions/'+lane+'/fairness'){
      reads++;
      expect(req.headers()['x-tenant-id']).toBe('monitor-tenant');
      expect(req.headers()['x-winterfell-session']).toBe('monitor-session');
      return mode==='denied'?route.fulfill({status:403,json:{code:'PERMISSION_DENIED'}}):
        route.fulfill({json:{as_of:new Date().toISOString(),business_date:day,status:mode==='rejoined'?'open':mode,waiting_count:2,
          oldest_issued_minutes:22,fifo_head_wait_minutes:mode==='open'?8:mode==='rejoined'?3:null,fifo_head_rejoined:mode!=='open',
          dispatch_guidance:{state:mode==='paused'?'queue_not_open':mode==='open'?'no_eligible_reserve':'reserve_available',
            earliest_reserve_at:mode==='rejoined'?new Date(Date.now()+180000).toISOString():null}}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/queue');
  await page.getByText('Queue wait monitor',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Queue wait monitor'});
  await panel.getByRole('button',{name:"Load today's queues"}).click();
  await expect(panel.getByLabel('Queue to monitor')).toHaveValue(lane);
  expect(reads).toBe(0);
  const refresh=panel.getByRole('button',{name:'Refresh wait times'});
  await refresh.click();
  await expect(panel.getByText('Open · 2 waiting',{exact:true})).toBeVisible();
  await expect(panel.getByText('Next ticket has waited 8 min.')).toBeVisible();
  await expect(panel.getByText(/No eligible walk-in reserve today/)).toBeVisible();
  mode='paused';
  await refresh.click();
  await expect(panel.getByText('Paused · 2 waiting',{exact:true})).toBeVisible();
  await expect(panel.getByText('Next ticket rejoined. Its current wait is not recorded.')).toBeVisible();
  await expect(panel.getByText('Next ticket has waited 8 min.')).toHaveCount(0);
  mode='rejoined';
  await refresh.click();
  await expect(panel.getByText('Next ticket has waited 3 min since rejoining.')).toBeVisible();
  await expect(panel.getByText('Next ticket rejoined. Its current wait is not recorded.')).toHaveCount(0);
  await expect(panel.getByText(/Earliest eligible walk-in reserve/)).toBeVisible();
  await panel.screenshot({path:info.outputPath('queue-wait-monitor.png'),animations:'disabled'});
  mode='denied';
  await refresh.click();
  await expect(panel.getByText('Queue wait information is no longer available to this session.')).toBeVisible();
  await expect(panel.getByText(/Oldest ticket/)).toHaveCount(0);
  expect(reads).toBe(4);
  expect(writes).toEqual([]);
});