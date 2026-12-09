import {expect,test} from '@playwright/test';

test('owner records an incident, previews impact and confirms resolution',async({page},info)=>{
  const tenant={id:'incident-business',name:'Sample Care Studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'incident-session',user_id:'owner',expires_at:new Date(Date.now()+3600000).toISOString(),
    can_use_operations:true,can_use_queue:true};
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const writes=[];
  let stored=null;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')
      return route.fulfill({json:[]});
    if(path==='/branches')return route.fulfill({json:{items:[{id:'branch',name:'Hanamkonda Branch',active:true}],next_cursor:null}});
    if(path==='/resources'){
      expect(url.searchParams.get('branch_id')).toBe('branch');
      return route.fulfill({json:{items:[{id:'scanner',name:'Sample scanner',active:true}],next_cursor:null}});
    }
    if(path.startsWith('/schedule/disruptions')){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(path==='/schedule/disruptions'){
        const visible=stored&&(!stored.resolved_at||url.searchParams.get('include_resolved')==='true');
        return route.fulfill({json:{items:visible?[stored]:[],has_more:false}});
      }
      if(path.endsWith('/impact')){
        expect(req.method()).toBe('GET');
        return route.fulfill({json:{appointments:[{booking_id:'sample-booking',starts_at:day+'T04:45:00Z',
          ends_at:day+'T05:00:00Z'}],has_more:false}});
      }
      expect(req.method()).toBe('PUT');
      writes.push(path);
      if(path.endsWith('/resolve')){
        stored={...stored,resolved_at:day+'T04:50:00Z'};
      }else{
        const body=req.postDataJSON();
        expect(body).toMatchObject({cause:'equipment_failure',branch_id:'branch',resource_id:'scanner',
          professional_id:null,blocks_appointments:false,start_at:day+'T04:30:00.000Z',end_at:day+'T06:30:00.000Z'});
        stored={...body,id:path.split('/').at(-1),subject_label:'Sample scanner',resolved_at:null};
      }
      return route.fulfill({json:stored});
    }
    if(req.method()!=='GET')throw new Error('Unexpected write '+path);
    return route.fulfill({status:404,json:{message:'Not in fixture'}});
  });
  await page.goto('/operations?tab=reservations');
  await page.getByText('Disruption tracker',{exact:true}).click();
  await expect(page.getByText(/Recording alone does not block availability/)).toBeVisible();
  await page.getByLabel('Disruption reason').selectOption('equipment_failure');
  await page.getByRole('combobox',{name:'Branch',exact:true}).selectOption('branch');
  await page.getByRole('combobox',{name:'Equipment',exact:true}).selectOption('scanner');
  await page.getByLabel('Disruption start').fill(day+'T10:00');
  await page.getByLabel('Disruption end').fill(day+'T12:00');
  await page.getByRole('button',{name:'Record disruption'}).click();
  await expect(page.getByText('Disruption recorded. No appointments or availability changed.')).toBeVisible();
  await page.getByRole('button',{name:'View affected appointments'}).click();
  await expect(page.getByRole('region',{name:'Affected appointments'})).toContainText('sample-booking');
  expect(writes).toHaveLength(1);
  await page.locator('details').filter({has:page.getByText('Disruption tracker',{exact:true})})
    .screenshot({path:info.outputPath('disruption-tracker.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Mark resolved'}).click();
  await page.getByRole('button',{name:'Keep open'}).click();
  expect(writes).toHaveLength(1);
  await page.getByRole('button',{name:'Mark resolved'}).click();
  await page.getByRole('button',{name:'Confirm resolution'}).click();
  await expect(page.getByText('Disruption marked resolved. No appointments changed.')).toBeVisible();
  await expect(page.getByText('No disruptions on this page.')).toBeVisible();
  await page.getByLabel('Include resolved disruptions').check();
  await expect(page.getByText('Equipment failure · Resolved')).toBeVisible();
  expect(writes).toHaveLength(2);
});
