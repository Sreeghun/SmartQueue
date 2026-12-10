import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
const waitlist='/appointment-waitlist';
const history='/schedule/bookings';
const ref=number=>'WF-'+String(number).padStart(4,'0');

test.use({trace:'off',timezoneId:'America/Los_Angeles'});

test('a dependent cancellation releases a visit for explicit waitlist booking and reception service',async({browser,baseURL,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.setTimeout(100000);
  const clients=[],screens=[];
  async function call(actor,path,method='GET',data,expected=200,extra={}){
    const response=await actor.api.fetch(backend+'/api/v1'+path,{
      method,data,headers:{...actor.auth,...extra},maxRedirects:0,
    });
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }
  async function signIn(){
    const api=await playwright.request.newContext();
    clients.push(api);
    const challenge=await call({api},'/auth/register','POST',{
      channel:'email',identifier:'phase1-journey+'+randomUUID()+'@example.com',
    },202);
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:web,
      data:{challenge_id:challenge.challenge_id,code:'640625'},maxRedirects:0});
    expect(signed.status()).toBe(200);
    const session=await signed.json();
    return {api,auth:{...web,Cookie:signed.headers()['set-cookie'].split(';',1)[0],
      'X-Winterfell-Session':session.session_id}};
  }
  async function screen(actor){
    const context=await browser.newContext({baseURL,timezoneId:'America/Los_Angeles'});
    context.setDefaultTimeout(15000);
    screens.push(context);
    await context.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),sent=await req.allHeaders();
      const headers={...web,Cookie:actor.auth.Cookie};
      for(const key of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(sent[key])headers[key]=sent[key];
      }
      const response=await actor.api.fetch(backend+url.pathname+url.search,{
        method:req.method(),headers,data:req.postDataBuffer()??undefined,maxRedirects:0,
      });
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });
    return context.newPage();
  }
  const create=(actor,path,body,scope={})=>call(actor,path,'POST',body,201,{...scope,'Idempotency-Key':randomUUID()});

  try{
    const [owner,original,waiting,outsider]=await Promise.all(Array.from({length:4},signIn));
    const name='Maple Acceptance Studio';
    const serviceName='Family Consultation';
    const tenant=await create(owner,'/tenants',{name,slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'});
    const other=await create(outsider,'/tenants',{name:'Other Acceptance Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'UTC'});
    const scope={'X-Tenant-ID':tenant.id},outside={'X-Tenant-ID':other.id};
    const service=await create(owner,'/services',{name:serviceName,duration_min:15,capacity:1},scope);
    const professional=await create(owner,'/schedule/professionals',{name:'Maple Professional',specialty:serviceName},scope);
    const dependent=await create(original,'/account/dependents',{name:'Sample dependent',confirm_authority:true});
    const first=await screen(original),second=await screen(waiting),desk=await screen(owner);
    const start=new Date(Date.now()+45000).toISOString();
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:tenant.timezone,year:'numeric',month:'2-digit',day:'2-digit'})
      .format(new Date(start));
    const slot=await create(owner,'/schedule/slots',{service_id:service.id,professional_id:professional.id,
      starts_at:start,allocation:'appointment',published:true,buffer_min:0},scope);
    await first.goto('/book');
    const card=first.getByRole('article').filter({has:first.getByRole('heading',{name,exact:true})});
    await card.getByRole('button',{name:'Explore availability'}).click();
    const dialog=first.getByRole('dialog',{name:'Book your visit'});
    await dialog.getByRole('button',{name:/^\d{1,2}:\d{2}.*Maple Professional.*Family Consultation/}).click();
    await dialog.getByRole('combobox',{name:'Who is this appointment for?'}).selectOption(dependent.id);
    const expectedDeadline=Math.floor((Date.parse(start)+40*60000)/60000)*60000;
    const localClock=new Date(expectedDeadline+330*60000).toISOString().slice(0,16);
    await dialog.getByLabel(/Optional finish-by deadline/).fill(localClock);
    await dialog.getByRole('button',{name:'Confirm appointment'}).click();
    await expect(first.getByText('Booked for Sample dependent',{exact:true})).toBeVisible();
    const [initial]=await call(original,history);
    expect(initial).toMatchObject({status:'confirmed',dependent:{id:dependent.id},slot:{id:slot.id}});
    expect(Date.parse(initial.deadline)).toBe(expectedDeadline);

    await second.goto('/book');
    const join=second.getByRole('region',{name:'Appointment waitlist'});
    await join.getByLabel('Waitlist service').selectOption(service.id);
    await join.getByLabel('Preferred date').fill(day);
    await join.getByRole('button',{name:'Join waitlist'}).click();
    await expect(join.getByText(/You joined the appointment waitlist/)).toBeVisible();
    expect(await call(waiting,history)).toEqual([]);

    await first.bringToFront();
    await first.getByRole('button',{name:'Cancel booking',exact:true}).click();
    await first.getByRole('button',{name:'Confirm cancellation',exact:true}).click();
    await expect.poll(async()=> (await call(original,history))[0].status).toBe('cancelled');

    await desk.goto('/operations?tab=waitlist');
    const staff=desk.getByRole('region',{name:'Offer an appointment from the waitlist'});
    await staff.getByLabel(/Offer appointment date/).fill(day);
    await staff.getByRole('button',{name:'Load available slots'}).click();
    await staff.getByRole('combobox',{name:'Appointment slot'}).selectOption(slot.id);
    const issuance=desk.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(waitlist+'/staff/offers'));
    await staff.getByRole('button',{name:'Create temporary offer'}).click();
    const issued=await issuance;
    expect(issued.status()).toBe(201);
    const offer=await issued.json();
    expect(await call(outsider,waitlist+'/offers')).toEqual({items:[]});
    expect(await call(outsider,waitlist+'/staff/offers','GET',undefined,200,outside)).toEqual({items:[],capped:false});

    await second.bringToFront();
    await expect(second.getByRole('button',{name:'See appointment offers'})).toBeVisible({timeout:25000});
    await second.getByRole('button',{name:'See appointment offers'}).click();
    const offerCard=second.locator('article').filter({has:second.getByRole('heading',{name:name+' / '+serviceName,exact:true})});
    await offerCard.getByRole('button',{name:'Review offer'}).click();
    expect(await call(waiting,history)).toEqual([]);
    const acceptPath=waitlist+'/offers/'+offer.id+'/accept';
    const acceptance=second.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(acceptPath));
    await offerCard.getByRole('button',{name:'Confirm and book'}).click();
    const accepted=await acceptance;
    expect(accepted.status()).toBe(201);
    const replacement=await accepted.json();
    const key=(await accepted.request().allHeaders())['idempotency-key'];
    expect(key).toBeTruthy();
    const retry=await call(waiting,acceptPath,'POST',{expected_version:offer.version},201,{'Idempotency-Key':key});
    expect(retry.id).toBe(replacement.id);
    expect(replacement).toMatchObject({status:'confirmed',slot:{id:slot.id}});
    expect((await call(waiting,history)).map(row=>row.id)).toEqual([replacement.id]);
    expect((await call(waiting,waitlist)).items).toEqual([expect.objectContaining({status:'fulfilled'})]);
    expect(await call(outsider,waitlist+'/staff/offers/'+offer.id+'/status','GET',undefined,404,outside))
      .toMatchObject({code:'RESOURCE_NOT_FOUND'});
    expect(await call(outsider,'/schedule/reception-bookings?token_number='+replacement.token_number,'GET',undefined,200,outside))
      .toEqual([]);

    await second.goto('/book#my-bookings');
    await second.getByRole('button',{name:'Show check-in QR',exact:true}).click();
    const code=await second.getByRole('textbox',{name:'Appointment code'}).inputValue();
    await desk.goto('/operations?tab=reception');
    const reception=desk.getByRole('region',{name:'Appointment QR at reception'});
    await reception.getByRole('textbox',{name:'Scan or paste the appointment code'}).fill(code);
    await reception.getByRole('button',{name:'Review appointment'}).click();
    await reception.getByRole('button',{name:'Check in only'}).click();
    await expect(reception.getByRole('status').filter({hasText:ref(replacement.token_number)+' checked in.'})).toBeVisible();
    expect((await call(waiting,history))[0]).toMatchObject({status:'checked_in',actual_start:null});
    await expect.poll(()=>Date.now(),{timeout:50000,intervals:[300,800,1000]}).toBeGreaterThanOrEqual(Date.parse(start));
    await desk.goto('/queue');
    desk.on('dialog',dialog=>dialog.accept());
    const row=desk.locator('article').filter({has:desk.getByText(ref(replacement.token_number),{exact:true})});
    await row.getByRole('button',{name:'Call & start',exact:true}).click();
    await row.getByRole('button',{name:'Complete',exact:true}).click();
    await expect.poll(async()=> (await call(waiting,history))[0]).toMatchObject({status:'completed',id:replacement.id});
    expect((await call(original,history))[0]).toMatchObject({status:'cancelled',id:initial.id});
  }finally{
    await Promise.all(screens.map(context=>context.close()));
    await Promise.all(clients.map(api=>api.dispose()));
  }
});
