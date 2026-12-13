import {expect,test} from "@playwright/test";

const notice="Could not confirm a check-in code. Try again or check in at reception.";
const booking={id:"sample-advance",token_number:11,source:"self",status:"confirmed",version:1,deadline:null,risk:"none",ahead:null,
  slot:{id:"advance-slot",tenant_id:"sample-tenant",allocation:"appointment",starts_at:"2026-12-12T08:00:00Z",
    ends_at:"2026-12-12T08:30:00Z",estimated_finish:"2026-12-12T08:30:00Z",upper_finish:"2026-12-12T08:30:00Z",
    service:"Synthetic clinic consultation",business:"Synthetic Community Clinic",professional:"Sample practitioner",timezone:"UTC"}};
const session={access_token:"synthetic-qr-test-token",user_id:"fixture-customer",expires_at:"2026-12-11T10:00:00Z"};
const credential={code:"Appointment "+"A".repeat(43),valid_from:"2026-12-12T00:00:00Z",expires_at:"2026-12-13T00:00:00Z"};
test.use({hasTouch:true,reducedMotion:"reduce"});

async function setup(page,width,variant="timeout"){
  await page.setViewportSize({width,height:760});
  const sameDay=variant==="today"||variant==="status-changed";
  await page.clock.install({time:new Date(sameDay?"2026-12-12T07:00:00Z":"2026-12-10T10:00:00Z")});
  let release,finishLate;
  const held=new Promise(resolve=>{release=resolve;});
  const late=new Promise(resolve=>{finishLate=resolve;});
  const writes=[];
  let historyReads=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:sameDay?{...session,expires_at:"2026-12-13T10:00:00Z"}:session});
    if(path==="/api/v1/schedule/bookings"){
      historyReads++;
      if(variant==="status-changed"&&writes.length){
        await held;
        return route.fulfill({json:[{...booking,status:"checked_in",version:2}]});
      }
      if(variant==="429-context"||variant==="appointment-context")return route.fulfill({json:[booking,{...booking,id:"other-advance",token_number:12,
        slot:{...booking.slot,id:"other-slot",service:"Independent consultation"}}]});
      return route.fulfill({json:[variant==="today"?{...booking,slot:{...booking.slot,timezone:"Asia/Kolkata"}}:booking]});
    }
    if(path==="/api/v1/schedule/bookings/"+booking.id+"/check-in-code"){
      writes.push({method:req.method(),bearer:req.headers().authorization,query:url.search});
      if(variant==="appointment-context")return route.fulfill({status:501,json:{}});
      if(variant==="status-changed")return route.fulfill({status:409,json:{code:"CHECK_IN_UNAVAILABLE"}});
      if(variant==="429-context")return route.fulfill({status:429,json:{code:"RATE_LIMITED"}});
      if(typeof variant==="number"&&writes.length===1)return route.fulfill({
        status:variant,json:{code:variant===409?"CHECK_IN_UNAVAILABLE":"FIXTURE_PRIVATE_CODE",message:"Fixture diagnostic: internal appointment lookup"},
      });
      if(variant==="today")return route.fulfill({json:{code:credential.code,expires_at:"2026-12-12T07:01:30Z"}});
      if(variant==="wrong-day"&&writes.length===1)return route.fulfill({json:{...credential,
        valid_from:"2026-12-11T00:00:00Z",expires_at:"2026-12-12T00:00:00Z"}});
      if(variant==="timeout"&&writes.length===1){
        await held;
        try{await route.fulfill({json:credential});}
        catch{/* Aborting fetch may cause the synthetic delayed route to close. */}
        finally{finishLate();}
        return;
      }
      return route.fulfill({json:credential});
    }
    if((variant==="429-context"||variant==="appointment-context")&&path==="/api/v1/schedule/bookings/other-advance/check-in-code"){
      writes.push({method:req.method(),bearer:req.headers().authorization,query:url.search});
      return variant==="appointment-context"?route.fulfill({status:501,json:{}}):route.fulfill({json:credential});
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
  return {writes,release,late,historyReads:()=>historyReads};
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
  test(`${width}px My Token recovers an unconfirmed QR request without automatic retry`,async({page})=>{
    const fixture=await setup(page,width);
    const request=page.getByRole("button",{name:"Get QR for appointment day",exact:true});
    const code=page.getByLabel("Appointment check-in QR code",{exact:true});
    await expect(request).toBeVisible();
    await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
    await expect(request.locator("[dir]").first()).toHaveCSS("font-size","26px");
    await reachable(request,width);
    expect(fixture.writes).toEqual([]);
    try{
      await request.focus();
      await page.keyboard.press("Enter");
      await expect.poll(()=>fixture.writes.length).toBe(1);
      const busy=page.getByRole("button",{name:"Generating code…",exact:true});
      await expect(busy).toBeVisible();
      await page.keyboard.press("Enter");
      expect(fixture.writes).toHaveLength(1);
      await page.clock.fastForward(13_000);
      await expect(page.getByText(notice,{exact:true})).toBeVisible();
      await expect(request).toBeFocused();
      await expect(code).toHaveCount(0);
      expect(fixture.writes).toHaveLength(1);
    }finally{fixture.release();}
    await fixture.late;
    await expect(code).toHaveCount(0);
    if(width===320)await page.keyboard.press("Enter");
    else await request.tap();
    await expect(code).toBeVisible();
    expect(fixture.writes).toEqual(Array(2).fill({method:"POST",bearer:"Bearer "+session.access_token,query:"?appointment_day=true"}));
    const hide=page.getByRole("button",{name:"Hide check-in QR",exact:true});
    await reachable(hide,width);
    await hide.tap();
    await expect(code).toHaveCount(0);
    expect(fixture.writes).toHaveLength(2);
  });
}

test("320px My Token refuses a wrong-day advance QR and names the verified window",async({page})=>{
  const fixture=await setup(page,320,"wrong-day");
  const request=page.getByRole("button",{name:"Get QR for appointment day",exact:true});
  const code=page.getByLabel("Appointment check-in QR code",{exact:true});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
  await reachable(request,320);
  await request.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Could not verify this check-in code for your appointment/)).toBeVisible();
  await expect(code).toHaveCount(0);
  await expect(request).toBeFocused();
  expect(fixture.writes).toHaveLength(1);
  await page.keyboard.press("Enter");
  await expect(code).toBeVisible();
  await expect(page.getByText(/Valid from 12 Dec 2026, 12:00 am until 13 Dec 2026, 12:00 am \(UTC\)/i)).toBeVisible();
  await expect(page.getByText(credential.code,{exact:true})).toHaveCount(0);
  expect(fixture.writes).toHaveLength(2);
});

test("390px My Token reports the supplied same-day expiry and hides the QR without another request",async({page})=>{
  const fixture=await setup(page,390,"today");
  const request=page.getByRole("button",{name:"Show check-in QR",exact:true});
  const code=page.getByLabel("Appointment check-in QR code",{exact:true});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
  await reachable(request,390);
  await request.tap();
  await expect(code).toBeVisible();
  await expect(page.getByText(/Expires at 12 Dec 2026, 12:31 pm \(Asia\/Kolkata\)/i)).toBeVisible();
  expect(fixture.writes).toHaveLength(1);
  expect(fixture.writes[0].query).toBe("");
  await page.clock.fastForward(91_000);
  await expect(code).toHaveCount(0);
  await expect(page.getByText(/This code expired/)).toBeVisible();
  expect(fixture.writes).toHaveLength(1);
});

for(const [width,status,copy] of [
  [320,429,"Too many attempts. Wait a moment before trying again, or ask reception for help."],
  [390,429,"Too many attempts. Wait a moment before trying again, or ask reception for help."],
  [390,403,"A check-in code isn’t available. Ask reception for help."],
  [390,404,"A check-in code isn’t available. Ask reception for help."],
  [390,409,"A check-in code isn’t available. Ask reception for help."],
  [320,503,notice],
]){
  test(`${width}px QR recovery keeps diagnostics private after HTTP ${status}`,async({page},info)=>{
    const fixture=await setup(page,width,status);
    const request=page.getByRole("button",{name:"Get QR for appointment day",exact:true});
    const code=page.getByLabel("Appointment check-in QR code",{exact:true});
    await request.focus();
    await page.keyboard.press("Enter");
    const recovery=page.getByText(copy,{exact:true});
    await expect(recovery).toBeVisible();
    if(status!==429)await expect(request).toBeFocused();
    await expect(code).toHaveCount(0);
    await expect(page.getByText(/Fixture diagnostic|FIXTURE_PRIVATE_CODE/)).toHaveCount(0);
    expect(fixture.writes).toHaveLength(1);
    await recovery.evaluate(node=>{node.style.fontSize="26px";node.style.lineHeight="1.4";});
    await reachable(request,width);
    const bounds=await recovery.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+1);
    if(status===429){
      await page.screenshot({path:info.outputPath("mobile-qr-recovery.png"),animations:"disabled"});
      await expect(request).toHaveAttribute("aria-disabled","true");
      await page.keyboard.press("Enter");
      expect(fixture.writes).toHaveLength(1);
      await page.clock.fastForward(20_000);
      await expect(request).toHaveAttribute("aria-disabled","true");
      await expect(code).toHaveCount(0);
      await page.clock.fastForward(11_000);
      await expect(request).toBeEnabled();
      await expect(page.getByText(/You can try requesting a check-in code again/)).toBeVisible();
      await expect(request).toBeFocused();
      expect(fixture.writes).toHaveLength(1);
    }
    if(width===390&&status===429)await request.tap();
    else await page.keyboard.press("Enter");
    await expect(code).toBeVisible();
    expect(fixture.writes).toHaveLength(2);
  });
}

for(const width of [320,390])test(`Refresh appointment status after unavailable QR is read-only at ${width}px`,async({page})=>{
  const fixture=await setup(page,width,"status-changed");
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
  const issue=page.getByRole("button",{name:"Show check-in QR",exact:true});
  const refresh=page.getByRole("button",{name:"Refresh appointment status",exact:true});
  const code=page.getByLabel("Appointment check-in QR code",{exact:true});
  const checked=page.getByText("Reception has checked you in. Wait for staff to call you.",{exact:true});
  try{
    await issue.press("Enter");
    await expect(page.getByText("A check-in code isn’t available. Ask reception for help.",{exact:true})).toBeVisible();
    await expect(refresh).toBeVisible();
    await expect(checked).toHaveCount(0);
    expect(fixture.historyReads()).toBe(1);
    await reachable(refresh,width);
    await refresh.press("Enter");
    const loading=page.getByRole("button",{name:"Refreshing appointments…",exact:true});
    await expect(loading).toBeFocused();
    await expect(loading).toHaveAttribute("aria-busy","true");
    await expect(checked).toHaveCount(0);
    await expect(issue).toHaveCount(0);
    await expect(code).toHaveCount(0);
    await expect.poll(fixture.historyReads).toBe(2);
    expect(fixture.writes).toHaveLength(1);
    fixture.release();
    await expect(checked).toBeVisible();
    await expect(page.getByRole("button",{name:"Refresh appointments",exact:true})).toBeFocused();
    await expect(issue).toHaveCount(0);
    await expect(refresh).toHaveCount(0);
    expect(fixture.writes).toHaveLength(1);
  }finally{fixture.release();}
});


test("QR retry pause belongs to its appointment and does not block another card",async({page})=>{
  const f=await setup(page,390,"429-context");
  const card=service=>page.getByRole("heading",{name:service,exact:true}).locator("..");
  const original=card(booking.slot.service).getByRole("button",{name:"Get QR for appointment day",exact:true});
  const unrelated=card("Independent consultation").getByRole("button",{name:"Get QR for appointment day",exact:true});
  await original.press("Enter");
  await expect(original).toHaveAttribute("aria-disabled","true");
  await expect(unrelated).toBeEnabled();
  await unrelated.press("Enter");
  await expect(card("Independent consultation").getByLabel("Appointment check-in QR code")).toBeVisible();
  await expect(card(booking.slot.service).getByLabel("Appointment check-in QR code")).toHaveCount(0);
  expect(f.writes).toHaveLength(2);
});

for(const width of [320,390])test(`${width}px QR disclosure names its own appointment reference before any request`,async({page})=>{
  const model=await setup(page,width,"appointment-context");
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const requestButtons=page.getByRole("button",{name:"Get QR for appointment day",exact:true});
  const first=page.getByRole("heading",{name:"Synthetic clinic consultation",exact:true}).locator("..")
    .getByRole("button",{name:"Get QR for appointment day",exact:true});
  const second=page.getByRole("heading",{name:"Independent consultation",exact:true}).locator("..")
    .getByRole("button",{name:"Get QR for appointment day",exact:true});
  await expect(requestButtons).toHaveCount(2);
  await expect(first).toHaveAccessibleDescription("WF-0011");
  await expect(second).toHaveAccessibleDescription("WF-0012");
  await expect(second.locator("[dir]").first()).toHaveCSS("font-size","26px");
  await second.focus();
  await expect(second).toBeFocused();
  await expect(second).toBeInViewport();
  expect((await second.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("img",{name:"Appointment check-in QR code",exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(model.writes).toEqual([]);
});
