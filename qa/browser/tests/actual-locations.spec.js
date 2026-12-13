import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:'+(process.env.SMARTQUEUE_GROUP_API_PORT??'8188');
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real owner publishes branch hours and archives resources before the branch',async({page,playwright,browser},testInfo)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?120000:90000);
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
    await branchForm.getByLabel('Branch name').fill('West branch');
    await branchForm.getByLabel('Timezone (IANA)',{exact:true}).fill('Asia/Kolkata');
    await branchForm.getByRole('button',{name:'Create branch',exact:true}).click();
    await expect(panel.getByRole('heading',{name:'West branch',exact:true})).toBeVisible();
    const west=(await branches()).items.find(item=>item.name==='West branch');
    const westHours=[{weekday:1,opens_at:'14:00',closes_at:'17:00'}];
    await call('/branches/'+west.id,'PATCH',scope,{expected_version:west.version,opening_hours:westHours});
    const westBefore=(await branches()).items.find(item=>item.id===west.id);
    const east=panel.getByRole('article').filter({has:page.getByRole('heading',{name:'East branch',exact:true})});


    const create=(path,data)=>call(path,'POST',{...scope,'Idempotency-Key':randomUUID()},data,201);
    const service=await create('/services',{name:'Inventory QA service',duration_min:30,capacity:1});
    const professional=await create('/schedule/professionals',{name:'Inventory QA staff',specialty:'Consultation'});
    const future=new Date(Date.now()+2*86400000).toISOString().slice(0,10)+'T06:00:00Z';
    const eastSlot=await create('/schedule/slots',{branch_id:branch.id,service_id:service.id,professional_id:professional.id,
      starts_at:future,allocation:'appointment',published:true});
    const westSlot=await create('/schedule/slots',{branch_id:west.id,service_id:service.id,professional_id:professional.id,
      starts_at:new Date(Date.parse(future)+60*60000).toISOString(),allocation:'appointment',published:true});
    const ids=[eastSlot.id,westSlot.id].sort();
    const availabilitySnapshot=async()=>{
      const rows=await call('/schedule/catalog?'+new URLSearchParams({tenant_id:tenant.id,day:future.slice(0,10)}));
      return rows.filter(row=>ids.includes(row.id)).map(({id,branch_name,starts_at,available})=>
        ({id,branch_name,starts_at,available})).sort((a,b)=>a.id.localeCompare(b.id));
    };
    const availableBefore=await availabilitySnapshot();
    expect(availableBefore.map(row=>row.id)).toEqual(ids);
    expect(availableBefore.every(row=>row.available)).toBe(true);
    await east.getByText('Branch opening hours',{exact:true}).click();
    const hourForm=panel.getByRole('form',{name:'Opening hours for East branch'});
    await hourForm.getByRole('checkbox',{name:'List Tuesday hours'}).check();
    await hourForm.getByLabel('Tuesday opens').fill('10:15');
    await hourForm.getByLabel('Tuesday closes').fill('12:30');
    await hourForm.getByRole('button',{name:'Add a second time range for Tuesday'}).click();
    await hourForm.getByLabel('Tuesday second opening').fill('12:00');
    await hourForm.getByLabel('Tuesday second closing').fill('16:45');
    await hourForm.getByRole('button',{name:'Save branch opening hours'}).click();
    await expect(hourForm.getByRole('alert')).toContainText('ranges cannot overlap');
    expect((await branches()).items.find(item=>item.id===branch.id).version).toBe(1);
    await hourForm.getByLabel('Tuesday second opening').fill('22:00');
    await hourForm.getByLabel('Tuesday second closing').fill('02:00');
    await expect(hourForm.getByText('Closes the next day at 02:00.')).toBeVisible();
    await hourForm.getByRole('button',{name:'Save branch opening hours'}).click();
    await expect(panel.getByText('Branch opening hours saved.',{exact:true})).toBeVisible();
    expect((await branches()).items.find(item=>item.id===west.id)).toEqual(westBefore);
    expect(await availabilitySnapshot()).toEqual(availableBefore);
    await east.getByText('Public branch address (not listed)',{exact:true}).click();
    const addressForm=panel.getByRole('form',{name:'Public branch address for East branch'});
    const publicAddress='Suite 2, Demo Plaza, Hanamkonda';
    await addressForm.getByLabel('Public branch address',{exact:true}).fill(publicAddress);
    await addressForm.getByRole('button',{name:'Save public address',exact:true}).click();
    await expect(panel.getByText('Public branch address saved.',{exact:true})).toBeVisible();
    const guest=await browser.newPage();
    try{
      await guest.addInitScript(()=>{
        window.wfMapOpens=[];
        window.open=(...args)=>{window.wfMapOpens.push(args);return null;};
      });
      await guest.route('**/api/v1/**',async route=>{
        const url=new URL(route.request().url());
        const response=await guest.request.get(backend+url.pathname+url.search,{headers:web});
        await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
      });
      const profileUrl=new URL(page.url()).origin+'/business/'+tenant.id+'/branches/'+Buffer.from(branch.name).toString('hex');
      await guest.goto(profileUrl);
      const hours=guest.getByRole('region',{name:'Branch opening hours'});
      await expect(hours.getByText('Tuesday',{exact:true})).toBeVisible();
      await expect(hours.getByText('10:15–12:30',{exact:true})).toBeVisible();
      await expect(hours.getByText('22:00–02:00 (next day)',{exact:true})).toBeVisible();
      await expect(guest.getByText('Inventory QA service',{exact:false}).first()).toBeVisible();
      await expect(hours.getByText(/Asia\/Kolkata/)).toBeVisible();
      const availability=guest.locator('#branch-appointment-preview');
      await hours.getByRole('link',{name:'See appointment times'}).press('Enter');
      await expect(availability).toBeFocused();
      await expect(availability.getByText('Inventory QA service',{exact:true})).toBeVisible();

      await hours.scrollIntoViewIfNeeded();
      await guest.screenshot({path:testInfo.outputPath('branch-public-hours.png'),animations:'disabled'});
      await expect(guest.getByText('Business-provided address',{exact:true})).toBeVisible();
      const publishedAddress=guest.getByText(publicAddress,{exact:true});
      await expect(publishedAddress).toBeVisible();
      await publishedAddress.scrollIntoViewIfNeeded();
      const mapSearch=guest.getByRole('button',{name:'Search in Google Maps',exact:true});
      await expect(mapSearch).toBeVisible();
      expect(await guest.evaluate(()=>window.wfMapOpens)).toEqual([]);
      await guest.screenshot({path:testInfo.outputPath('branch-public-address.png'),animations:'disabled'});
      await mapSearch.click();
      const actions=await guest.evaluate(()=>window.wfMapOpens);
      expect(actions).toHaveLength(1);
      const [url,target,features]=actions[0];
      expect(target).toBe('_blank');
      expect(features).toBe('noopener,noreferrer');
      const maps=new URL(url);
      expect(maps.origin+maps.pathname).toBe('https://www.google.com/maps/search/');
      expect([...maps.searchParams]).toEqual([['api','1'],['query',publicAddress]]);

      const westUrl=new URL(page.url()).origin+'/business/'+tenant.id+'/branches/'+Buffer.from(west.name).toString('hex');
      await guest.goto(westUrl);
      await expect(hours.getByText('14:00–17:00',{exact:true})).toBeVisible();
      await expect(hours.getByText(/next day/)).toHaveCount(0);
      await east.getByText('Public branch address (listed)',{exact:true}).click();
      await addressForm.getByRole('button',{name:'Remove public address',exact:true}).click();
      await expect(panel.getByText('Public branch address removed.',{exact:true})).toBeVisible();
      await guest.goto(profileUrl);
      await expect(hours.getByText('10:15–12:30',{exact:true})).toBeVisible();
      await expect(guest.getByText(/No street address or directions have been verified/)).toBeVisible();
      await expect(guest.getByText(publicAddress,{exact:true})).toHaveCount(0);
      await expect(mapSearch).toHaveCount(0);
    }finally{await guest.close();}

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
    expect((await branches()).items.find(item=>item.id===branch.id)).toMatchObject({active:true,version:4,public_address:null});
    if(demo)await new Promise(resolve=>setTimeout(resolve,6500));

    await panel.getByRole('button',{name:'Archive resource Consultation room',exact:true}).click();
    await expect(panel.getByRole('button',{name:'Reactivate resource Consultation room',exact:true})).toBeEnabled();
    expect((await resources()).items.find(item=>item.id===resource.id)).toMatchObject({active:false,version:2});
    await archiveBranch.click();
    await expect(panel.getByRole('button',{name:'Reactivate branch East branch',exact:true})).toBeEnabled();
    await expect(panel.getByRole('button',{name:'Reactivate resource Consultation room',exact:true})).toBeDisabled();
    expect((await branches()).items.find(item=>item.id===branch.id)).toMatchObject({active:false,version:5,public_address:null});
    expect((await resources()).items.find(item=>item.id===resource.id)).toMatchObject({active:false,version:2});
    expect(await call('/schedule/reception-bookings','GET',scope)).toEqual(appointments);
    if(demo)await new Promise(resolve=>setTimeout(resolve,8500));
  }finally{await page.unrouteAll({behavior:'wait'}).catch(()=>{});await api.dispose();}
});
