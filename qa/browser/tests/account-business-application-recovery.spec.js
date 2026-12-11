import {expect,test} from '@playwright/test';

const session={session_id:'business-application-fixture',user_id:'synthetic-owner',expires_at:'2099-05-01T00:00:00Z',
  can_use_operations:false,can_use_queue:false};
const application={name:'Synthetic appointment studio',slug:'sample-studio',category:'salon',timezone:'Asia/Kolkata',
  id:'33333333-4444-4555-8111-222222222222',role:'owner',status:'pending'};
const pageOf=(items,next_cursor=null)=>({items,next_cursor});

for(const width of [320,390])test(`uncertain application only rechecks the same private draft at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:850});
  await page.emulateMedia({reducedMotion:'reduce'});
  const posts=[];
  let reads=0;
  let unblock;
  const hold=new Promise(resolve=>{unblock=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname.endsWith('/auth/web/session'))return route.fulfill({json:session});
    if(url.pathname.endsWith('/business-applications')){
      expect(req.method()).toBe('POST');
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      posts.push(req.postDataJSON());
      return route.fulfill({status:503,json:{}});
    }
    if(url.pathname.endsWith('/tenants')&&url.searchParams.get('limit')==='100'){
      expect(req.method()).toBe('GET');
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      reads++;
      const attempt=reads;
      if(attempt===2)await hold;
      return route.fulfill({json:attempt===1?pageOf([]):attempt===2?pageOf([{...application,name:'Wrong draft'}]):pageOf([application])});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/account');
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const panel=page.getByRole('region',{name:'Apply for a business workspace'});
  await expect.poll(()=>reads).toBe(1);
  await panel.getByLabel('Business name').fill(application.name);
  await panel.getByLabel('Business identifier').fill(application.slug);
  await panel.getByLabel('Category').selectOption(application.category);
  const send=panel.getByRole('button',{name:'Submit business application'});
  await send.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('could not be confirmed');
  const check=panel.getByRole('button',{name:'Check for application'});
  await expect(check).toBeFocused();
  await expect(send).toHaveAttribute('aria-disabled','true');
  await expect(panel.getByLabel('Business identifier')).toHaveAttribute('readonly','');
  try{
    await check.press('Enter');
    await expect(panel.getByRole('status')).toHaveText('Checking for the application…');
    await check.press('Enter');
    expect(reads).toBe(2);
    expect(posts).toHaveLength(1);
  }finally{unblock();}
  await expect(panel.getByRole('alert')).toContainText('Check again');
  await expect(panel.getByText('Application found.')).toHaveCount(0);
  await check.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('Application found. It is pending verification.');
  await expect(panel.getByText(application.name,{exact:true})).toBeVisible();
  await expect(panel.getByRole('heading',{name:'Pending business applications'})).toBeFocused();
  await expect(send).toHaveCount(0);
  expect(posts).toEqual([{
    name:application.name,slug:application.slug,category:application.category,timezone:application.timezone,
  }]);
  expect(reads).toBe(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('actual pending application recovers after a lost receipt without granting staff access',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_BUSINESS_APPLICATION!=='1','Requires disposable PostgreSQL and the loopback test API.');
  const {randomUUID}=await import('node:crypto');
  const origin='https://winterfell.test';
  const api=await playwright.request.newContext({baseURL:`http://127.0.0.1:${Number(process.env.SMARTQUEUE_GROUP_API_PORT??8188)}/api/v1/`});
  const web={Origin:origin,'X-Winterfell-Web':'1'};
  const mockIdentifier='application-test+'+randomUUID()+'@example.com';
  let posts=0;
  try{
    const challenge=await api.post('auth/register',{data:{channel:'email',identifier:mockIdentifier}});
    expect(challenge.status()).toBe(202);
    const verified=await api.post('auth/web/verify-otp',{headers:web,data:{challenge_id:(await challenge.json()).challenge_id,code:'640625'}});
    expect(verified.status()).toBe(200);
    const realSession=await verified.json();
    const cookie=verified.headers()['set-cookie'].split(';',1)[0];
    const headers={...web,Cookie:cookie,'X-Winterfell-Session':realSession.session_id};
    const slug='synthetic-test-'+randomUUID();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.setViewportSize({width:390,height:850});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.slice('/api/v1/'.length);
      if(req.method()==='POST'&&path==='business-applications'){
        posts++;
        expect(req.headers()['x-winterfell-session']).toBe(realSession.session_id);
        const response=await api.post(path,{headers,data:req.postDataJSON()});
        expect(response.status()).toBe(201);
        expect(await response.json()).toMatchObject({role:'owner',status:'pending',slug});
        return route.abort('failed');
      }
      if(req.method()==='GET'&&['auth/web/session','auth/web/sessions','tenants'].includes(path)){
        const response=await api.get(path+url.search,{headers});
        return route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
      }
      return route.fulfill({status:404,json:{}});
    });
    await page.goto('/account');
    const panel=page.getByRole('region',{name:'Apply for a business workspace'});
    await panel.getByLabel('Business name').fill('Synthetic workspace application');
    await panel.getByLabel('Business identifier').fill(slug);
    await panel.getByLabel('Category').selectOption('salon');
    await panel.getByRole('button',{name:'Submit business application'}).click();
    await panel.getByRole('button',{name:'Check for application'}).click();
    await expect(panel.getByRole('status')).toHaveText('Application found. It is pending verification.');
    expect(posts).toBe(1);
    const tenantRows=await (await api.get('tenants',{headers})).json();
    expect(tenantRows.items).toEqual([expect.objectContaining({role:'owner',status:'pending',slug})]);
    const freshSession=await (await api.get('auth/web/session',{headers})).json();
    expect(freshSession).toMatchObject({can_use_operations:false,can_use_queue:false});
  }finally{await api.dispose();}
});

for(const width of [320,390,1280])test(`onboarding handoff finds an existing pending application without creating another at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  let reads=0;
  const posts=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname.endsWith('/auth/web/session'))return route.fulfill({json:session});
    if(url.pathname.endsWith('/business-applications'))posts.push(req.method());
    if(url.pathname.endsWith('/tenants')&&url.searchParams.get('limit')==='100'){
      reads++;
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      return route.fulfill({json:pageOf([application])});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/business');
  if(width<500)await page.addStyleTag({content:'html{font-size:150%!important}'});
  expect(reads).toBe(0);
  const link=page.getByRole('link',{name:'Open business application in Account'});
  expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/account#business-application$/);
  const heading=page.getByRole('heading',{name:'Apply for a business workspace'});
  const panel=page.getByRole('region',{name:'Apply for a business workspace'});
  await expect(heading).toBeFocused();
  await expect(panel.getByText(application.name,{exact:true})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Submit business application'})).toHaveCount(0);
  expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  if(width===390)await panel.screenshot({path:info.outputPath('business-onboarding-pending-synthetic.png'),animations:'disabled'});
  await panel.getByRole('button',{name:'Refresh applications'}).click();
  await expect.poll(()=>reads).toBe(2);
  await panel.getByRole('button',{name:'Apply for a different business'}).click();
  await expect(panel.getByLabel('Business name')).toBeFocused();
  await expect(panel.getByLabel('Business name')).toHaveValue('');
  await expect(panel.getByRole('button',{name:'Submit business application'})).toBeVisible();
  expect(posts).toEqual([]);
});
