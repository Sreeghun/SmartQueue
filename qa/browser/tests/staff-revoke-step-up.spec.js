import {expect,test} from '@playwright/test';

const owner='a021827a-eed0-4e95-a9ba-ef04177adc74';
const member='e7c7dd44-f806-4b3c-85a8-bb3c74ce42d5';
const tenant='a3c70e30-ad01-4216-9eaa-8efd65eb1dc9';
const code='123456';
const token='Q'.repeat(43);
const root='/staff/members/'+member;

async function setup(page,{delay=false}={}){
  let removed=false;
  let complete;
  const release=new Promise(resolve=>{complete=resolve;});
  const attempts=[];
  const session={session_id:'synthetic-session',user_id:owner,expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:true,can_use_queue:true};
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.slice('/api/v1'.length);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[
      {id:tenant,name:'Sample studio',role:'owner',timezone:'Asia/Kolkata',status:'active'},
    ]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/staff/members')return route.fulfill({json:[
      {user_id:owner,role:'owner',status:'active'},...(!removed?[{user_id:member,role:'manager',status:'active'}]:[]),
    ]});
    if(path===root+'/revoke-step-up'){
      attempts.push('approve');
      expect(req.headers()['x-winterfell-staff-approval']).toBeUndefined();
      if(req.postDataJSON().code!==code)return route.fulfill({status:403,json:{code:'STAFF_STEP_UP_DENIED'}});
      if(delay)await release;
      await route.fulfill({json:{grant:token,expires_at:new Date(Date.now()+120000).toISOString()}}).catch(()=>{});
      return;
    }
    if(path===root+'/revoke'){
      if(!req.headers()['x-winterfell-staff-approval']){
        attempts.push('request');
        return route.fulfill({status:403,json:{code:'STAFF_STEP_UP_REQUIRED'}});
      }
      attempts.push('remove');
      expect(req.headers()['x-winterfell-staff-approval']).toBe(token);
      expect(req.headers()['x-tenant-id']).toBe(tenant);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(req.postData()).toBeNull();
      removed=true;
      return route.fulfill({json:{status:'inactive'}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=staff-access');
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Revoke access',exact:true}).click();
  const form=page.getByRole('form',{name:'Approve staff removal'});
  await expect(form).toBeVisible();
  return {attempts,form,complete};
}

test('staff prompt confirms only the selected removal and clears the code',async({page},info)=>{
  const {form,attempts}=await setup(page);
  await expect(form.getByText('Sample studio / manager / Member e7c7dd44')).toBeVisible();
  const input=form.getByLabel('Authenticator code');
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('type','password');
  await form.screenshot({path:info.outputPath('staff-removal-approval.png'),animations:'disabled'});
  await input.fill('000000');
  await form.getByRole('button',{name:'Verify and remove staff access'}).click();
  await expect(page.locator('#staff-access').getByRole('alert')).toContainText('Approval was denied');
  await expect(input).toHaveValue('');
  await input.fill(code);
  await form.getByRole('button',{name:'Verify and remove staff access'}).click();
  await expect(page.locator('#staff-access').getByRole('status')).toHaveText('Staff access removed.');
  await expect(form).toHaveCount(0);
  expect(attempts).toEqual(['request','approve','approve','remove']);
  const stored=await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));
  expect(stored).not.toContain(token);
  expect(stored).not.toContain(code);
});

test('leaving the staff tab clears the prompt and stops a delayed approval from removing anyone',async({page})=>{
  const {form,attempts,complete}=await setup(page,{delay:true});
  await form.getByLabel('Authenticator code').fill(code);
  await form.getByRole('button',{name:'Verify and remove staff access'}).click();
  await expect.poll(()=>attempts).toEqual(['request','approve']);
  await page.getByRole('link',{name:'Calendar',exact:true}).click();
  await expect(form).toHaveCount(0);
  complete();
  await page.getByRole('link',{name:'Staff access',exact:true}).click();
  await expect(page.getByRole('button',{name:'Revoke access',exact:true})).toBeVisible();
  expect(attempts).toEqual(['request','approve']);
});
