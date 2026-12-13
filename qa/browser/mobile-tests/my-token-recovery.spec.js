import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const booking={id:"private-visit",token_number:1,status:"confirmed",version:1,source:"self",risk:"none",deadline:null,ahead:null,
  slot:{id:"private-slot",tenant_id:"sample-studio",business:"Recovery Studio",service:"Synthetic private visit",
    professional:"Sample stylist",service_id:"sample-service",timezone:"UTC",allocation:"appointment",
    starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,
    category:"salon",specialty:"Styling",duration_min:30,buffer_min:0,available:true,published:true}};
const publicSlot={...booking.slot,id:"public-availability",tenant_id:"discovery-studio",business:"Independent Explore Studio"};
const session={access_token:"mobile-fixture-one",user_id:"mobile-user-one",expires_at:"2026-12-11T10:00:00Z"};
const second={...session,access_token:"mobile-fixture-two",user_id:"mobile-user-two"};
const path="/api/v1/schedule/bookings";
const history=page=>page.getByRole("button",{name:"Refresh appointments",exact:true}).locator("..");

async function setup(page,respond,mutate,logout=()=>({json:{status:"signed_out"}})){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const writes=[],reads=[],logoutCalls=[];
  let login=0,catalogReads=0;
  await page.route("**/api/v1/**",async route=>{
    const request=route.request(),url=new URL(request.url()),endpoint=url.pathname;
    if(endpoint==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(endpoint==="/api/v1/auth/verify-otp")return route.fulfill({json:++login===1?session:second});
    if(endpoint==="/api/v1/auth/logout"){
      logoutCalls.push({method:request.method(),auth:request.headers().authorization});
      return route.fulfill(await logout(logoutCalls.length));
    }
    if(request.method()!=="GET"){
      writes.push(endpoint);
      if(mutate&&endpoint===path+"/"+booking.id)return route.fulfill(await mutate(request));
    }
    if(endpoint===path){
      const auth=request.headers().authorization;
      expect(["Bearer "+session.access_token,"Bearer "+second.access_token]).toContain(auth);
      reads.push(auth);
      return route.fulfill(await respond(reads.length,auth));
    }
    if(endpoint.endsWith("/schedule/catalog")){catalogReads++;return route.fulfill({json:[publicSlot]});}
    if(endpoint.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  return {writes,reads,logoutCalls,catalogReads:()=>catalogReads};
}

async function signIn(page){
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-user@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token"}).click();
}

test.use({reducedMotion:"reduce"});

test("320px My Token keeps failed history read-only and focused refresh doesn't disturb Explore",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:[booking]}:n===2?{json:[{...booking,slot:{...booking.slot,service:{malformed:true}}}]}:
    n===3?pending:{json:[]});
  await signIn(page);
  await expect(page.getByRole("button",{name:"Cancel booking",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Get QR for appointment day",exact:true})).toBeVisible();
  await page.clock.fastForward(20_000);
  const failure=page.getByRole("alert").filter({hasText:"Last loaded visits are read-only."});
  await expect(failure).toBeVisible();
  await expect(history(page).getByText(booking.slot.service,{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:/Cancel booking|Get QR|Change appointment time/})).toHaveCount(0);
  await expect(page.getByText("No appointments booked yet.",{exact:true})).toHaveCount(0);
  await page.getByRole("tab",{name:"Explore"}).click();
  await expect(page.getByRole("button",{name:"Explore availability",exact:true}).locator("..").getByText(publicSlot.business,{exact:true})).toBeVisible();
  await expect(page.getByText(/Connection:.*Appointment history/)).toHaveCount(0);
  await page.getByRole("tab",{name:"My Token"}).click();

  const refresh=page.getByRole("button",{name:"Refresh appointments",exact:true});
  await refresh.focus();
  expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await refresh.evaluate(node=>node.scrollIntoView({block:"start"}));
  await page.screenshot({path:info.outputPath("winterfell-my-token-history-recovery.png"),animations:"disabled"});
  const catalogBefore=fixture.catalogReads();
  try{
    await page.keyboard.press("Enter");
    const checking=page.getByRole("button",{name:"Refreshing appointments…"});
    await expect(checking).toBeFocused();
    await expect(checking).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(3);
    await expect(page.getByRole("button",{name:"Cancel booking",exact:true})).toHaveCount(0);
  }finally{release({status:503,json:{message:"Synthetic read failure"}});}
  await expect(failure).toBeVisible();
  await expect(refresh).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByText("No appointments booked yet.",{exact:true})).toBeVisible();
  await expect(refresh).toBeFocused();
  expect(fixture.catalogReads()).toBe(catalogBefore);
  expect(fixture.writes).toEqual([]);
});

test("signing out cancels older history and second account cannot see the first account's appointment",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,(n,auth)=>auth.endsWith(second.access_token)?{json:[]} : n===1?{json:[booking]}:pending);
  await signIn(page);
  await expect(history(page).getByText(booking.slot.service,{exact:true})).toBeVisible();
  try{
    await page.clock.fastForward(20_000);
    await expect.poll(()=>fixture.reads.length).toBe(2);
    const aborted=page.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname===path});
    await page.getByRole("tab",{name:"Profile"}).click();
    await page.getByRole("button",{name:"Sign out",exact:true}).click();
    await aborted;
    await signIn(page);
    await expect(page.getByText("No appointments booked yet.",{exact:true})).toBeVisible();
  }finally{release({json:[booking]});}
  await expect(page.getByText(booking.slot.service,{exact:true})).toHaveCount(0);
  expect(fixture.reads).toEqual(["Bearer "+session.access_token,"Bearer "+session.access_token,"Bearer "+second.access_token]);
  expect(fixture.writes).toEqual([]);
});

for(const width of [320,390])test("My Token pauses stale actions during verification and keeps single-cancel review safe at "+width,async({page})=>{
  await page.setViewportSize({width,height:810});
  let settleHistory,settleCancel;
  const historyPending=new Promise(resolve=>{settleHistory=resolve;});
  const cancellationPending=new Promise(resolve=>{settleCancel=resolve;});
  const fixture=await setup(page,n=>n===2?historyPending:{json:[booking]},req=>{
    expect(req.method()).toBe("PATCH");
    expect(req.postDataJSON()).toEqual({action:"cancel",expected_version:booking.version});
    return cancellationPending;
  });
  await signIn(page);
  const cancel=page.getByRole("button",{name:"Cancel booking",exact:true});
  const refresh=page.getByRole("button",{name:"Refresh appointments",exact:true});
  const keep=page.getByRole("button",{name:"Keep appointment",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm cancellation",exact:true});
  await expect(cancel).toBeVisible();
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await refresh.focus();
  try{
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button",{name:"Refreshing appointments…",exact:true})).toBeFocused();
    await expect(cancel).toHaveCount(0);
    await expect(page.getByRole("button",{name:/Get QR|Change appointment time/})).toHaveCount(0);
    await expect(page.getByText(/^Original appointment /)).toBeVisible();
    expect(fixture.writes).toEqual([]);
  }finally{settleHistory({status:503,json:{}});}
  await expect(page.getByText(/Last loaded visits are read-only/)).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await expect(refresh).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cancel).toBeVisible();
  await cancel.focus();
  await page.keyboard.press("Enter");
  await expect(keep).toBeFocused();
  const box=await confirm.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  await page.keyboard.press("Enter");
  await expect(cancel).toBeFocused();
  expect(fixture.writes).toEqual([]);
  await page.keyboard.press("Enter");
  await confirm.focus();
  try{
    await page.keyboard.press("Enter");
    const busy=page.getByRole("button",{name:"Cancelling…",exact:true});
    await expect(busy).toBeFocused();
    await expect(busy).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.writes.length).toBe(1);
  }finally{settleCancel({status:503,json:{}});}
  await expect(page.getByText(/Could not verify the cancellation/)).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(confirm).toHaveCount(0);
  await expect(cancel).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(cancel).toBeEnabled();
  expect(fixture.writes).toEqual([path+"/"+booking.id]);
});

test("verified empty appointments give customers a direct way to browse",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  const fixture=await setup(page,n=>n===1?{status:503,json:{message:"Synthetic read failure"}}:{json:[]});
  const browse=page.getByRole("button",{name:"Find an appointment",exact:true});
  await page.getByRole("tab",{name:"My Token"}).click();
  await expect(browse).toHaveCount(0);
  await signIn(page);
  await expect(page.getByRole("alert").filter({hasText:"Could not refresh appointments."})).toBeVisible();
  await expect(browse).toHaveCount(0);
  await page.getByRole("button",{name:"Refresh appointments",exact:true}).click();
  await expect(browse).toBeVisible();
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  expect((await browse.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({path:info.outputPath("winterfell-empty-appointments.png"),animations:"disabled"});
  await browse.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab",{name:"Explore"})).toHaveAttribute("aria-selected","true");
  await expect(page.getByRole("button",{name:"Explore availability",exact:true}).locator("..").getByText(publicSlot.business,{exact:true})).toBeVisible();
  expect(fixture.writes).toEqual([]);
});

for(const [width,moveFocus] of [[320,false],[390,false],[390,true]]){
  test(`Verified cancellation ${moveFocus?"does not steal focus":"receives keyboard focus"} at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:790});
    let resolveCancellation, cancelled=false;
    const completion=new Promise(resolve=>{resolveCancellation=resolve;});
    const receipt={...booking,status:"cancelled",version:2};
    const fixture=await setup(page,()=>({json:[cancelled?receipt:booking]}),async()=>{
      await completion;
      cancelled=true;
      return {json:receipt};
    });
    try{
      await signIn(page);
      await page.addStyleTag({content:"html{zoom:1.25}"});
      await page.getByRole("button",{name:"Cancel booking",exact:true}).press("Enter");
      await expect(page.getByRole("button",{name:"Keep appointment",exact:true})).toBeFocused();
      await page.getByRole("button",{name:"Confirm cancellation",exact:true}).press("Enter");
      await expect.poll(()=>fixture.writes).toEqual([path+"/"+booking.id]);
      const tab=page.getByRole("tab",{name:"My Token",exact:true});
      if(moveFocus)await tab.focus();
      resolveCancellation();
      const notice=page.getByText(/Appointment .* cancelled\./);
      await expect(notice).toBeVisible();
      if(moveFocus){
        await expect(tab).toBeFocused();
        await expect(notice).not.toBeFocused();
      }else{
        await expect(notice).toBeFocused();
        await expect(notice).toBeInViewport();
        const box=await notice.boundingBox(), bar=await page.getByRole("tablist").boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x+box.width).toBeLessThanOrEqual(width+1);
        expect(box.y+box.height).toBeLessThanOrEqual(bar.y+1);
      }
      expect(fixture.writes).toEqual([path+"/"+booking.id]);
    }finally{
      resolveCancellation();
      await page.unrouteAll({behavior:"wait"});
    }
  });
}


for(const width of [320,390])test(`${width}px local sign-out hides private data even when the server receipt is not verified`,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release;
  const first=new Promise(resolve=>{release=resolve;});
  const f=await setup(page,(_n,auth)=>({json:auth.endsWith(session.access_token)?[booking]:[]}),undefined,
    attempt=>attempt===1?first:width===320?{json:{status:"signed_out"}}:{status:401,json:{code:"INVALID_SESSION"}});
  await signIn(page);
  await expect(history(page).getByText(booking.slot.service,{exact:true})).toBeVisible();
  const profile=page.getByRole("tab",{name:"Profile",exact:true});
  await profile.click();
  await page.addStyleTag({content:'[role="button"] > [dir], [aria-live] [dir]{font-size:25px!important;line-height:1.35!important}'});
  const signOut=page.getByRole("button",{name:"Sign out",exact:true});
  const unverified=page.getByText("Signed out locally; server session revocation could not be confirmed.",{exact:true}).filter({visible:true});
  const box=await signOut.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  try{
    await signOut.press("Enter");
    await expect(page.getByRole("button",{name:"Request code",exact:true})).toBeVisible();
    await expect.poll(()=>f.logoutCalls.length).toBe(1);
    await page.getByRole("tab",{name:"My Token"}).click();
    await expect(page.getByText(booking.slot.service,{exact:true})).toHaveCount(0);
    await profile.click();
  }finally{
    release(width===320?{json:{status:"pending"}}:{status:401,json:{code:"UPSTREAM_UNAUTHORIZED"}});
  }
  await expect(unverified.first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(f.logoutCalls).toEqual([{method:"POST",auth:"Bearer "+session.access_token}]);

  await signIn(page);
  await profile.click();
  await expect(unverified).toHaveCount(0);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/v1/auth/logout");
  await signOut.press("Enter");
  await (await response).finished();
  await expect(page.getByRole("button",{name:"Request code",exact:true})).toBeVisible();
  await expect(unverified).toHaveCount(0);
  expect(f.logoutCalls).toEqual([
    {method:"POST",auth:"Bearer "+session.access_token},
    {method:"POST",auth:"Bearer "+second.access_token},
  ]);
});

for(const width of [320,390])test(`${width}px verified past-only history offers a read-only next step without losing filters`,async({page})=>{
  await page.setViewportSize({width,height:790});
  const past={...booking,status:"cancelled",slot:{...booking.slot,service:"Past synthetic visit"}};
  const fixture=await setup(page,n=>n===1?{json:[past]}:{status:503,json:{}});
  await signIn(page);
  await expect(page.getByText("No active or upcoming appointments.",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Show past appointments (1)",exact:true}).press("Enter");
  const field=page.getByRole("textbox",{name:"Past appointment reference",exact:true});
  const filter=page.getByRole("button",{name:"Cancelled filter",exact:true});
  await field.fill("WF-0001");
  await filter.press("Enter");
  const pastHeading=page.getByRole("heading",{name:"Past synthetic visit",exact:true});
  await expect(pastHeading).toBeVisible();
  const browse=page.getByRole("button",{name:"Find an appointment",exact:true});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await expect(browse).toBeVisible();
  await expect(browse.getByText("Find an appointment",{exact:true})).toHaveCSS("font-size","26px");
  expect((await browse.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const before=fixture.reads.length;
  await browse.press("Enter");
  await expect(page.getByRole("tab",{name:"Explore",exact:true})).toHaveAttribute("aria-selected","true");
  await expect(page.getByRole("button",{name:"Explore availability",exact:true})).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  await expect(field).toHaveValue("WF-0001");
  await expect(filter).toHaveAttribute("aria-pressed","true");
  await expect(pastHeading).toBeVisible();
  expect(fixture.reads).toHaveLength(before);
  await page.getByRole("button",{name:"Refresh appointments",exact:true}).press("Enter");
  await expect(page.getByRole("alert").filter({hasText:"Could not refresh appointments."})).toBeVisible();
  await expect(browse).toHaveCount(0);
  await expect(pastHeading).toBeVisible();
  expect(fixture.writes).toEqual([]);
});
