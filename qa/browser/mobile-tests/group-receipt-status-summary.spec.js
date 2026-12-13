import {expect,test} from "@playwright/test";

const groupId="sample-group";
const date="2026-12-12";
const members=[0,1].map(index=>({
  id:"member-"+index,version:3,status:"confirmed",source:"self",risk:"none",deadline:null,
  ahead:null,token_number:32+index,slot:{
    id:"fixture-slot-"+index,tenant_id:"fixture-clinic",service_id:"sample-service",allocation:"appointment",
    starts_at:date+"T0"+(8+index)+":00:00Z",ends_at:date+"T0"+(8+index)+":30:00Z",
    estimated_finish:date+"T0"+(8+index)+":30:00Z",upper_finish:date+"T0"+(8+index)+":30:00Z",
    service:"Synthetic visit",business:"Synthetic Family Clinic",professional:"Sample practitioner",timezone:"Asia/Kolkata",
  },
}));
const mixed={id:groupId,items:[members[0],{...members[1],status:"cancelled"}],
  estimated_finish:members[1].slot.estimated_finish,upper_finish:members[1].slot.upper_finish,deadline:null,risk:"none"};
for(const width of [320,390])test(`group receipt reports distinct visit states at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2026-12-11T08:00:00Z"));
  const writes=[];
  let receiptReads=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"synthetic-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{access_token:"synthetic-session",user_id:"synthetic-customer",expires_at:"2026-12-13T10:00:00Z"}});
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/schedule/booking-groups")){
      receiptReads++;
      return route.fulfill({json:[mixed]});
    }
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:mixed.items});
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("group-status@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).click();
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const button=page.getByRole("button",{name:/View receipt for Synthetic Family Clinic/});
  const summary=page.getByText("1 confirmed · 1 cancelled",{exact:true});
  await expect(summary).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded","false");
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  if(width===390)await button.locator("..").screenshot({path:info.outputPath("synthetic-mixed-group-summary.png"),animations:"disabled"});
  await button.focus();
  await page.keyboard.press("Enter");
  const close=page.getByRole("button",{name:/Hide receipt for Synthetic Family Clinic/});
  await expect(close).toBeFocused();
  await expect(page.getByText("WF-0032 · confirmed",{exact:true})).toBeVisible();
  await expect(page.getByText("WF-0033 · cancelled",{exact:true})).toBeVisible();
  const lowerClose=page.getByRole("button",{name:"Close receipt details",exact:true});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await expect(lowerClose).toBeVisible();
  await expect(lowerClose.getByText("Close receipt details",{exact:true})).toHaveCSS("font-size","26px");
  const lowerBounds=await lowerClose.boundingBox();
  const lastMemberBounds=await page.getByText("WF-0033 · cancelled",{exact:true}).boundingBox();
  expect(lowerBounds.y).toBeGreaterThanOrEqual(lastMemberBounds.y+lastMemberBounds.height);
  expect(lowerBounds.height).toBeGreaterThanOrEqual(44);
  const reads=receiptReads;
  await lowerClose.press("Enter");
  await expect(button).toBeFocused();
  await expect(button).toBeInViewport();
  await expect(button).toHaveAttribute("aria-expanded","false");
  await expect(page.getByText("WF-0033 · cancelled",{exact:true})).toHaveCount(0);
  await expect(summary).toBeVisible();
  expect(receiptReads).toBe(reads);
  expect(writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px group receipt does not resume stale review or apply a blurred read`,async({page})=>{
  await page.setViewportSize({width,height:810});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2026-12-11T08:00:00Z"));
  const business="SyntheticFamilyCareReceiptBusinessWithALongUnbrokenName";
  const allConfirmed={...mixed,items:members.map(row=>({...row,slot:{...row.slot,business}}))};
  const revised={...allConfirmed,items:allConfirmed.items.map(row=>({...row,version:4,status:"cancelled"}))};
  let releaseLate,releaseCurrent;
  const late=new Promise(resolve=>{releaseLate=resolve;});
  const current=new Promise(resolve=>{releaseCurrent=resolve;});
  let reads=0,aborted=0;
  const writes=[];
  page.on("requestfailed",req=>{
    if(new URL(req.url()).pathname.endsWith("/schedule/booking-groups"))aborted++;
  });
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"synthetic-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{access_token:"synthetic-session",user_id:"synthetic-customer",expires_at:"2026-12-13T10:00:00Z"}});
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/schedule/booking-groups")){
      const n=++reads;
      if(n===2)await late;
      if(n===3)await current;
      return route.fulfill({json:[n<3?allConfirmed:revised]}).catch(()=>undefined);
    }
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:allConfirmed.items});
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile"}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("group-resume@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    const token=page.getByRole("tab",{name:"My Token",exact:true}),home=page.getByRole("tab",{name:"Home",exact:true});
    await token.press("Enter");
    await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
    const view=page.getByRole("button",{name:new RegExp("View receipt for "+business)});
    await expect(view).toBeVisible();
    await view.scrollIntoViewIfNeeded();
    const box=await view.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    expect(await view.evaluate(node=>{
      const r=node.getBoundingClientRect(), range=document.createRange();range.selectNodeContents(node);
      return [...range.getClientRects()].every(x=>x.left>=r.left-1&&x.right<=r.right+1);
    })).toBe(true);
    await view.press("Enter");
    await page.getByRole("button",{name:"Cancel entire group",exact:true}).press("Enter");
    const confirm=page.getByRole("button",{name:"Confirm group cancellation",exact:true});
    await expect(confirm).toBeVisible();
    await home.press("Enter");
    await expect(page.getByRole("heading",{name:"Group receipts",exact:true})).toHaveCount(0);
    expect(reads).toBe(1);

    await token.press("Enter");
    const loading=page.getByText("Loading private group receipts…",{exact:true});
    await expect(loading).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(view).toHaveCount(0);
    await expect.poll(()=>reads).toBe(2);
    await home.press("Enter");
    await expect.poll(()=>aborted).toBe(1);
    releaseLate();
    await expect(loading).toHaveCount(0);

    await token.press("Enter");
    await expect(loading).toBeVisible();
    await expect.poll(()=>reads).toBe(3);
    await expect(token).toBeFocused();
    releaseCurrent();
    await expect(page.getByText("2 cancelled",{exact:true})).toBeVisible();
    await expect(view).toHaveAttribute("aria-expanded","false");
    await expect(confirm).toHaveCount(0);
    await expect(token).toBeFocused();
    expect(writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }finally{releaseLate();releaseCurrent();}
});

for(const width of [320,390])test(`${width}px a stalled private group receipt read has explicit keyboard recovery`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-11T08:00:00Z")});
  const writes=[],auth=[];
  let releaseLate,releaseRetry,settleLate;
  const lateSettled=new Promise(resolve=>{settleLate=resolve;});
  const late=new Promise(resolve=>{releaseLate=resolve;});
  const pending=new Promise(resolve=>{releaseRetry=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"synthetic-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{access_token:"synthetic-session",user_id:"synthetic-customer",expires_at:"2026-12-13T10:00:00Z"}});
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:501});}
    if(path.endsWith("/schedule/booking-groups")){
      auth.push(req.headers().authorization);
      if(auth.length===1){await late;return route.fulfill({json:[mixed]}).catch(()=>{}).finally(settleLate);}
      if(auth.length===2)await pending;
      return route.fulfill({json:[]});
    }
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile",exact:true}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("groups@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
    await expect(page.getByText("Loading private group receipts…",{exact:true})).toBeVisible();
    await expect.poll(()=>auth.length).toBe(1);
    await page.clock.fastForward(12_100);
    const retry=page.getByRole("button",{name:"Retry group receipts",exact:true});
    await expect(retry).toBeVisible();
    await expect(page.getByRole("alert").filter({hasText:"Could not refresh private group receipts."})).toBeVisible();
    await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
    await expect(retry.getByText("Retry group receipts",{exact:true})).toHaveCSS("font-size","26px");
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await retry.press("Enter");
    await expect(retry).toHaveAttribute("aria-busy","true");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(()=>auth.length).toBe(2);
    releaseRetry();
    await expect(page.getByText("No group receipts to show.",{exact:true})).toBeVisible();
    await expect(page.getByRole("button",{name:"Refresh group receipts",exact:true})).toBeFocused();
    releaseLate();
    await lateSettled;
    await expect(page.getByRole("button",{name:/View receipt for Synthetic Family Clinic/})).toHaveCount(0);
    expect(auth).toEqual(["Bearer synthetic-session","Bearer synthetic-session"]);
    expect(writes).toEqual([]);
  }finally{releaseLate();releaseRetry();}
});
