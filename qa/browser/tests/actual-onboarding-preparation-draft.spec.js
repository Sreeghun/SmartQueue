import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {expect,test} from '@playwright/test';

const seed = `
import os,sys
from uuid import UUID
from sqlalchemy import create_engine
from app.onboarding_preparation_draft import bindings, metadata, DisposablePreparationDrafts, DraftScope, PreparationStep
engine=create_engine(os.environ["SMARTQUEUE_ONBOARDING_DRAFT_TEST_DATABASE_URL"],hide_parameters=True)
assert engine.url.port == 55543
repo=DisposablePreparationDrafts(engine)
scope=DraftScope(UUID(sys.argv[1]),UUID(sys.argv[2]))
metadata.create_all(engine)
with engine.begin() as conn:
    conn.execute(bindings.insert().values(account_id=scope.account_id,request_id=scope.request_id))
assert repo.open(scope) is not None
assert repo.save(scope,expected_revision=1,completed_steps=(PreparationStep.SERVICES,)) is not None
engine.dispose()
`;

test('pending business owner reads and explicitly saves setup without activating workspace access', async ({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_SYNTHETIC_PREPARATION_BROWSER!=='1','Requires isolated onboarding API and databases.');
  const port=Number(process.env.SMARTQUEUE_GROUP_API_PORT);
  expect(port).toBe(8275);
  const api=await playwright.request.newContext({baseURL:`http://127.0.0.1:${port}/api/v1/`});
  const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
  const slug='prep-'+randomUUID();
  const writes=[];
  try {
    const register=await api.post('auth/register',{data:{channel:'email',identifier:`${slug}@example.com`}});
    expect(register.status()).toBe(202);
    const login=await api.post('auth/web/verify-otp',{headers:web,data:{challenge_id:(await register.json()).challenge_id,code:'640625'}});
    expect(login.status()).toBe(200);
    const session=await login.json();
    const headers={...web,Cookie:login.headers()['set-cookie'].split(';',1)[0],'X-Winterfell-Session':session.session_id};
    const apply=await api.post('business-applications',{headers,data:{name:'Synthetic setup studio',slug,category:'salon',timezone:'Asia/Kolkata'}});
    expect(apply.status()).toBe(201);
    const application=await apply.json();
    const draftPath=`business-applications/${application.id}/preparation-draft`;
    const fixture=spawnSync('python',['-c',seed,session.user_id,application.id],{timeout:5000,encoding:'utf8'});
    expect(fixture.status,'Private setup fixture initialization').toBe(0);
    await page.setViewportSize({width:390,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const privateReads=[];
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(),url=new URL(request.url()),path=url.pathname.slice('/api/v1/'.length);
      if(request.method()!=='GET'){
        const body=request.postDataJSON();
        writes.push({path,method:request.method(),body});
        if(request.method()!=='PUT'||path!==draftPath)return route.fulfill({status:405,json:{}});
        const response=await api.put(path,{headers,data:body,maxRedirects:0});
        return route.fulfill({status:response.status(),headers:{'content-type':'application/json','cache-control':response.headers()['cache-control']??'no-store'},body:await response.body()});
      }
      if(!['auth/web/session','auth/web/sessions','tenants',draftPath].includes(path))return route.fulfill({status:404,json:{}});
      const response=await api.get(path+url.search,{headers,maxRedirects:0});
      if(path===draftPath)privateReads.push({status:response.status(),cache:response.headers()['cache-control'],body:await response.json()});
      return route.fulfill({status:response.status(),headers:{'content-type':'application/json','cache-control':response.headers()['cache-control']??'no-store'},body:await response.body()});
    });
    await page.goto('/account#business-application');
    const panel=page.getByRole('region',{name:'Apply for a business workspace'});
    await expect(panel.getByText('Synthetic setup studio',{exact:true})).toBeVisible();
    await panel.getByRole('button',{name:'View saved setup'}).click();
    await expect.poll(()=>privateReads.length).toBe(1);
    expect(privateReads[0]).toEqual({status:200,cache:'private, no-store',body:{
      application_id:application.id,revision:2,completed_steps:['services'],
    }});
    await expect(panel.getByText('Services',{exact:true})).toBeVisible();
    await expect(panel.getByText('1 of 4 steps ready.',{exact:false})).toBeVisible();
    expect(writes).toEqual([]);
    await panel.getByRole('checkbox',{name:'Business basics'}).check();
    expect(writes).toEqual([]);
    await panel.getByRole('button',{name:'Save setup checklist'}).click();
    await expect(panel.getByRole('status')).toContainText('Setup checklist saved.');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({path:draftPath,method:'PUT',body:{expected_revision:2}});
    expect(writes[0].body.completed_steps.toSorted()).toEqual(['business_basics','services']);
    await panel.getByRole('button',{name:'Close saved setup'}).click();
    await panel.getByRole('button',{name:'View saved setup'}).click();
    await expect(panel.getByRole('checkbox',{name:'Business basics'})).toBeChecked();
    await expect.poll(()=>privateReads.length).toBe(2);
    expect(privateReads[1]).toEqual({status:200,cache:'private, no-store',body:{
      application_id:application.id,revision:3,completed_steps:['business_basics','services'],
    }});
    const resume=panel.getByRole('button',{name:'Continue checklist'});
    await expect(resume).toHaveAccessibleDescription('Next step in your saved setup: Operating hours.');
    await resume.press('Enter');
    await expect(panel.getByRole('checkbox',{name:'Operating hours'})).toBeFocused();
    await expect(panel.getByRole('checkbox',{name:'Operating hours'})).not.toBeChecked();
    expect(privateReads).toHaveLength(2);
    expect(writes).toHaveLength(1);
    const updatedElsewhere=await api.put(draftPath,{headers,data:{expected_revision:3,completed_steps:['staff_setup']}});
    expect(updatedElsewhere.status()).toBe(200);
    await panel.getByRole('checkbox',{name:'Services'}).uncheck();
    await panel.getByRole('button',{name:'Save setup checklist'}).click();
    const reload=panel.getByRole('button',{name:'Reload saved setup'});
    await expect(reload).toBeVisible();
    await expect(panel.getByRole('checkbox',{name:'Business basics'})).toHaveCount(0);
    expect(writes).toHaveLength(2);
    expect(writes[1].body.expected_revision).toBe(3);
    await reload.click();
    await expect(panel.getByRole('checkbox',{name:'Staff setup'})).toBeChecked();
    await expect(panel.getByRole('checkbox',{name:'Business basics'})).not.toBeChecked();
    await expect.poll(()=>privateReads.length).toBe(3);
    expect(privateReads[2].body).toEqual({application_id:application.id,revision:4,completed_steps:['staff_setup']});
    expect(writes).toHaveLength(2);
    expect(await (await api.get('auth/web/session',{headers})).json()).toMatchObject({
      can_use_operations:false,can_use_queue:false,
    });
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {await api.dispose();}
});
