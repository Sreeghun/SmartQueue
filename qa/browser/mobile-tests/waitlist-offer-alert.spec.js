import {expect,test} from '@playwright/test';

async function setup(page,{lost=false,invalidRead=null,firstReceipt,limitRead,thirdRead,expiresIn=40000}={}){
  const now=Date.now();
  await page.clock.install({time:new Date(now)});
  const session={access_token:'sample-mobile-offer-token',user_id:'customer',expires_at:new Date(now+3600000).toISOString()};
  const offer={id:'sample-offer',slot_id:'slot',service_id:'service',business:'Sample Studio',service:'Consultation',
    starts_at:new Date(now+3600000).toISOString(),expires_at:new Date(now+expiresIn).toISOString(),
    timezone:'Asia/Kolkata',status:'offered',version:1};
  let reads=0;
  const writes=[],readTimes=[];
  const saved={id:'test-booking',token_number:7,status:'confirmed',slot:{...offer,id:'slot',tenant_id:'fixture-tenant',professional:'Sample stylist',
    estimated_finish:new Date(now+5400000).toISOString(),allocation:'appointment',
    ends_at:new Date(now+5400000).toISOString()},source:'self',version:1};
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==='/api/v1/auth/login')return route.fulfill({json:{challenge_id:'sample-challenge'}});
    if(path==='/api/v1/auth/verify-otp')return route.fulfill({json:session});
    if(path==='/api/v1/auth/logout')return route.fulfill({status:204});
    if(path==='/api/v1/appointment-waitlist/offers'){
      expect(req.headers().authorization).toBe('Bearer '+session.access_token);
      reads++;
      if(limitRead)readTimes.push(await page.evaluate(()=>Date.now()));
      if(reads===limitRead)return route.fulfill({status:429,
        headers:{"Retry-After":"60","Access-Control-Expose-Headers":"Retry-After"},json:{code:"RATE_LIMIT"}});
      if(reads===3&&thirdRead)return route.fulfill(await thirdRead(offer));
      const item=reads===invalidRead?{...offer,timezone:'Invalid/Zone'}:offer;
      return route.fulfill({json:{items:reads>=2&&!writes.length?[item]:[]}});
    }
    if(path===`/api/v1/appointment-waitlist/offers/${offer.id}/accept`){
      expect(req.headers().authorization).toBe('Bearer '+session.access_token);
      writes.push({body:req.postDataJSON(),key:req.headers()['idempotency-key']});
      if(lost&&writes.length===1)return route.abort('failed');
      if(firstReceipt&&writes.length===1)return route.fulfill({status:201,json:await firstReceipt(saved)});
      return route.fulfill({status:201,json:saved});
    }
    if(path==='/api/v1/schedule/catalog'||path==='/api/v1/schedule/bookings'||path==='/api/v1/account/favorites'
      ||path==='/api/v1/schedule/reschedule-proposals')return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto('/');
  await page.getByRole('tab',{name:'Profile'}).click();
  await page.getByRole('textbox',{name:'Email',exact:true}).fill('test@example.com');
  await page.getByRole('button',{name:'Request code',exact:true}).click();
  await page.getByRole('textbox',{name:'Six-digit verification code',exact:true}).fill('123456');
  await page.getByRole('button',{name:'Verify',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Explore'}).click();
  await expect.poll(()=>reads).toBe(1);
  return {reads:()=>reads,writes,readTimes};
}

test('mobile Explore surfaces a new offer and does not book when opening it',async({page},info)=>{
  const model=await setup(page);
  await expect(page.getByText('You have an appointment offer.')).toHaveCount(0);
  await page.getByRole('tab',{name:'Home'}).click();
  await page.clock.fastForward(21000);
  expect(model.reads()).toBe(1);
  await page.getByRole('tab',{name:'Explore'}).click();
  await expect(page.getByText('You have an appointment offer.')).toBeVisible();
  await page.screenshot({path:info.outputPath('winterfell-mobile-waitlist-offer.png'),animations:'disabled'});
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await expect(page.getByRole('button',{name:'Review offer for Consultation'})).toBeVisible();
  await page.getByRole('button',{name:'Review offer for Consultation'}).click();
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toBeVisible();
  expect(model.writes).toEqual([]);
  await page.clock.fastForward(21000);
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toHaveCount(0);
  await expect(page.getByText('Expired',{exact:true})).toBeVisible();
  expect(model.writes).toEqual([]);
});

test('mobile keeps an uncertain acceptance bound to the same request after expiry',async({page})=>{
  const model=await setup(page,{lost:true});
  await page.clock.fastForward(21000);
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await page.getByRole('button',{name:'Review offer for Consultation'}).click();
  await page.getByRole('button',{name:'Confirm appointment for Consultation'}).click();
  await expect(page.getByRole('button',{name:'Check acceptance'})).toBeVisible();
  expect(model.writes).toHaveLength(1);
  await page.clock.fastForward(22000);
  await expect(page.getByRole('button',{name:'Check acceptance'})).toBeVisible();
  await page.getByRole('button',{name:'Check acceptance'}).click();
  await expect(page.getByText('Appointment confirmed. Check My Token for your booking.')).toBeVisible();
  expect(model.writes).toHaveLength(2);
  expect(model.writes[0].key).toBeTruthy();
  expect(model.writes[0]).toEqual(model.writes[1]);
});

test('mobile Updates shows an eligible offer and opens Explore review without booking',async({page},info)=>{
  const model=await setup(page);
  await page.getByRole('tab',{name:'Notifications'}).click();
  await expect(page.getByText('You have an appointment offer.')).toBeVisible();
  await page.screenshot({path:info.outputPath('mobile-updates-appointment-offer.png'),animations:'disabled'});
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await expect(page.getByRole('tab',{name:'Explore',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('heading',{name:'Discover your next visit',exact:true})).toBeVisible();
  const review=page.getByRole('button',{name:'Review offer for Consultation'});
  await review.click();
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toBeVisible();
  expect(model.writes).toEqual([]);
  await page.getByRole('tab',{name:'Notifications'}).click();
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await expect(review).toBeVisible();
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toHaveCount(0);
  await page.getByRole('tab',{name:'Notifications'}).click();
  await page.clock.fastForward(42000);
  await expect(page.getByText('You have an appointment offer.')).toHaveCount(0);
  expect(model.writes).toEqual([]);
});

test('mobile Updates omits malformed offer snapshots and recovers on the next read',async({page})=>{
  const model=await setup(page,{invalidRead:2});
  await page.getByRole('tab',{name:'Notifications'}).click();
  await expect.poll(()=>model.reads()).toBe(2);
  await expect(page.getByRole('button',{name:'See appointment offers'})).toHaveCount(0);
  await page.clock.fastForward(21000);
  await expect(page.getByRole('button',{name:'See appointment offers'})).toBeVisible();
  expect(model.writes).toEqual([]);
});

for(const width of [320,390])test("Mobile does not show success until the offered booking receipt verifies at "+width,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const model=await setup(page,{firstReceipt:async booking=>{
    await held;
    return width===320?{...booking,slot:{...booking.slot,id:"another-slot"}}:{...booking,token_number:null};
  }});
  await page.clock.fastForward(21000);
  await page.getByRole("button",{name:"See appointment offers",exact:true}).click();
  const review=page.getByRole("button",{name:"Review offer for Consultation",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm appointment for Consultation",exact:true});
  const check=page.getByRole("button",{name:"Check acceptance",exact:true});
  await review.click();
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await confirm.focus();
  const box=await confirm.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  try{
    await page.keyboard.press("Enter");
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>model.writes.length).toBe(1);
  }finally{release();}
  const success=page.getByText("Appointment confirmed. Check My Token for your booking.",{exact:true});
  await expect(success).toHaveCount(0);
  await expect(page.getByText(/Could not confirm the result/)).toBeVisible();
  await expect(check).toBeFocused();
  await expect(confirm).toHaveCount(0);
  await expect(review).toBeDisabled();
  expect(model.writes).toHaveLength(1);
  await page.keyboard.press("Enter");
  await expect(success).toBeVisible();
  expect(model.writes).toHaveLength(2);
  expect(model.writes[0].key).toBeTruthy();
  expect(model.writes[1]).toEqual(model.writes[0]);
});


for(const width of [320,390])test("Offer refresh waits for Retry-After at "+width,async({page},info)=>{
  await page.setViewportSize({width,height:800});
  await page.emulateMedia({reducedMotion:"reduce"});
  const model=await setup(page,{limitRead:2});
  await page.addStyleTag({content:"[role=button] *{font-size:26px!important}"});
  await page.getByRole("button",{name:"Open appointment waitlist"}).click();
  const refresh=page.getByRole("button",{name:"Refresh appointment offers"});
  await refresh.focus();
  await refresh.press("Enter");
  await expect(page.getByText("Appointment offers will be checked again shortly.",{exact:true})).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(refresh).toBeDisabled();
  expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===320)await refresh.locator("../..").screenshot({path:info.outputPath("offer-refresh-cooldown.png"),animations:"disabled"});
  await refresh.press("Enter");
  await page.getByRole("tab",{name:"Home"}).click();
  await page.getByRole("tab",{name:"Explore"}).click();
  await page.clock.runFor(55_000);
  expect(model.reads()).toBe(2);
  await page.clock.runFor(6000);
  await expect.poll(model.reads).toBe(3);
  await expect.poll(()=>model.readTimes.length).toBe(3);
  expect(model.readTimes[2]-model.readTimes[1]).toBeGreaterThanOrEqual(60_000);
  await expect(refresh).toBeEnabled();
  expect(model.writes).toEqual([]);
});

for(const width of [320,390])test(`Unavailable collapsed Updates offers can be explicitly refreshed at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:800});
  let complete;const held=new Promise(resolve=>{complete=resolve;});
  const model=await setup(page,{invalidRead:2,thirdRead:async offer=>{
    await held;
    return {json:{items:width===320?[offer]:[]}};
  }});
  await page.getByRole("tab",{name:"Notifications",exact:true}).click();
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const error=page.getByRole("alert").filter({hasText:"Could not refresh your appointment offers."});
  const refresh=page.getByRole("button",{name:"Refresh appointment offers",exact:true});
  const see=page.getByRole("button",{name:"See appointment offers",exact:true});
  const empty=page.getByText("No active appointment offers.",{exact:true});
  await expect(error).toBeVisible();
  await expect(see).toHaveCount(0);
  await expect(empty).toHaveCount(0);
  await refresh.focus();
  const box=await refresh.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(await refresh.evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x+width/2,y+height/2));
  })).toBe(true);
  try{
    await page.keyboard.press("Enter");
    await expect(refresh).toBeFocused();
    await expect(refresh).toHaveAttribute("aria-busy","true");
    await expect(page.getByText("Checking appointment offers…",{exact:true})).toBeVisible();
    await expect(see).toHaveCount(0);
    await expect(empty).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect.poll(model.reads).toBe(3);
    expect(model.writes).toEqual([]);
  }finally{complete();}
  await expect(error).toHaveCount(0);
  await expect(refresh).toBeFocused();
  if(width===320){
    await expect(see).toBeVisible();
    await expect(empty).toHaveCount(0);
  }else{
    await expect(empty).toBeVisible();
    await expect(see).toHaveCount(0);
  }
  await expect(page.getByRole("button",{name:/Confirm appointment for/})).toHaveCount(0);
  expect(model.reads()).toBe(3);
  expect(model.writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px a stalled Updates offer refresh times out without losing retry focus`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-11T08:00:00Z")});
  const token="synthetic-retry-offer-session",auth=[],writes=[];
  let release,settle;
  const held=new Promise(resolve=>{release=resolve;});
  const settled=new Promise(resolve=>{settle=resolve;});
  const stale={id:"old-offer",slot_id:"slot",service_id:"service",business:"Synthetic Clinic",service:"Consultation",
    starts_at:"2026-12-11T11:00:00Z",expires_at:"2026-12-11T10:00:00Z",timezone:"Asia/Kolkata",status:"offered",version:1};
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{access_token:token,user_id:"sample-user",expires_at:"2026-12-13T10:00:00Z"}});
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:501});}
    if(path.endsWith("/appointment-waitlist/offers")){
      auth.push(req.headers().authorization);
      if(auth.length===1)return route.fulfill({status:503,json:{}});
      if(auth.length===2){await held;return route.fulfill({json:{items:[stale]}}).catch(()=>{}).finally(settle);}
      return route.fulfill({json:{items:[]}});
    }
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile",exact:true}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("offers@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"Notifications",exact:true}).press("Enter");
    const failed=page.getByRole("alert").filter({hasText:"Could not refresh your appointment offers."});
    const retry=page.getByRole("button",{name:"Refresh appointment offers",exact:true});
    const checking=page.getByText("Checking appointment offers…",{exact:true});
    await expect(failed).toBeVisible();
    await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
    await expect(retry.getByText("Refresh appointment offers",{exact:true})).toHaveCSS("font-size","26px");
    await retry.press("Enter");
    await expect(checking).toBeVisible();
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(()=>auth.length).toBe(2);
    await page.clock.fastForward(8_100);
    await expect(checking).toHaveCount(0);
    await expect(failed).toBeVisible();
    await expect(retry).toBeFocused();
    expect(auth).toHaveLength(2);
    await page.keyboard.press("Enter");
    await expect(page.getByText("No active appointment offers.",{exact:true})).toBeVisible();
    await expect(retry).toBeFocused();
    release();
    await settled;
    await expect(page.getByRole("button",{name:"See appointment offers",exact:true})).toHaveCount(0);
    expect(auth).toEqual(Array(3).fill("Bearer "+token));
    expect(writes).toEqual([]);
  }finally{release();}
});

for(const width of [320,390])test(`${width}px Updates recovers keyboard focus when its last offer expires`,async({page})=>{
  await page.setViewportSize({width,height:790});
  const model=await setup(page,{expiresIn:12000});
  const updates=page.getByRole("tab",{name:"Notifications",exact:true});
  await updates.press("Enter");
  const see=page.getByRole("button",{name:"See appointment offers",exact:true});
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await see.focus();
  await expect(see).toBeFocused();
  const reads=model.reads();
  await page.clock.fastForward(13_000);
  await expect(see).toHaveCount(0);
  const refresh=page.getByRole("button",{name:"Refresh appointment offers",exact:true});
  await expect(refresh).toBeFocused();
  await expect(refresh).toBeInViewport();
  await expect(refresh.getByText("Refresh appointment offers",{exact:true})).toHaveCSS("font-size","26px");
  await expect(page.getByText("The last active offer expired. Refresh to check for new offers.",{exact:true})).toBeVisible();
  expect(model.reads()).toBe(reads);
  if(width===390){
    await page.clock.fastForward(8_000);
    await expect.poll(()=>model.reads()).toBe(reads+1);
    await expect(page.getByText("No active appointment offers.",{exact:true})).toBeVisible();
    await expect(refresh).toBeFocused();
  }
  const beforeRefresh=model.reads();
  await page.keyboard.press("Enter");
  await expect.poll(()=>model.reads()).toBe(beforeRefresh+1);
  await expect(page.getByText("No active appointment offers.",{exact:true})).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(model.writes).toEqual([]);
});
