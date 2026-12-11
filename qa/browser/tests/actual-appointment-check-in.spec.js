import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import decodeQr from 'jsqr';

const backend=`http://127.0.0.1:${Number(process.env.SMARTQUEUE_ACTUAL_QR_API_PORT??8188)}`;
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test.use({trace:'off'});

test('customer QR decodes to a reception code and starts the appointment through the real API once',async({browser,playwright,baseURL})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.setTimeout(90000);
  const contexts=[];
  const clients=[];
  let loseArrivalReceipt=false;
  let lostArrivalWrites=0;
  async function call(api,path,method='GET',headers={},data,expected=200){
    const res=await api.fetch(backend+'/api/v1'+path,{method,headers,maxRedirects:0,
      ...(data===undefined?{}:{data})});
    expect(res.status(),method+' '+path).toBe(expected);
    return res.json();
  }
  async function actor(){
    const api=await playwright.request.newContext();
    clients.push(api);
    const challenge=await call(api,'/auth/register','POST',{},
      {channel:'email',identifier:'appointment-qr+'+randomUUID()+'@example.com'},202);
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:origin,
      data:{challenge_id:challenge.challenge_id,code:'640625'}});
    expect(signed.status()).toBe(200);
    const session=await signed.json();
    const cookie=signed.headers()['set-cookie'].split(';',1)[0];
    return {api,auth:{...origin,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
  }
  async function screen({api,auth}){
    const context=await browser.newContext({baseURL});
    contexts.push(context);
    await context.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),observed=await req.allHeaders();
      const headers={...origin,Cookie:auth.Cookie};
      for(const name of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[name])headers[name]=observed[name];
      }
      if(url.pathname.includes('appointment-check-in'))expect(url.search).toBe('');
      if(url.pathname.endsWith('/check-in-code')&&url.search)expect(url.search).toBe('?appointment_day=true');
      const data=req.postDataBuffer();
      const res=await api.fetch(backend+url.pathname+url.search,{method:req.method(),headers,
        ...(data?{data}:{}),maxRedirects:0});
      if(loseArrivalReceipt&&url.pathname==='/api/v1/schedule/appointment-check-in'){
        expect(req.method()).toBe('POST');
        expect(req.postDataJSON().start_service).toBeUndefined();
        expect(res.status()).toBe(200);
        lostArrivalWrites++;
        await route.abort('failed'); // The server committed; the browser never got a receipt.
        return;
      }
      await route.fulfill({status:res.status(),headers:res.headers(),body:await res.body()});
    });
    return context.newPage();
  }
  try{
    const owner=await actor(),customer=await actor();
    const tenant=await call(owner.api,'/tenants','POST',owner.auth,{name:'Maple QR Studio',slug:'qa-'+randomUUID(),
      category:'salon',timezone:new Date().getUTCHours()<22?'UTC':'America/New_York'},201);
    const scoped={...owner.auth,'X-Tenant-ID':tenant.id};
    const service=await call(owner.api,'/services','POST',scoped,{name:'Synthetic visit',duration_min:30,capacity:1},201);
    const professional=await call(owner.api,'/schedule/professionals','POST',scoped,{name:'Maple Stylist',specialty:'Visits'},201);
    const slot=await call(owner.api,'/schedule/slots','POST',scoped,{service_id:service.id,professional_id:professional.id,
      starts_at:new Date(Date.now()+22000).toISOString(),allocation:'appointment',published:true,buffer_min:0},201);
    const booking=await call(customer.api,'/schedule/bookings','POST',{...customer.auth,'Idempotency-Key':randomUUID()},
      {slot_id:slot.id},201);
    const bookingStatus=async()=>(await call(customer.api,'/schedule/bookings','GET',customer.auth))
      .find(row=>row.id===booking.id).status;

    const customerPage=await screen(customer);
    await customerPage.goto('/book');
    await customerPage.getByRole('button',{name:'Show check-in QR'}).click();
    const raster=await customerPage.getByRole('img',{name:'Appointment check-in QR code'}).evaluate(async svg=>{
      const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
      try{
        const image=new Image();
        image.src=url;
        await image.decode();
        const canvas=document.createElement('canvas');
        canvas.width=296;
        canvas.height=296;
        const ctx=canvas.getContext('2d');
        ctx.imageSmoothingEnabled=false;
        ctx.drawImage(image,0,0,296,296);
        return Array.from(ctx.getImageData(0,0,296,296).data);
      }finally{URL.revokeObjectURL(url);}
    });
    const scanned=decodeQr(Uint8ClampedArray.from(raster),296,296,{inversionAttempts:'dontInvert'})?.data;
    expect(Boolean(scanned&&/^Appointment [A-Za-z0-9_-]{43}$/.test(scanned))).toBe(true);

    const reception=await screen(owner);
    await reception.setViewportSize({width:320,height:790});
    await reception.emulateMedia({reducedMotion:'reduce'});
    await reception.addInitScript(pixels=>{
      let attempts=0;
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async options=>{
        if(options.audio!==false)throw Error('Do not request audio');
        if(++attempts===1)throw new DOMException('Test denied','NotAllowedError');
        const canvas=document.createElement('canvas');
        canvas.width=296;canvas.height=296;
        const ctx=canvas.getContext('2d');
        const paint=()=>ctx.putImageData(new ImageData(Uint8ClampedArray.from(pixels),296,296),0,0);
        paint();
        const stream=canvas.captureStream(8);
        window.receptionQrTestTrack=stream.getVideoTracks()[0];
        const timer=window.setInterval(()=>{
          if(window.receptionQrTestTrack.readyState==='ended')window.clearInterval(timer);
          else paint();
        },100);
        return stream;
      }});
    },raster);
    await reception.goto('/operations?tab=reception');
    const panel=reception.getByRole('region',{name:'Appointment QR at reception'});
    await reception.addStyleTag({content:'html{font-size:150%}'});
    await panel.getByRole('button',{name:'Open camera'}).click();
    await expect(panel.getByRole('status').filter({hasText:'Camera permission was denied'})).toBeVisible();
    const field=reception.getByRole('textbox',{name:'Scan or paste the appointment code'});
    await expect(field).toBeVisible();
    await panel.getByRole('button',{name:'Open camera'}).click();
    const confirm=reception.getByRole('button',{name:'Start appointment',exact:true});
    await expect(confirm).toBeVisible();
    expect(await bookingStatus()).toBe('confirmed');
    await expect.poll(()=>reception.evaluate(()=>window.receptionQrTestTrack?.readyState)).toBe('ended');
    await expect(panel.getByRole('heading',{name:'Synthetic visit'})).toBeFocused();
    const arrivalOnly=panel.getByRole('button',{name:'Check in only'});
    await expect(arrivalOnly).toBeVisible();
    for(const control of [confirm,arrivalOnly]){
      const box=await control.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(321);
      await control.click({trial:true});
    }
    const [a,b]=await Promise.all([confirm.boundingBox(),arrivalOnly.boundingBox()]);
    expect(a.x+a.width<=b.x+1||b.x+b.width<=a.x+1||
      a.y+a.height<=b.y+1||b.y+b.height<=a.y+1).toBe(true);
    expect(await bookingStatus()).toBe('confirmed');
    await expect.poll(()=>Date.now(),{timeout:30000,intervals:[250,500,1000]}).toBeGreaterThanOrEqual(Date.parse(slot.starts_at));
    await confirm.click();
    await expect(reception.getByRole('status').filter({hasText:'appointment started.'})).toBeVisible();
    expect(await bookingStatus()).toBe('serving');
    if(process.env.SMARTQUEUE_QR_START_RESULT_SCREENSHOT){
      await reception.getByRole('heading',{name:'Appointment QR at reception'}).locator('..').screenshot({
        path:process.env.SMARTQUEUE_QR_START_RESULT_SCREENSHOT,animations:'disabled',
      });
    }
    await panel.getByRole('button',{name:'Scan next'}).click();
    await expect(field).toBeFocused();
    await field.fill(scanned);
    await reception.getByRole('button',{name:'Review appointment'}).click();
    await expect(reception.getByRole('alert').filter({hasText:'Appointment code unavailable'})).toBeVisible();
    await reception.getByRole('navigation',{name:'Operations sections'}).getByRole('link',{name:'Reservations',exact:true}).click();
    const reservations=reception.locator('#ops-bookings');
    await reservations.getByRole('searchbox',{name:'Booking reference'}).fill('WF-'+String(booking.token_number).padStart(4,'0'));
    const [lookup]=await Promise.all([
      reception.waitForResponse(response=>new URL(response.url()).searchParams.get('token_number')===String(booking.token_number)
        &&new URL(response.url()).pathname.endsWith('/schedule/reception-bookings')),
      reservations.getByRole('button',{name:'Find booking'}).click(),
    ]);
    expect(lookup.status()).toBe(200);
    expect(lookup.headers()['cache-control']).toBe('no-store');
    await expect(reservations.getByText('1 matching booking.')).toBeVisible();
    await expect(reservations.locator('#reservation-'+booking.id)).toBeVisible();
    expect(await bookingStatus()).toBe('serving');

    const futureSlot=await call(owner.api,'/schedule/slots','POST',scoped,
      {service_id:service.id,professional_id:professional.id,starts_at:new Date(Date.now()+2*86400000).toISOString(),
        allocation:'appointment',published:true,buffer_min:0},201);
    const future=await call(customer.api,'/schedule/bookings','POST',{...customer.auth,'Idempotency-Key':randomUUID()},
      {slot_id:futureSlot.id},201);
    await customerPage.goto('/book#my-bookings');
    await customerPage.getByRole('button',{name:'Get QR for appointment day',exact:true}).click();
    const figure=customerPage.locator('figure').filter({hasText:'on your appointment day'});
    await expect(figure.getByRole('img',{name:'Appointment check-in QR code'})).toBeVisible();
    const futureCode=await figure.getByRole('textbox',{name:'Appointment code'}).inputValue();
    expect(futureCode).toMatch(/^Appointment [A-Za-z0-9_-]{43}$/);
    await reception.goto('/operations?tab=reception');
    await field.fill(futureCode);
    await reception.getByRole('button',{name:'Review appointment'}).click();
    await expect(reception.getByRole('alert').filter({hasText:'Appointment code unavailable'})).toBeVisible();
    const refreshed=(await call(customer.api,'/schedule/bookings','GET',customer.auth)).find(row=>row.id===future.id);
    expect(refreshed).toMatchObject({status:'confirmed',version:future.version});

    const arrivalProfessional=await call(owner.api,'/schedule/professionals','POST',scoped,
      {name:'Second synthetic professional',specialty:'Visits'},201);
    const arrivalSlot=await call(owner.api,'/schedule/slots','POST',scoped,
      {service_id:service.id,professional_id:arrivalProfessional.id,starts_at:new Date(Date.now()+180000).toISOString(),
        allocation:'appointment',published:true,buffer_min:0},201);
    const arrivalCustomer=await actor();
    const arrival=await call(arrivalCustomer.api,'/schedule/bookings','POST',{...arrivalCustomer.auth,'Idempotency-Key':randomUUID()},
      {slot_id:arrivalSlot.id},201);
    const arrivalCredential=await call(arrivalCustomer.api,'/schedule/bookings/'+arrival.id+'/check-in-code','POST',arrivalCustomer.auth);
    await field.fill(arrivalCredential.code);
    await panel.getByRole('button',{name:'Review appointment'}).click();
    loseArrivalReceipt=true;
    await panel.getByRole('button',{name:'Check in only'}).click();
    const recovery=panel.getByRole('region',{name:'Check the visit status'});
    await expect(recovery.getByRole('heading')).toBeFocused();
    await expect(recovery).toContainText('WF-'+String(arrival.token_number).padStart(4,'0'));
    await expect(panel.getByRole('button',{name:'Check in only'})).toHaveCount(0);
    await recovery.getByRole('button',{name:'Check Reservations'}).click();
    await expect(reception).toHaveURL(/tab=reservations/);
    expect((await call(arrivalCustomer.api,'/schedule/bookings','GET',arrivalCustomer.auth)).find(row=>row.id===arrival.id))
      .toMatchObject({status:'checked_in',actual_start:null,version:arrival.version+1});
    expect(lostArrivalWrites).toBe(1);
  }finally{
    await Promise.all(contexts.map(context=>context.close()));
    await Promise.all(clients.map(api=>api.dispose()));
  }
});
