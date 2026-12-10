import {expect,test} from '@playwright/test';
import {createHmac,randomUUID} from 'node:crypto';

const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
test.skip(process.env.SMARTQUEUE_COUNTER_MFA_ACTUAL!=='1','Requires dedicated synthetic authenticator setup.');
test.use({trace:'off',screenshot:'off',video:'off'});

function sixDigits(base32,milliseconds=Date.now()){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let count=0,value=0;
  const bytes=[];
  for(const ch of base32){
    const digit=alphabet.indexOf(ch);
    if(digit<0)throw new Error('Invalid synthetic setup');
    value=(value<<5)|digit;
    count+=5;
    if(count>=8){count-=8;bytes.push((value>>count)&255);}
  }
  const time=Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(Math.floor(milliseconds/30000)));
  const hash=createHmac('sha1',Buffer.from(bytes)).update(time).digest();
  return String((hash.readUInt32BE(hash.at(-1)&15)&0x7fffffff)%1000000).padStart(6,'0');
}

test('the counter assignment UI requests and consumes a real scoped test grant',async({page,playwright})=>{
  test.setTimeout(70_000);
  const api=await playwright.request.newContext();
  try{
    async function post(path,data,headers,status){
      const reply=await api.post(base+path,{data,headers,maxRedirects:0,maxRetries:1});
      expect(reply.status(),path).toBe(status);
      return reply;
    }
    const challenge=await (await post('/auth/register',{channel:'email',identifier:randomUUID()+'@example.com'},{},202)).json();
    const login=await post('/auth/web/verify-otp',{challenge_id:challenge.challenge_id,code:'640625'},web,200);
    const cookie=login.headers()['set-cookie']?.split(';',1)[0];
    if(!cookie?.startsWith('__Host-wf_session='))throw new Error('Synthetic session missing');
    const session=await login.json();
    const signed={...web,Cookie:cookie,'X-Winterfell-Session':session.session_id};
    const create=async(path,body,headers=signed)=>(await post(path,body,{...headers,'Idempotency-Key':randomUUID()},201)).json();
    const tenant=await create('/tenants',{name:'Test Studio',slug:'test-mfa-'+randomUUID(),category:'salon',timezone:'UTC'});
    const scope={...signed,'X-Tenant-ID':tenant.id};
    const service=await create('/services',{name:'Consultation',duration_min:30,capacity:1},scope);
    const counter=await create('/queue/counters',{name:'Desk A',service_id:service.id},scope);
    const path='/queue/counters/'+counter.id+'/assignments/'+session.user_id;
    const before=await api.get(base+'/queue/counters',{headers:scope,maxRedirects:0});
    expect((await before.json())[0].assigned_user_ids).toEqual([]);
    const mfa='/privileged-mfa';
    const enroll=await (await post(mfa+'/challenges',{purpose:'enroll'},scope,202)).json();
    const setup=await (await post(mfa+'/identity',{challenge_id:enroll.challenge_id,code:'178582'},scope,200)).json();
    await post(mfa+'/confirm',{challenge_id:enroll.challenge_id,code:sixDigits(setup.setup_key,Date.now()-30_000)},scope,200);

    const changes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),source=await req.allHeaders(),headers={...web,Cookie:cookie};
      for(const key of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key','x-winterfell-staff-approval'])
        if(source[key])headers[key]=source[key];
      const data=req.postDataBuffer();
      const result=await api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0,maxRetries:1});
      if(url.pathname.endsWith(path)||url.pathname.endsWith(path+'/step-up')){
        changes.push({method:req.method(),status:result.status(),hasGrant:Boolean(source['x-winterfell-staff-approval'])});
      }
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });
    await page.goto('/operations?tab=service-counters');
    await page.getByLabel('Staff for Desk A').selectOption(session.user_id);
    await page.getByRole('button',{name:'Assign staff',exact:true}).click();
    await page.getByLabel('Authenticator code').fill(sixDigits(setup.setup_key));
    await page.getByRole('button',{name:'Verify and assign staff',exact:true}).click();
    await expect(page.getByText('Staff assigned.',{exact:true})).toBeVisible();
    expect(changes).toEqual([
      {method:'PUT',status:403,hasGrant:false},
      {method:'POST',status:200,hasGrant:false},
      {method:'PUT',status:200,hasGrant:true},
    ]);
    const final=await api.get(base+'/queue/counters',{headers:scope,maxRedirects:0});
    expect((await final.json())[0].assigned_user_ids).toEqual([session.user_id]);
  }finally{await page.unrouteAll({behavior:'wait'});await api.dispose();}
});
