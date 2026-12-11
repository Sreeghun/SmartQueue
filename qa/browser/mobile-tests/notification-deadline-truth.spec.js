import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const service="Consultation with detailed preventative care and specialist treatment planning";
const session={access_token:"synthetic-deadline-updates-token",user_id:"fixture-account",expires_at:"2026-12-11T10:00:00Z"};
const slot={id:"test-slot",tenant_id:"sample-studio",business:"Synthetic Community Wellness Centre",
  service,professional:"Sample stylist",service_id:"sample-service",timezone:"UTC",allocation:"appointment",
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,
  category:"salon",specialty:"Styling",duration_min:30,buffer_min:0,available:true,published:true};
const warning={id:"risk-visit",token_number:2,status:"confirmed",version:1,source:"self",risk:"at_risk",
  deadline:"2026-12-12T10:12:00Z",ahead:null,slot};
const stable={...warning,id:"ordinary-visit",token_number:1,risk:"none",deadline:null,
  slot:{...slot,id:"ordinary-slot",service:"Another test booking"}};

async function setup(page,width,respond){
  await page.setViewportSize({width,height:760});
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  let reads=0;
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:session});
    if(path==="/api/v1/auth/logout")return route.fulfill({status:204});
    if(req.method()!=="GET")writes.push(path);
    if(path==="/api/v1/schedule/bookings"){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      return route.fulfill(await respond(++reads));
    }
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-test@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Notifications"}).click();
  return {reads:()=>reads,writes};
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

test("320px Updates hides stale deadline warnings and keeps enlarged retry reachable with keyboard",async({page})=>{
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,320,n=>n===1?{json:[stable,warning]}:n===2?{status:503,json:{}}:held);
  await expect(page.getByText("Deadline may be at risk",{exact:true})).toBeVisible();
  await page.clock.fastForward(20_000);
  try{
    await expect.poll(fixture.reads).toBe(2);
    await expect(page.getByText("Deadline may be at risk",{exact:true})).toHaveCount(0);
    await expect(page.getByText(service+" · "+slot.business,{exact:true})).toHaveCount(0);
    await expect(page.getByText("No active deadline warnings.",{exact:true})).toHaveCount(0);
    await expect(page.getByRole("alert").filter({hasText:"Could not check deadline warnings."})).toBeVisible();
    const refresh=page.getByRole("button",{name:"Check deadline warnings",exact:true});
    await page.addStyleTag({content:'[aria-label="Check deadline warnings"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
    await expect(refresh.locator("[dir]").first()).toHaveCSS("font-size","26px");
    await reachable(refresh,320);
    await refresh.focus();await page.keyboard.press("Enter");
    await expect.poll(fixture.reads).toBe(3);
    await expect(refresh).toHaveAttribute("aria-busy","true");
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Enter");
    expect(fixture.reads()).toBe(3);
    expect(fixture.writes).toEqual([]);
  }finally{release({json:[]});}
  await expect(page.getByText("No active deadline warnings.",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Check deadline warnings",exact:true})).toBeFocused();
});

test("390px Updates distinguishes a missing estimate and signs out without retaining deadline data",async({page})=>{
  const noEstimate={...warning,slot:{...slot,estimated_finish:null,upper_finish:null}};
  const fixture=await setup(page,390,()=>({json:[stable,noEstimate]}));
  await expect(page.getByText("Deadline may be at risk",{exact:true})).toBeVisible();
  await expect(page.getByText("Estimated finish unavailable",{exact:true})).toBeVisible();
  await expect(page.getByText(/1970/)).toHaveCount(0);
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("button",{name:"Sign out",exact:true}).click();
  await expect(page.getByRole("button",{name:"Request code",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Notifications"}).click();
  await expect(page.getByText("Sign in to check deadline warnings.",{exact:true})).toBeVisible();
  await expect(page.getByText("Deadline may be at risk",{exact:true})).toHaveCount(0);
  await expect(page.getByText(service+" · "+slot.business,{exact:true})).toHaveCount(0);
  expect(fixture.writes).toEqual([]);
});

for(const width of [320,390]){
  test(`${width}px deadline warning opens only the matching appointment, without writes`,async({page},info)=>{
    await page.emulateMedia({reducedMotion:"reduce"});
    const fixture=await setup(page,width,()=>({json:[stable,warning]}));
    const action=page.getByRole("button",{name:"View appointment WF-0002",exact:true});
    await expect(action).toBeVisible();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    await action.evaluate(node=>node.scrollIntoView({block:"center"}));
    expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-updates-view-appointment.png"),animations:"disabled"});
    await action.focus();
    await page.keyboard.press("Enter");
    const exact=page.getByRole("heading",{name:service,exact:true});
    await expect(exact).toBeFocused();
    await expect(exact).toBeInViewport();
    await expect(page.getByRole("heading",{name:stable.slot.service,exact:true})).not.toBeFocused();
    await expect(page.getByText("Cancel this visit?",{exact:true})).toHaveCount(0);
    expect(fixture.writes).toEqual([]);

    await page.getByRole("tab",{name:"Notifications"}).click();
    await page.getByRole("tab",{name:"My Token"}).click();
    // A later normal tab visit must not replay the previous jump.
    await expect(exact).not.toBeFocused();
    expect(fixture.writes).toEqual([]);
  });
}
