import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real owner creates branch inventory and archives resources before the branch',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?120000:60000);
  const api=await playwright.request.newContext();
  async function call(path,method='GET',headers={},data,expected=200){
    const response=await api.fetch(backend+'/api/v1'+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }

  try{
    const email='locations-owner+'+randomUUID()+'@example.com';
    const challenge=await call('/auth/register','POST',{}, {channel:'email',identifier:email},202);
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:web,
      data:{challenge_id:challenge.challenge_id,code:'640625'},maxRedirects:0});
    expect(signed.status()).toBe(200);
    const owner=await signed.json();
    const cookie=signed.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);
    const auth={...web,Cookie:cookie,'X-Winterfell-Session':owner.session_id};
    const tenant=await call('/tenants','POST',{...auth,'Idempotency-Key':randomUUID()},
      {name:'Maple Studio (inventory)',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'},201);
    const scope={...auth,'X-Tenant-ID':tenant.id};
    const appointments=await call('/schedule/reception-bookings','GET',scope);
    let inventoryGets=0;

    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=await req.allHeaders(),url=new URL(req.url());
      const headers={...web,Cookie:cookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      if(/^\/api\/v1\/(branches|resources)(\/|$)/.test(url.pathname)){
        expect(observed['x-tenant-id']).toBe(tenant.id);
        expect(observed['x-winterfell-session']).toBe(owner.session_id);
        if(req.method()==='GET')inventoryGets++;
      }
      const data=req.postDataBuffer();
      const response=await api.fetch(backend+url.pathname+url.search,{method:req.method(),headers,
        ...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });

    await page.goto('/operations?tab=locations');
    if(demo){
      await page.bringToFront();
      await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
    }
    const panel=page.locator('#locations-inventory');
    const summary=panel.getByText('Branches and resources',{exact:true});
    await expect(summary).toBeVisible();
    expect(inventoryGets).toBe(0);
    await summary.click();
    const branchForm=panel.getByRole('form',{name:'Create branch',exact:true});
    await branchForm.getByLabel('Branch name').fill('East branch');
    await branchForm.getByLabel('Timezone (IANA)',{exact:true}).fill('Asia/Kolkata');
    await branchForm.getByRole('button',{name:'Create branch',exact:true}).click();
    await expect(panel.getByText('Branch created.',{exact:true})).toBeVisible();
    const branches=()=>call('/branches','GET',scope);
    const branch=(await branches()).items.find(item=>item.name==='East branch');
    expect(branch).toMatchObject({name:'East branch',timezone:'Asia/Kolkata',active:true,version:1});

    await panel.getByLabel('Branch for resources').selectOption(branch.id);
    const resourceForm=panel.getByRole('form',{name:'Create resource',exact:true});
    await resourceForm.getByLabel('Resource name').fill('Consultation room');
    await resourceForm.getByLabel('Resource type').fill('Room');
    await resourceForm.getByRole('button',{name:'Create resource',exact:true}).click();
    await expect(panel.getByText('Resource created.',{exact:true})).toBeVisible();
    const resources=()=>call('/resources?branch_id='+branch.id,'GET',scope);
    const resource=(await resources()).items.find(item=>item.name==='Consultation room');
    expect(resource).toMatchObject({name:'Consultation room',branch_id:branch.id,kind:'Room',active:true,version:1});

    const archiveBranch=panel.getByRole('button',{name:'Archive branch East branch',exact:true});
    const [rejected]=await Promise.all([
      page.waitForResponse(response=>response.request().method()==='PATCH'&&
        new URL(response.url()).pathname==='/api/v1/branches/'+branch.id),
      archiveBranch.click(),
    ]);
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({code:'BRANCH_HAS_ACTIVE_RESOURCES'});
    await expect(panel.getByRole('alert')).toContainText("Archive this branch's active resources");
    expect((await branches()).items.find(item=>item.id===branch.id)).toMatchObject({active:true,version:1});
    if(demo)await new Promise(resolve=>setTimeout(resolve,6500));

    await panel.getByRole('button',{name:'Archive resource Consultation room',exact:true}).click();
    await expect(panel.getByRole('button',{name:'Reactivate resource Consultation room',exact:true})).toBeEnabled();
    expect((await resources()).items.find(item=>item.id===resource.id)).toMatchObject({active:false,version:2});
    await archiveBranch.click();
    await expect(panel.getByRole('button',{name:'Reactivate branch East branch',exact:true})).toBeEnabled();
    await expect(panel.getByRole('button',{name:'Reactivate resource Consultation room',exact:true})).toBeDisabled();
    expect((await branches()).items.find(item=>item.id===branch.id)).toMatchObject({active:false,version:2});
    expect((await resources()).items.find(item=>item.id===resource.id)).toMatchObject({active:false,version:2});
    expect(await call('/schedule/reception-bookings','GET',scope)).toEqual(appointments);
    if(demo)await new Promise(resolve=>setTimeout(resolve,8500));
  }finally{await api.dispose();}
});
