import {expect,test} from "@playwright/test";

for(const width of [320,390])test("Group reschedule refuses a changed preview and keeps recovery focused at "+width,async({page},info)=>{
  await page.setViewportSize({width,height:810});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const slot=(id,name,hour)=>{
    const start=day+"T"+hour+":00:00Z",end=day+"T"+hour+":30:00Z";
    return {id,tenant_id:"group-fixture-tenant",service_id:"fixture-service",professional_id:id+"-prof",business:"Group Fixture Studio",
      category:"salon",timezone:"UTC",branch_name:"Synthetic North Branch",service:"Consultation",professional:name,specialty:"Fixture",
      starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,duration_min:30,
      buffer_min:0,allocation:"appointment",available:true,published:true};
  };
  const first=slot("choice-one","First replacement professional","10"),second={...slot("choice-two","Second replacement professional","11"),timezone:"Asia/Kolkata"};
  const bookings=[slot("original-one","Original professional one","08"),slot("original-two","Original professional two","09")].map((value,index)=>({
    id:"appointment-"+index,slot:value,version:3,status:"confirmed",source:"self",deadline:null,risk:"none",token_number:21+index,
  }));
  const summary={estimated_finish:second.estimated_finish,upper_finish:second.upper_finish,deadline:null,risk:"none"};
  const receipt={id:"fixture-group",items:bookings,...summary};
  const preview={slots:[first,second],...summary,requires_risk_acceptance:false,members:bookings.map((booking,index)=>({
    booking_id:booking.id,slot_id:[first.id,second.id][index],deadline:null,risk:"none",
  }))};
  const session={access_token:"fixture-group-token",user_id:"fixture-customer",expires_at:new Date(Date.now()+3600000).toISOString()};
  const reads=[],writes=[];
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-login"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:bookings});
    if(path==="/api/v1/schedule/booking-groups")return route.fulfill({json:[receipt]});
    if(path==="/api/v1/schedule/catalog")return route.fulfill({json:[first,second]});
    if(path.endsWith("/reschedule/preview")){
      reads.push(req.postDataJSON());
      if(reads.length===1){
        await pending;
        return route.fulfill({json:{...preview,slots:[{...first,starts_at:day+"T10:15:00Z"},second]}});
      }
      return route.fulfill({json:preview});
    }
    if(req.method()!=="GET")writes.push(path);
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  await page.getByLabel("Email",{exact:true}).fill("synthetic@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByLabel("Six-digit verification code", {exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await page.getByRole("tab",{name:"My Token",exact:true}).click();
  await page.getByRole("button",{name:/View receipt for Group Fixture Studio/}).click();
  await page.getByRole("button",{name:"Reschedule entire group",exact:true}).click();
  await page.getByRole("button",{name:"Set a new finish-by time",exact:true}).click();
  const date=page.getByRole("textbox",{name:"New group finish-by date",exact:true});
  const clock=page.getByRole("textbox",{name:"New group finish-by time",exact:true});
  await expect(date).not.toBeEditable();
  const firstChoice=page.getByRole("button",{name:/Appointment 1: .*First replacement professional/});
  const fill=button=>button.evaluate(node=>getComputedStyle(node.parentElement).backgroundColor);
  const firstBefore=await fill(firstChoice);
  await firstChoice.click();
  await expect.poll(()=>fill(firstChoice)).not.toBe(firstBefore);
  await expect(page.getByRole("button",{name:/Appointment 2: .*First replacement professional/})).toBeDisabled();
  await expect(page.getByText(/latest replacement’s timezone: UTC/)).toBeVisible();
  await date.fill(day);
  await clock.fill("18:00");
  await page.getByRole("button",{name:/Appointment 2: .*Second replacement professional/}).click();
  await expect(page.getByText(/latest replacement’s timezone: Asia\/Kolkata/)).toBeVisible();
  await expect(date).toHaveValue("");
  await expect(clock).toHaveValue("");
  await expect(page.getByRole("button",{name:"Review replacement appointments",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Keep finish-by preference",exact:true}).click();
  const review=page.getByRole("button",{name:"Review replacement appointments",exact:true});
  const heading=page.getByRole("heading",{name:"Review the whole group",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm group reschedule",exact:true});
  await page.addStyleTag({content:'[role="button"] [dir]{font-size:26px!important;line-height:1.35!important}'});
  await review.focus();
  const box=await review.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  try{
    await page.keyboard.press("Enter");
    await expect(review).toBeFocused();
    await expect(review).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>reads.length).toBe(1);
  }finally{release();}
  await expect(page.getByText(/Could not verify this group review/)).toBeVisible();
  await expect(review).toBeFocused();
  await expect(heading).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect(writes).toEqual([]);

  await page.keyboard.press("Enter");
  await expect(heading).toBeFocused();
  await expect(page.getByText(/^From .*\(UTC\).*Original professional two/)).toBeVisible();
  await expect(page.getByText(/^To .*\(Asia\/Kolkata\).*Second replacement professional/)).toBeVisible();
  await expect(page.getByText(/^With buffers .*\(Asia\/Kolkata\)$/)).toBeVisible();
  if(width===390){
    await heading.evaluate(node=>node.scrollIntoView({block:"start"}));
    await page.screenshot({path:info.outputPath("winterfell-mobile-group-timezones.png"),animations:"disabled"});
  }
  await expect(confirm).toBeDisabled();
  const agree=page.getByRole("button",{name:"I agree to change every appointment",exact:true});
  await agree.focus();
  const agreeBefore=await fill(agree);
  await page.keyboard.press("Enter");
  await expect.poll(()=>fill(agree)).not.toBe(agreeBefore);
  await expect(confirm).toBeEnabled();
  expect(writes).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(()=>fill(agree)).toBe(agreeBefore);
  await expect(confirm).toBeDisabled();
  expect(reads).toHaveLength(2);
  expect(reads[1]).toEqual(reads[0]);
  await page.getByRole("button",{name:"Close group rescheduling",exact:true}).click();
  await expect(page.getByRole("button",{name:"Reschedule entire group",exact:true})).toBeVisible();
  await expect(page.getByText(/Original appointment /).first()).toBeVisible();
  expect(writes).toEqual([]);
});

for(const width of [320,390])test("Group member availability times out independently at "+width,async({page},info)=>{
  await page.clock.install();
  await page.setViewportSize({width,height:810});
  await page.emulateMedia({reducedMotion:"reduce"});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const nextDay=new Date(Date.parse(day+"T12:00:00Z")+86400000).toISOString().slice(0,10);
  const slot=(index,replacement)=>{
    const start=day+"T"+(replacement?String(10+index):"0"+(8+index))+":00:00Z",end=start.replace(":00:00Z",":30:00Z");
    return {id:(replacement?"choice-":"original-")+index,tenant_id:"group-fixture-tenant",service_id:"service-"+index,
      professional_id:"professional-"+index,business:"Group Fixture Studio",category:"salon",timezone:"UTC",
      service:index===0?"Haircut":"Consultation",professional:replacement?"Replacement professional "+(index+1):"Original professional",
      specialty:"Fixture",starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,duration_min:30,
      buffer_min:0,allocation:"appointment",available:true,published:true};
  };
  const originals=[slot(0,false),slot(1,false)],replacements=[slot(0,true),slot(1,true)];
  const bookings=originals.map((value,index)=>({
    id:"appointment-"+index,slot:value,version:3,status:"confirmed",source:"self",deadline:null,risk:"none",token_number:21+index,
  }));
  const receipt={id:"fixture-group",items:bookings,estimated_finish:originals[1].estimated_finish,upper_finish:originals[1].upper_finish,deadline:null,risk:"none"};
  const session={access_token:"fixture-group-token",user_id:"fixture-customer",expires_at:new Date(Date.now()+3600000).toISOString()};
  let reads=0,firstReads=0,release;
  const writes=[];
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-login"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:bookings});
    if(path==="/api/v1/schedule/booking-groups")return route.fulfill({json:[receipt]});
    if(path==="/api/v1/schedule/catalog"){
      if(url.searchParams.get("service")==="Consultation"){
        reads++;
        if(reads===1){await pending;return route.fulfill({json:[{...replacements[1],id:"late",professional:"Stale professional"}]}).catch(()=>{});}
        if(reads===2)return route.fulfill({json:[]});
        expect(url.searchParams.get("day")).toBe(nextDay);
        const next={...replacements[1],starts_at:nextDay+"T11:00:00Z",ends_at:nextDay+"T11:30:00Z",
          estimated_start:nextDay+"T11:00:00Z",estimated_finish:nextDay+"T11:30:00Z",upper_finish:nextDay+"T11:30:00Z"};
        return route.fulfill({json:[next]});
      }
      if(url.searchParams.get("service")==="Haircut")firstReads++;
      return route.fulfill({json:replacements});
    }
    if(req.method()!=="GET")writes.push(path);
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile",exact:true}).click();
    await page.getByLabel("Email",{exact:true}).fill("synthetic@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByLabel("Six-digit verification code",{exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await page.getByRole("tab",{name:"My Token",exact:true}).click();
    await page.getByRole("button",{name:/View receipt for Group Fixture Studio/}).click();
    await page.getByRole("button",{name:"Reschedule entire group",exact:true}).click();
    await page.addStyleTag({content:'[role="button"] [dir]{font-size:24px!important;line-height:1.35!important}'});
    const first=page.getByRole("button",{name:/Appointment 1: .*Replacement professional 1/});
    await first.click();
    await expect.poll(()=>reads).toBe(1);
    await page.clock.fastForward(10_100);
    const failure=page.getByRole("alert").filter({hasText:"Replacement times took too long"});
    await expect(failure).toBeVisible();
    await expect(page.getByLabel("Replacement date for appointment 2")).toHaveValue(day);
    await expect(page.getByRole("button",{name:"Review replacement appointments",exact:true})).toBeDisabled();
    const retry=page.getByRole("button",{name:"Retry availability for appointment 2",exact:true});
    await retry.focus();
    const box=await retry.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    const card=page.getByRole("heading",{name:"2. Consultation for Myself",exact:true}).locator("..");
    const outer=await card.boundingBox();
    for(const label of ["Apply date","Previous date","Next date","Retry availability"]){
      const action=card.getByRole("button",{name:`${label} for appointment 2`,exact:true});
      const geometry=await action.evaluate((button, outer)=>{
        const inner=button.getBoundingClientRect();
        const range=document.createRange();range.selectNodeContents(button);
        const lines=[...range.getClientRects()];
        return {left:inner.left-outer.x,right:outer.x+outer.width-inner.right,
          textClipped:lines.some(line=>line.left<inner.left-1||line.right>inner.right+1)};
      },outer);
      expect(geometry.left).toBeGreaterThanOrEqual(14);
      expect(geometry.right).toBeGreaterThanOrEqual(14);
      expect(geometry.textClipped).toBe(false);
    }
    await card.screenshot({path:info.outputPath("mobile-group-member-retry.png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    const choose=page.getByRole("button",{name:"Choose another date for appointment 2",exact:true});
    await expect(choose).toBeVisible();
    const empty=page.getByText("No matching replacement times on this date.",{exact:true});
    await expect(empty).toHaveAttribute("aria-live","polite");
    await expect(retry).toBeFocused();
    await expect(choose.getByText("Choose another date for appointment 2",{exact:true})).toHaveCSS("font-size","24px");
    expect((await choose.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await choose.press("Enter");
    const date=page.getByRole("textbox",{name:"Replacement date for appointment 2",exact:true});
    await expect(date).toBeFocused();
    await expect(date).toBeInViewport();
    await expect(date).toHaveValue(day);
    expect({reads,firstReads,writes}).toEqual({reads:2,firstReads:1,writes:[]});
    await date.fill(nextDay);
    await page.getByRole("button",{name:"Apply date for appointment 2",exact:true}).press("Enter");
    await expect(page.getByRole("button",{name:/Appointment 2: .*Replacement professional 2/})).toBeVisible();
    await page.getByRole("button",{name:/Appointment 2: .*Replacement professional 2/}).click();
    await expect(page.getByRole("button",{name:"Review replacement appointments",exact:true})).toBeEnabled();
    release();
    await expect(page.getByRole("button",{name:/Stale professional/})).toHaveCount(0);
    expect({reads,firstReads,writes}).toEqual({reads:3,firstReads:1,writes:[]});
  }finally{release();}
});
