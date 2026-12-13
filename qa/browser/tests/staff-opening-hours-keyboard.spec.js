import {expect,test} from '@playwright/test';

for (const width of [320,390]) test(`staff can draft and explicitly save an overnight branch range using the keyboard at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:800});
  await page.emulateMedia({reducedMotion:'reduce'});
  const branch='11111111-1111-4111-8111-111111111111';
  const tenant={id:'hours-fixture',name:'Sample Branch Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'hours-fixture',user_id:'hours-member',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const writes=[];
  const monday={weekday:0,opens_at:'09:00',closes_at:'12:00'};
  const overnight={weekday:0,opens_at:'22:00',closes_at:'02:00'};
  let central={id:branch,name:'Central Studio',active:true,version:2,timezone:'Asia/Kolkata',opening_hours:[monday]};
  const west={...central,id:'22222222-2222-4222-8222-222222222222',name:'West Studio',
    opening_hours:[{weekday:0,opens_at:'13:00',closes_at:'16:00'}]};
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push([req.method(),path,req.postDataJSON()]);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path==='/branches')return route.fulfill({json:{items:[central,west],next_cursor:null}});
    if(path==='/branches/'+branch&&req.method()==='PATCH'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(req.postDataJSON()).toEqual({expected_version:2,opening_hours:[monday,overnight]});
      central={...central,version:3,opening_hours:[monday,overnight]};
      return route.fulfill({json:central});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=locations');
  await page.addStyleTag({content:'html{font-size:150%}'});
  await page.locator('#locations-inventory > summary').click();
  await page.locator('#locations-inventory article').filter({has:page.getByRole('heading',{name:'Central Studio',exact:true})}).getByText('Branch opening hours',{exact:true}).click();
  const form=page.getByRole('form',{name:'Opening hours for Central Studio'});
  const add=form.getByRole('button',{name:'Add a second time range for Monday'});
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(form.getByLabel('Monday second opening')).toBeFocused();
  await form.getByLabel('Monday second opening').fill('22:00');
  await form.getByLabel('Monday second closing').fill('02:00');
  await expect(form.getByText('Closes the next day at 02:00.')).toBeVisible();
  const remove=form.getByRole('button',{name:'Remove the second time range for Monday'});
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(add).toBeFocused();
  await expect(form.getByLabel('Monday opens')).toHaveValue('09:00');
  await expect(form.getByLabel('Monday closes')).toHaveValue('12:00');
  await expect(form.getByLabel('Monday second opening')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
  expect(writes).toEqual([]);
  if(width===390)await add.screenshot({path:info.outputPath('hours-add-focus.png')});
  await add.press('Enter');
  await form.getByLabel('Monday second opening').fill('22:00');
  await form.getByLabel('Monday second closing').fill('02:00');
  expect(writes).toEqual([]);
  await form.getByRole('button',{name:'Save branch opening hours'}).press('Enter');
  await expect(page.getByText('Branch opening hours saved.',{exact:true})).toBeVisible();
  const article=label=>page.locator('#locations-inventory article').filter({has:page.getByRole('heading',{name:label,exact:true})});
  await article('Central Studio').getByText('Branch opening hours',{exact:true}).click();
  await expect(form.getByLabel('Monday opens')).toHaveValue('09:00');
  await expect(form.getByLabel('Monday closes')).toHaveValue('12:00');
  await expect(form.getByLabel('Monday second opening')).toHaveValue('22:00');
  await expect(form.getByLabel('Monday second closing')).toHaveValue('02:00');
  await expect(form.getByText('Closes the next day at 02:00.')).toBeVisible();
  const neighbor=article('West Studio');
  await neighbor.getByText('Branch opening hours',{exact:true}).click();
  await expect(neighbor.getByLabel('Monday opens')).toHaveValue('13:00');
  await expect(neighbor.getByLabel('Monday closes')).toHaveValue('16:00');
  await expect(neighbor.getByLabel('Monday second opening')).toHaveCount(0);
  expect(writes).toEqual([['PATCH','/branches/'+branch,{expected_version:2,opening_hours:[monday,overnight]}]]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
});

for (const width of [320,390]) test(`unverified branch hours require a fresh check before saving again at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:820});
  await page.emulateMedia({reducedMotion:'reduce'});
  const id='11111111-1111-4111-8111-111111111111';
  const tenant={id:'hours-fixture',name:'Sample Branch Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'hours-fixture',user_id:'hours-member',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const initial=[{weekday:0,opens_at:'09:00',closes_at:'12:00'},{weekday:5,opens_at:'10:00',closes_at:'14:00'}];
  let branch={id,name:'Central Studio',active:true,version:2,timezone:'Asia/Kolkata',opening_hours:initial};
  const neighbor={...branch,id:'22222222-2222-4222-8222-222222222222',name:'West Studio'};
  const reads=[],writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path==='/branches'||path==='/branches/'+id){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(req.method()==='GET'){
        reads.push(path);
        return route.fulfill({json:{items:[branch,neighbor],next_cursor:null}});
      }
      expect(path).toBe('/branches/'+id);
      expect(req.method()).toBe('PATCH');
      const body=req.postDataJSON();
      expect(body.expected_version).toBe(branch.version);
      writes.push(body);
      const prior=branch;
      const hours=[...body.opening_hours].sort((a,b)=>a.weekday-b.weekday||a.opens_at.localeCompare(b.opens_at));
      branch={...branch,opening_hours:hours,version:branch.version+(JSON.stringify(hours)===JSON.stringify(branch.opening_hours)?0:1)};
      if(writes.length===1){
        const bad=width===320?{...branch,id:neighbor.id,name:'Wrong receipt'}:{...branch,opening_hours:prior.opening_hours};
        return route.fulfill({json:bad});
      }
      return route.fulfill({json:branch});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=locations');
  await page.addStyleTag({content:'html{font-size:150%}'});
  const panel=page.locator('#locations-inventory');
  await panel.locator('summary').first().click();
  const article=panel.locator('article').filter({has:page.getByRole('heading',{name:'Central Studio',exact:true})});
  const hours=article.getByText('Branch opening hours',{exact:true});
  const form=article.getByRole('form',{name:'Opening hours for Central Studio'});
  await hours.click();
  await form.getByLabel('Monday closes').fill('13:00');
  const save=form.getByRole('button',{name:'Save branch opening hours'});
  await save.focus();
  await page.keyboard.press('Enter');
  const check=panel.getByRole('button',{name:'Check current inventory'});
  await expect(check).toBeFocused();
  await expect(save).toBeDisabled();
  await expect(panel.getByRole('alert')).toHaveText('The change was not confirmed. Check current inventory before making another change.');
  await expect(panel.getByText('Branch opening hours saved.',{exact:true})).toHaveCount(0);
  await expect(panel.getByRole('heading',{name:'Wrong receipt'})).toHaveCount(0);
  await expect(panel.getByRole('heading',{name:'West Studio'})).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(reads).toEqual(['/branches']);
  if(width===390)await check.screenshot({path:info.outputPath('winterfell-hours-recheck.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Current inventory checked.',{exact:false})).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(reads).toEqual(['/branches','/branches']);
  await hours.click();
  await expect(form.getByLabel('Monday closes')).toHaveValue('13:00');
  await form.getByLabel('Monday closes').fill('13:30');
  await save.click();
  await expect(panel.getByText('Branch opening hours saved.',{exact:true})).toBeVisible();
  expect(writes).toHaveLength(2);
  // Editing Monday appends it locally; the server returns canonical weekday order.
  expect(writes[1].opening_hours.map(row=>row.weekday)).toEqual([5,0]);
  await hours.click();
  await save.click();
  await expect(panel.getByText('Branch opening hours saved.',{exact:true})).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(writes[2].expected_version).toBe(4);
  expect(branch.version).toBe(4);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
});
