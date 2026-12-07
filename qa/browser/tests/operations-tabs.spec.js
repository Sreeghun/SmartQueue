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

async function workspaceFixture(page, role) {
  const tenant = {id:'tabs-business',name:'Navigation fixture business',role,timezone:'Asia/Kolkata',status:'active'};
  const session = {session_id:'operations-tabs-session',user_id:'tabs-user',
    expires_at:new Date(Date.now()+1800000).toISOString(),can_use_operations:true,can_use_queue:true};
  const publicPath = '/businesses/'+tenant.id+'/profile';
  const received = [];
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
    if(path==='/services'||path==='/branches'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(empty.includes(path))return route.fulfill({json:[]});
    return route.fulfill({status:404,json:{message:'Not part of this fixture'}});
  });
  return {tenant,received,publicPath};
}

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
