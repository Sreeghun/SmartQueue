import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import decodeQr from 'jsqr';

const backend='http://127.0.0.1:8188';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real QR ticket opens a private status view and follows a cancellation',async({context,page,playwright},testInfo)=>{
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
    const identity='ticket+'+randomUUID()+'@example.com';
    const challenge=await call('/auth/register','POST',{}, {channel:'email',identifier:identity},202);
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:origin,
      data:{challenge_id:challenge.challenge_id,code:'640625'},maxRedirects:0});
    expect(signed.status()).toBe(200);
    const member=await signed.json();
    const cookie=signed.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);

    const auth={...origin,Cookie:cookie,'X-Winterfell-Session':member.session_id};
    const tenantName='Maple Studio (private ticket test)';
    const serviceName='Consultation';
    const tenant=await call('/tenants','POST',auth,{name:tenantName,slug:'qa-'+randomUUID(),category:'salon',
      timezone:new Date().getUTCHours()<20?'UTC':'Pacific/Honolulu'},201);
    const tenantHeaders={...auth,'X-Tenant-ID':tenant.id};
    const create=(path,data)=>call(path,'POST',{...tenantHeaders,'Idempotency-Key':randomUUID()},data,201);
    const service=await create('/services',{name:serviceName,duration_min:30,capacity:1});
    const lane=await create('/queue/sessions',{service_id:service.id});
    const tokensPath='/queue/sessions/'+lane.id+'/tokens';
    const ticket=await create(tokensPath,{});
    const other=await create(tokensPath,{});
    const number='WF-'+String(ticket.token_number).padStart(4,'0');
    const otherNumber='WF-'+String(other.token_number).padStart(4,'0');
    const publicBodies=[];
    let referenceRequests=0;
    let issuedReference;

    await context.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),observed=await req.allHeaders();
      const publicTicket=url.pathname==='/api/v1/ticket-status';
      const issuingReference=url.pathname==='/api/v1'+tokensPath+'/'+ticket.id+'/reference';
      if(new URL(req.frame().url()).pathname==='/ticket-status')expect(publicTicket).toBe(true);
      const headers=publicTicket?{Authorization:observed.authorization}:{...origin,Cookie:cookie};
      if(publicTicket){
        expect(req.method()).toBe('GET');
        expect(observed.cookie).toBeUndefined();
        expect(observed['x-tenant-id']).toBeUndefined();
        expect(observed['x-winterfell-session']).toBeUndefined();
        expect(observed.referer).toBeUndefined();
        expect(req.postData()).toBeNull();
        expect(url.search).toBe('');
        expect(observed.authorization).toBe('Ticket '+issuedReference);
      }else{
        for(const name of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
          if(observed[name])headers[name]=observed[name];
        }
      }
      const data=req.postDataBuffer();
      const response=await api.fetch(backend+url.pathname+url.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0});
      if(issuingReference){
        referenceRequests++;
        expect(req.method()).toBe('POST');
        expect(response.status()).toBe(200);
        const body=await response.json();
        expect(body.reference).toMatch(/^[A-Za-z0-9_-]{43}$/);
        issuedReference=body.reference;
        await route.fulfill({status:response.status(),json:body});
        return;
      }
      if(publicTicket){
        expect(response.status()).toBe(200);
        const body=await response.json();
        expect(Object.keys(body).sort()).toEqual(['business_date','status','token_number']);
        expect(body.token_number).toBe(ticket.token_number);
        expect(body.business_date).toBe(lane.business_date);
        publicBodies.push(body);
        await route.fulfill({status:response.status(),json:body});
        return;
      }
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });

    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for '+serviceName,{exact:true}).click();
    const preview=page.getByRole('button',{name:'Preview ticket '+number});
    await expect(preview).toBeVisible();
    expect(referenceRequests).toBe(0);
    await preview.click();
    await expect(page.getByRole('img',{name:'QR code to check this ticket status'})).toBeVisible();
    expect(referenceRequests).toBe(1);
    const link=page.getByRole('link',{name:'Open ticket status'});
    await expect(link).toHaveAttribute('rel',/\bnoreferrer\b/);
    const destination=new URL(await link.getAttribute('href'));
    expect(destination.origin).toBe(new URL(page.url()).origin);
    expect(destination.pathname).toBe('/ticket-status');
    expect(destination.search).toBe('');
    expect(destination.hash).toBe('#'+issuedReference);
    // Decode the rendered image independently of the encoder and the link.
    const raster=await page.getByRole('img',{name:'QR code to check this ticket status'}).evaluate(async svg=>{
      const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'});
      const objectUrl=URL.createObjectURL(blob);
      try{
        const image=new Image();
        image.src=objectUrl;
        await image.decode();
        const canvas=document.createElement('canvas');
        canvas.width=296; canvas.height=296;
        const context=canvas.getContext('2d');
        context.imageSmoothingEnabled=false;
        context.drawImage(image,0,0,canvas.width,canvas.height);
        return {width:canvas.width,height:canvas.height,
          rgba:Array.from(context.getImageData(0,0,canvas.width,canvas.height).data)};
      }finally{URL.revokeObjectURL(objectUrl);}
    });
    const scanned=decodeQr(Uint8ClampedArray.from(raster.rgba),raster.width,raster.height,
      {inversionAttempts:'dontInvert'});
    expect(scanned?.data).toBe(destination.href);
    const [screen]=await Promise.all([context.waitForEvent('page'),link.click()]);
    await screen.bringToFront();
    await expect(screen.getByRole('heading',{name:'Ticket status'})).toBeVisible();
    await expect(screen.getByText(number,{exact:true})).toBeVisible();
    await expect(screen.getByText('Waiting',{exact:true})).toBeVisible();
    for(const privateText of [tenantName,serviceName,identity,otherNumber]){
      await expect(screen.getByText(privateText,{exact:true})).toHaveCount(0);
    }
    expect(publicBodies.some(body=>body.status==='waiting')).toBe(true);
    await screen.getByRole('button',{name:'తెలుగు',exact:true}).click();
    await expect(screen.getByRole('main')).toHaveAttribute('lang','te');
    await expect(screen.getByText('వేచి ఉంది',{exact:true})).toBeVisible();
    await expect(screen.getByText(number,{exact:true})).toBeVisible();
    await screen.setViewportSize({width:390,height:844});
    await screen.screenshot({path:testInfo.outputPath('telugu-ticket-status.png'),animations:'disabled'});
    if(demo)await new Promise(resolve=>setTimeout(resolve,25000));

    await call(tokensPath+'/'+ticket.id+'/cancel','PATCH',tenantHeaders,{expected_version:ticket.version});
    await expect(screen.getByText('రద్దయింది',{exact:true})).toBeVisible({timeout:12000});
    await screen.getByRole('button',{name:'English',exact:true}).click();
    await expect(screen.getByText('Cancelled',{exact:true})).toBeVisible();
    expect(publicBodies.some(body=>body.status==='cancelled')).toBe(true);
    await expect(screen.getByText(number,{exact:true})).toBeVisible();
    if(demo)await new Promise(resolve=>setTimeout(resolve,10000));
  }finally{await api.dispose();}
});
