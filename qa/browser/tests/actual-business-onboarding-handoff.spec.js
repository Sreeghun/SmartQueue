import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

test('Business guide finds the existing application without granting access or posting again',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_BUSINESS_APPLICATION!=='1','Requires a disposable PostgreSQL test database and loopback API.');
  const api=await playwright.request.newContext({baseURL:`http://127.0.0.1:${Number(process.env.SMARTQUEUE_GROUP_API_PORT??8188)}/api/v1/`});
  const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
  const slug='handoff-'+randomUUID();
  const name='Synthetic studio for onboarding handoff';
  const browserWrites=[];
  try{
    const challenge=await api.post('auth/register',{data:{channel:'email',identifier:`${slug}@example.com`}});
    expect(challenge.status()).toBe(202);
    const signedIn=await api.post('auth/web/verify-otp',{headers:web,data:{challenge_id:(await challenge.json()).challenge_id,code:'640625'}});
    expect(signedIn.status()).toBe(200);
    const session=await signedIn.json();
    const headers={...web,Cookie:signedIn.headers()['set-cookie'].split(';',1)[0],'X-Winterfell-Session':session.session_id};
    const posted=await api.post('business-applications',{headers,data:{name,slug,category:'salon',timezone:'Asia/Kolkata'}});
    expect(posted.status()).toBe(201);
    expect(await posted.json()).toMatchObject({name,slug,role:'owner',status:'pending'});
    await page.setViewportSize({width:390,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.slice('/api/v1/'.length);
      if(req.method()!=='GET'){
        browserWrites.push(path);
        return route.fulfill({status:405,json:{}});
      }
      if(!['auth/web/session','auth/web/sessions','tenants'].includes(path))return route.fulfill({status:404,json:{}});
      const real=await api.get(path+url.search,{headers});
      return route.fulfill({status:real.status(),contentType:'application/json',body:await real.body()});
    });
    await page.goto('/business');
    await page.getByRole('link',{name:'Open business application in Account'}).click();
    await expect(page).toHaveURL(/\/account#business-application$/);
    const panel=page.getByRole('region',{name:'Apply for a business workspace'});
    await expect(panel.getByRole('heading',{name:'Apply for a business workspace'})).toBeFocused();
    await expect(panel.getByRole('heading',{name:'Pending business applications'})).toBeVisible();
    await expect(panel.getByText(name,{exact:true})).toBeVisible();
    await expect(panel.getByText('Workspace not active',{exact:true})).toBeVisible();
    await expect(panel.getByText(/₹999\/month WINTERFELL subscription/)).toBeVisible();
    await expect(panel.getByText(/This page does not collect payment/)).toBeVisible();
    await expect(panel.getByRole('button',{name:'Submit business application'})).toHaveCount(0);
    await page.addStyleTag({content:'html{font-size:150%!important}'});
    const refresh=panel.getByRole('button',{name:'Refresh applications'});
    const another=panel.getByRole('button',{name:'Apply for a different business'});
    const [refreshBox,anotherBox]=await Promise.all([refresh.boundingBox(),another.boundingBox()]);
    expect(anotherBox.y >= refreshBox.y+refreshBox.height+8 ||
      anotherBox.x >= refreshBox.x+refreshBox.width+8).toBe(true);
    await panel.screenshot({path:info.outputPath('business-application-test-data.png'),animations:'disabled'});
    await refresh.click();
    await expect(panel.getByText(name,{exact:true})).toBeVisible();
    expect(browserWrites).toEqual([]);
    expect((await (await api.get('tenants',{headers})).json()).items).toEqual([
      expect.objectContaining({name,slug,role:'owner',status:'pending'}),
    ]);
    expect(await (await api.get('auth/web/session',{headers})).json()).toMatchObject({
      can_use_operations:false,can_use_queue:false,
    });
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }finally{await api.dispose();}
});
