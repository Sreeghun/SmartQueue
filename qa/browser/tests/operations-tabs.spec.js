import { expect, test } from '@playwright/test';

const tabs = [
  {id:'overview', name:'Overview'},
  {id:'calendar', name:'Calendar', heading:'Appointment calendar'},
  {id:'reception', name:'Reception', heading:'Reception booking'},
  {id:'reservations', name:'Reservations', heading:'Bookings & service progress'},
  {id:'configuration', name:'Configuration', heading:'Configure the schedule'},
  {id:'rolling-schedules', name:'Rolling schedules', heading:'Rolling schedule'},
  {id:'business-profile', name:'Business profile', heading:'Public business profile'},
  {id:'service-counters', name:'Service counters', heading:'Service counters'},
  {id:'staff-access', name:'Staff access', heading:'Staff access'},
  {id:'waitlist', name:'Waitlist', heading:'Appointment waitlist'},
  {id:'locations', name:'Locations'},
];

async function workspaceFixture(page, role, mockScheduling = false) {
  const tenant = {id:'tabs-business',name:'Navigation fixture business',role,timezone:'Asia/Kolkata',status:'active'};
  const session = {session_id:'operations-tabs-session',user_id:'tabs-user',
    expires_at:new Date(Date.now()+1800000).toISOString(),can_use_operations:true,can_use_queue:true};
  const publicPath = '/businesses/'+tenant.id+'/profile';
  const received = [];
  const writes = [];
  const empty = [
    '/schedule/professionals', '/schedule/slots', '/schedule/reception-bookings',
    '/schedule/recurring', '/staff/members', '/staff/invitations', '/staff/audit',
    '/queue/counters', '/queue/counter-staff',
  ];
  await page.route('**/api/v1/**', async route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname.replace('/api/v1','');
    received.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path===publicPath)return route.fulfill({json:{id:tenant.id,name:tenant.name,description:'Public fixture profile',
      locality:'Fixture locality',category:'salon',timezone:tenant.timezone,rating:null,rating_count:0}});
    const auth=request.headers();
    if(auth['x-winterfell-session']!==session.session_id||auth.authorization)return route.fulfill({status:401,json:{message:'Invalid session'}});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(auth['x-tenant-id']!==tenant.id)return route.fulfill({status:403,json:{message:'Wrong business'}});
    if(mockScheduling){
      const query=new URL(request.url()).searchParams;
      if(path==='/services')return route.fulfill({json:{items:[{id:'service',name:'Synthetic service',duration_min:30,active:true}]}});
      if(path==='/schedule/professionals')return route.fulfill({json:[{id:'professional',name:'Synthetic professional'}]});
      if(path==='/branches')return route.fulfill({json:{items:[
        {id:'east',name:'East branch',active:true},{id:'west',name:'West branch',active:true},
        {id:'archived',name:'Archived branch',active:false},
      ],next_cursor:null}});
      if(path==='/resources')return route.fulfill({json:{items:query.get('branch_id')==='east'
        ? [{id:'chair',name:'East chair',active:true}] : [],next_cursor:null}});
      if(request.method()==='POST'&&['/schedule/slots','/schedule/slots/generate','/schedule/recurring'].includes(path)){
        writes.push({path,body:request.postDataJSON()});
        return route.fulfill({status:201,json:{created:1,existing:0,conflicts:0,skipped_past:0}});
      }
    }
    if(path==='/services'||path==='/branches'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(empty.includes(path))return route.fulfill({json:[]});
    return route.fulfill({status:404,json:{message:'Not part of this fixture'}});
  });
  return {tenant,received,publicPath,writes};
}

test('mock scheduling forms submit the selected branch and resource on all three paths',async({page})=>{
  const {writes}=await workspaceFixture(page,'owner',true);
  const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
  async function selectAssignment(form){
    await form.getByRole('combobox',{name:'Professional',exact:true}).selectOption('professional');
    await form.getByRole('combobox',{name:'Service',exact:true}).selectOption('service');
    const branch=form.getByRole('combobox',{name:'Branch (optional)',exact:true});
    const resource=form.getByRole('combobox',{name:'Resource (optional)',exact:true});
    await expect(branch.locator('option',{hasText:'Archived branch'})).toHaveCount(0);
    await branch.selectOption('east');
    await resource.selectOption('chair');
    await branch.selectOption('west');
    await expect(resource).toHaveValue('');
    await branch.selectOption('east');
    await resource.selectOption('chair');
  }
  await page.goto('/operations?tab=configuration');
  await page.getByText('Reserve a time interval',{exact:true}).click();
  const manual=page.locator('details').filter({hasText:'Reserve a time interval'}).locator('form');
  await selectAssignment(manual);
  await manual.getByLabel('Start (device local time)').fill(date+'T09:00');
  await manual.getByRole('button',{name:'Create slot'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  await expect(manual.getByRole('combobox',{name:'Branch (optional)',exact:true})).toHaveValue('');
  const batch=page.locator('#publish-schedule form');
  await selectAssignment(batch);
  await batch.getByLabel('First date').fill(date);
  await batch.getByLabel('Last date').fill(date);
  await batch.getByRole('button',{name:'Generate and publish availability'}).click();
  await expect.poll(()=>writes.length).toBe(2);
  await page.getByRole('link',{name:'Rolling schedules',exact:true}).click();
  const rolling=page.locator('#recurring-schedule form');
  await selectAssignment(rolling);
  await rolling.getByRole('button',{name:'Save and publish rolling availability'}).click();
  await expect.poll(()=>writes.length).toBe(3);
  expect(writes.map(({path,body})=>[path,body.branch_id,body.resource_id])).toEqual([
    ['/schedule/slots','east','chair'],
    ['/schedule/slots/generate','east','chair'],
    ['/schedule/recurring','east','chair'],
  ]);
});

async function activePanel(page, tab) {
  const nav=page.getByRole('navigation',{name:'Operations sections'});
  const panel=page.locator('[data-operations-tab]');
  await expect(nav.getByRole('link',{name:tab.name,exact:true})).toHaveAttribute('aria-current','page');
  await expect(nav.getByRole('link').and(nav.locator('[aria-current="page"]'))).toHaveCount(1);
  await expect(panel).toHaveCount(1);
  await expect(panel).toHaveAttribute('data-operations-tab',tab.id);
  await expect(panel).toBeVisible();
  if(tab.heading)await expect(panel.getByRole('heading',{name:tab.heading,exact:true})).toBeVisible();
  for(const other of tabs) {
    if(other.id!==tab.id&&other.heading)await expect(page.getByRole('heading',{name:other.heading,exact:true})).toHaveCount(0);
  }
}

test('owner operations links mount one workspace section and preserve deep links and history',async({page})=>{
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  const pause=ms=>demo?new Promise(resolve=>setTimeout(resolve,ms)):Promise.resolve();
  const {tenant}=await workspaceFixture(page,'owner');
  const nav=page.getByRole('navigation',{name:'Operations sections'});
  await page.goto('/operations');
  await activePanel(page,tabs[0]);
  await expect(page.getByRole('combobox',{name:'Active business',exact:true})).toHaveValue(tenant.id);
  await expect(nav.getByRole('link',{name:'Live queue',exact:true})).toHaveAttribute('href','/queue');
  for(const tab of tabs.slice(1)) {
    const link=nav.getByRole('link',{name:tab.name,exact:true});
    await expect(link).toHaveAttribute('href','/operations?tab='+tab.id);
    await link.click();
    await expect(page).toHaveURL(new RegExp('/operations\\?tab='+tab.id+'$'));
    await activePanel(page,tab);
    await pause(950);
  }
  await page.reload();
  await activePanel(page,tabs.at(-1));
  await page.goBack();
  await expect(page).toHaveURL(/\/operations\?tab=waitlist$/);
  await activePanel(page,tabs.find(tab=>tab.id==='waitlist'));
  await page.goForward();
  await expect(page).toHaveURL(/\/operations\?tab=locations$/);
  await activePanel(page,tabs.at(-1));
  await expect(page.getByRole('combobox',{name:'Active business',exact:true})).toHaveValue(tenant.id);
  await page.goto('/operations#service-counters');
  await activePanel(page,tabs.find(tab=>tab.id==='service-counters'));
  await pause(9000);
});

test('receptionist cannot open a restricted workspace tab by deep link',async({page})=>{
  const {received,publicPath}=await workspaceFixture(page,'receptionist');
  await page.goto('/operations?tab=staff-access');
  await activePanel(page,tabs[0]);
  const nav=page.getByRole('navigation',{name:'Operations sections'});
  for(const tab of ['Rolling schedules','Business profile','Service counters','Staff access','Locations']){
    await expect(nav.getByRole('link',{name:tab,exact:true})).toHaveCount(0);
  }
  expect(received).not.toContain('/staff/members');
  expect(received).not.toContain('/queue/counters');
  expect(received).not.toContain(publicPath);
  await nav.getByRole('link',{name:'Reception',exact:true}).click();
  await expect(page).toHaveURL(/\/operations\?tab=reception$/);
  await activePanel(page,tabs.find(tab=>tab.id==='reception'));
});

test('owner closes and reopens a date explicitly in Configuration',async({page})=>{
  const {tenant}=await workspaceFixture(page,'owner');
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  let closed=false;
  let updatedOnServer=false;
  await page.route('**/api/v1/schedule/appointment-closures**',async route=>{
    const req=route.request();
    expect(req.headers()['x-tenant-id']).toBe(tenant.id);
    if(req.method()==='GET')return route.fulfill({json:{days:[...(closed?[day]:[]),...(updatedOnServer?['2099-01-01']:[])],timezone:'Asia/Kolkata'}});
    if(req.method()==='PUT')expect(req.postDataJSON()).toEqual({day});
    if(req.method()==='DELETE')expect(new URL(req.url()).pathname).toMatch(new RegExp('/'+day+'$'));
    closed=req.method()==='PUT';
    updatedOnServer=true;
    return route.fulfill({json:{day,closed}});
  });
  await page.goto('/operations?tab=configuration');
  await page.getByText('Appointment closures',{exact:true}).click();
  await expect(page.getByText('Existing appointments stay booked.',{exact:false})).toBeVisible();
  await page.getByLabel(/Close appointment date/).fill(day);
  await page.getByRole('button',{name:'Review date closure'}).click();
  await page.getByRole('button',{name:'Confirm closure'}).click();
  await expect(page.getByText('Date closed for new appointments.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Reopen 2099-01-01',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Reopen '+day,exact:true}).click();
  await page.getByRole('button',{name:'Confirm reopening'}).click();
  await expect(page.getByText('Date reopened for new appointments.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Reopen '+day,exact:true})).toHaveCount(0);
});

test("owner can set a bounded walk-in rejoin window",async({page},testInfo)=>{
  const endpoint="/queue/walk-in-rejoin-policy";
  let policy={window_minutes:null,version:1};
  await page.setViewportSize({width:430,height:920});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
    if(path==="/auth/web/session")return route.fulfill({json:{
      session_id:"rejoin-owner",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true}});
    if(path==="/tenants")return route.fulfill({json:{items:[{
      id:"rejoin-business",name:"Sample rejoin studio",status:"active",role:"owner",timezone:"Asia/Kolkata"}]}});
    if(path===endpoint){
      expect(req.headers()["x-tenant-id"]).toBe("rejoin-business");
      expect(req.headers()["x-winterfell-session"]).toBe("rejoin-owner");
      if(req.method()==="PUT"){
        expect(req.postDataJSON()).toEqual({window_minutes:15,expected_version:1});
        policy={window_minutes:15,version:2};
      }
      return route.fulfill({json:policy});
    }
    if(path==="/services")return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/operations?tab=configuration");
  const settings=page.locator("details").filter({hasText:"Missed walk-in rejoin"});
  await settings.locator("summary").click();
  await settings.getByLabel("Allow missed tickets to rejoin").selectOption("window");
  const minutes=settings.getByLabel("Minutes after missed call");
  const save=settings.getByRole("button",{name:"Save rejoin policy"});
  await minutes.fill("3");
  await expect(save).toBeDisabled();
  await minutes.fill("15");
  await save.click();
  await expect(settings.getByRole("status")).toHaveText("Walk-in rejoin policy saved.");
  await settings.screenshot({path:testInfo.outputPath("missed-ticket-window.png"),animations:"disabled"});
  await expect(save).toBeDisabled();
});

test('phone overview prioritizes daily actions and keeps role-scoped setup one tap away',async({page})=>{
  await workspaceFixture(page,'owner');
  await page.setViewportSize({width:390,height:844});
  await page.goto('/operations');
  const nav=page.getByRole('navigation',{name:'Operations sections'});
  const more=nav.getByRole('button',{name:'More tools'});
  const setup=nav.getByRole('link',{name:'Configuration',exact:true});
  const tasks=page.getByRole('region',{name:'Daily reception tasks'});
  await expect(tasks.getByRole('link',{name:/See today/})).toBeVisible();
  await expect(tasks.getByRole('link',{name:/Check in a customer/})).toBeVisible();
  await expect(tasks.getByRole('link',{name:/Start or finish a visit/})).toBeVisible();
  await expect(setup).toBeHidden();
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded','true');
  await setup.click();
  await expect(page.getByRole('heading',{name:'Configure the schedule',exact:true})).toBeVisible();
  await page.reload();
  await expect(setup).toHaveAttribute('aria-current','page');
  await nav.getByRole('link',{name:'Overview',exact:true}).click();
  await tasks.getByRole('link',{name:/Check in a customer/}).click();
  await expect(page.getByRole('heading',{name:'Reception booking',exact:true})).toBeVisible();
  await expect(setup).toBeHidden();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('compact desktop navigation hides section text and keeps every shortcut usable',async({page})=>{
  await workspaceFixture(page,'owner');
  await page.setViewportSize({width:1280,height:900});
  await page.goto('/operations?tab=configuration');
  const heading=page.getByRole('heading',{name:'Configure the schedule',exact:true});
  await expect(heading).toBeVisible();
  const collapse=page.getByRole('button',{name:'Collapse sidebar'});
  await collapse.click();
  const nav=page.getByRole('navigation',{name:'Operations sections'});
  await expect(nav.getByText('Waitlist & setup',{exact:true})).toBeHidden();
  const setup=nav.getByRole('link',{name:'Configuration',exact:true});
  await expect(setup).toHaveAttribute('aria-current','page');
  expect(await setup.evaluate(link=>link.getBoundingClientRect().width)).toBeLessThanOrEqual(72);
  expect(await setup.locator('span').evaluate(label=>label.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
  const expand=page.getByRole('button',{name:'Expand sidebar'});
  await expect(expand).toHaveAttribute('aria-expanded','false');
  await expand.click();
  await expect(nav.getByText('Waitlist & setup',{exact:true})).toBeVisible();
  await expect(heading).toBeVisible();
});

test('phone sidebar folds all shortcuts and reopens without leaving the current tab',async({page})=>{
  await workspaceFixture(page,'owner');
  await page.setViewportSize({width:390,height:844});
  await page.goto('/operations?tab=configuration');
  const heading=page.getByRole('heading',{name:'Configure the schedule',exact:true});
  const nav=page.getByRole('navigation',{name:'Operations sections'});
  await expect(nav.getByRole('link',{name:'Configuration',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Collapse sidebar'}).click();
  await expect(nav).toBeHidden();
  await expect(heading).toBeVisible();
  const expand=page.getByRole('button',{name:'Expand sidebar'});
  await expect(expand).toHaveAttribute('aria-expanded','false');
  await expand.click();
  await expect(nav.getByRole('link',{name:'Configuration',exact:true})).toHaveAttribute('aria-current','page');
  await expect(heading).toBeVisible();
});
