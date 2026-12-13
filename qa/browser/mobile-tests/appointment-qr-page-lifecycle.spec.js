import {expect,test} from "@playwright/test";

const booking={id:"sample-advance",token_number:11,source:"self",status:"confirmed",version:1,deadline:null,risk:"none",ahead:null,
  slot:{id:"advance-slot",tenant_id:"sample-tenant",allocation:"appointment",starts_at:"2026-12-12T08:00:00Z",
    ends_at:"2026-12-12T08:30:00Z",estimated_finish:"2026-12-12T08:30:00Z",upper_finish:"2026-12-12T08:30:00Z",
    service:"Synthetic clinic consultation",business:"Synthetic Community Clinic",professional:"Sample practitioner",timezone:"UTC"}};
const session={access_token:"synthetic-qr-test-token",user_id:"fixture-customer",expires_at:"2026-12-11T10:00:00Z"};
const credential={code:"Appointment "+"A".repeat(43),valid_from:"2026-12-12T00:00:00Z",expires_at:"2026-12-13T00:00:00Z"};
test.use({hasTouch:true,reducedMotion:"reduce"});

async function setup(page,width){
  await page.setViewportSize({width,height:760});
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  let release,finishLate;
  const held=new Promise(resolve=>{release=resolve;});
  const late=new Promise(resolve=>{finishLate=resolve;});
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:[booking]});
    if(path==="/api/v1/schedule/bookings/"+booking.id+"/check-in-code"){
      writes.push({method:req.method(),bearer:req.headers().authorization,query:url.search});
      if(writes.length===1){
        await held;
        try{await route.fulfill({json:credential});}
        catch{/* Aborting fetch may cause the synthetic delayed route to close. */}
        finally{finishLate();}
        return;
      }
      return route.fulfill({json:credential});
    }
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("qr-test@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).click();
  return {writes,release,late};
}
async function reachable(control,width){
  await control.evaluate(node=>node.scrollIntoView({block:"center"}));
  const box=await control.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(await control.evaluate(node=>{
    const r=node.getBoundingClientRect(),range=document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].every(b=>b.left>=r.left-1&&b.right<=r.right+1)&&
      node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })).toBe(true);
}

for(const width of [320,390]){
  test(`${width}px history restoration never restores a displayed or in-flight private QR`,async({page},info)=>{
    const fixture=await setup(page,width);
    const request=page.getByRole("button",{name:"Get QR for appointment day",exact:true});
    const hide=page.getByRole("button",{name:"Hide check-in QR",exact:true});
    const code=page.getByLabel("Appointment check-in QR code",{exact:true});
    const event=type=>page.evaluate(kind=>window.dispatchEvent(new PageTransitionEvent(kind,{persisted:true})),type);
    await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
    const guidance=page.getByText("Reception scans your appointment QR.",{exact:false});
    await expect(guidance).toContainText("If you can’t show the code, ask reception for help.");
    await guidance.evaluate(node=>{node.style.fontSize="26px";node.style.lineHeight="1.4";});
    await expect(guidance).toHaveCSS("font-size","26px");
    await reachable(request,width);
    const instructions=await guidance.boundingBox(),button=await request.boundingBox();
    expect(instructions.x).toBeGreaterThanOrEqual(0);
    expect(instructions.x+instructions.width).toBeLessThanOrEqual(width+1);
    expect(instructions.y+instructions.height).toBeLessThanOrEqual(button.y);
    expect(fixture.writes).toHaveLength(0);
    if(width===390){
      await guidance.scrollIntoViewIfNeeded();
      await page.screenshot({path:info.outputPath("mobile-reception-qr-guidance.png"),animations:"disabled"});
    }
    await request.focus();
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.writes.length).toBe(1);
    try{
      await event("pagehide");
      await expect(request).toBeFocused();
      await page.keyboard.press("Enter");
      expect(fixture.writes).toHaveLength(1);
      await event("pageshow");
    }finally{fixture.release();}
    await fixture.late;
    await expect(code).toHaveCount(0);
    await expect(request).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(code).toBeVisible();
    await expect(page.getByText("Staff will confirm your arrival.",{exact:false})).toBeVisible();
    await expect(page.getByText("A new code replaces this one.",{exact:false})).toBeVisible();
    await expect(guidance).toHaveCount(0);
    await expect(hide).toBeFocused();
    await reachable(hide,width);
    await event("pagehide");
    await event("pageshow");
    await expect(code).toHaveCount(0);
    await expect(page.getByText(credential.code,{exact:true})).toHaveCount(0);
    await expect(request).toBeFocused();
    expect(fixture.writes).toEqual(Array(2).fill({method:"POST",bearer:"Bearer "+session.access_token,query:"?appointment_day=true"}));
  });
}

for(const width of [320,390])test(`${width}px leaving My Token retires a pending QR, then deliberate reveal brings the image into view`,async({page})=>{
  const f=await setup(page,width);
  await page.setViewportSize({width,height:350});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.4!important}'});
  const request=page.getByRole("button",{name:"Get QR for appointment day",exact:true});
  const home=page.getByRole("tab",{name:"Home",exact:true});
  const myToken=page.getByRole("tab",{name:"My Token",exact:true});
  const code=page.getByLabel("Appointment check-in QR code",{exact:true});
  const hide=page.getByRole("button",{name:"Hide check-in QR",exact:true});
  await request.press("Enter");
  await expect.poll(()=>f.writes.length).toBe(1);
  try{
    await home.press("Enter");
    await expect(request).toHaveCount(0);
    await expect(code).toHaveCount(0);
  }finally{f.release();}
  await f.late;
  await myToken.press("Enter");
  await expect(request).toBeVisible();
  await expect(myToken).toBeFocused();
  await expect(code).toHaveCount(0);
  expect(f.writes).toHaveLength(1);

  await reachable(request,width);
  await request.evaluate(node=>node.scrollIntoView({block:"start",behavior:"instant"}));
  await request.press("Enter");
  await expect(code).toBeVisible();
  await expect(hide).toBeFocused();
  const [box,tabs]=await Promise.all([code.boundingBox(),page.getByRole("tablist").boundingBox()]);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.y+box.height).toBeLessThanOrEqual(tabs.y+1);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(f.writes).toHaveLength(2);
  await page.keyboard.press("Enter");
  await expect(code).toHaveCount(0);
  await expect(request).toBeFocused();
  await home.press("Enter");
  await expect(code).toHaveCount(0);
  expect(f.writes).toHaveLength(2);
});

for(const width of [320,390])test(`${width}px browser tab visibility clears an appointment QR and requires deliberate reveal after return`,async({page})=>{
  const fixture=await setup(page,width);
  const show=page.getByRole("button",{name:"Get QR for appointment day",exact:true});
  const code=page.getByLabel("Appointment check-in QR code",{exact:true});
  const hide=page.getByRole("button",{name:"Hide check-in QR",exact:true});
  const setVisibility=visible=>page.evaluate(shown=>{
    Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>shown?"visible":"hidden"});
    Object.defineProperty(document,"hidden",{configurable:true,get:()=>!shown});
    document.dispatchEvent(new Event("visibilitychange"));
  },visible);
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.4!important}'});
  try{
    await show.press("Enter");
    await expect.poll(()=>fixture.writes.length).toBe(1);
    await setVisibility(false);
    await expect(show).toBeFocused();
    await page.keyboard.press("Enter");
    await setVisibility(true);
  }finally{fixture.release();}
  await fixture.late;
  await expect(code).toHaveCount(0);
  expect(fixture.writes).toHaveLength(1);
  await show.press("Enter");
  await expect(code).toBeVisible();
  await expect(hide).toBeFocused();
  await reachable(hide,width);
  await setVisibility(false);
  await expect(code).toHaveCount(0);
  await setVisibility(true);
  await expect(show).toBeFocused();
  await expect(code).toHaveCount(0);
  expect(fixture.writes).toHaveLength(2);
  await show.press("Enter");
  await expect(code).toBeVisible();
  expect(fixture.writes).toHaveLength(3);
});
