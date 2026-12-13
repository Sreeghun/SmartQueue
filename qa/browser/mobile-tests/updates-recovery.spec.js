import {expect,test} from "@playwright/test";

const endpoint="/api/v1/schedule/reschedule-proposals";
const session={access_token:"updates-private-synthetic-token",user_id:"synthetic-account",expires_at:"2026-12-11T10:00:00Z"};
const current={id:"original-slot",tenant_id:"synthetic-studio",business:"Synthetic studio",professional:"Sample stylist",
  service:"Sample haircut",timezone:"UTC",starts_at:"2026-12-12T11:00:00Z",ends_at:"2026-12-12T11:30:00Z",
  estimated_finish:"2026-12-12T11:30:00Z",upper_finish:"2026-12-12T11:40:00Z"};
const proposal={id:"proposal-fixture",booking_id:"booking-fixture",current,
  replacement:{...current,id:"replacement-slot",starts_at:"2026-12-12T12:00:00Z",ends_at:"2026-12-12T12:30:00Z",
    estimated_finish:"2026-12-12T12:30:00Z",upper_finish:"2026-12-12T12:40:00Z"},
  status:"pending",expires_at:"2026-12-10T10:45:00Z"};

async function setup(page,respond){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const reads=[],readTimes=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"synthetic-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:session});
    if(req.method()!=="GET")writes.push(path);
    if(path===endpoint){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      reads.push(path);
      readTimes.push(await page.evaluate(()=>Date.now()));
      return route.fulfill(await respond(reads.length));
    }
    if(path==="/api/v1/appointment-waitlist/offers"||path==="/api/v1/appointment-waitlist")
      return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-user@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Notifications"}).click();
  return {reads,readTimes,writes};
}

test.use({reducedMotion:"reduce"});

test("320px Updates retries invalid proposal reads in place, distinguishes verified empty and never changes a booking",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const {reads,writes}=await setup(page,n=>n===1?{json:[proposal,null]}:n===2?held:{json:[proposal]});
  const review=page.getByRole("button",{name:"Review appointment change",exact:true});
  const retry=page.getByRole("button",{name:"Retry appointment changes",exact:true});
  await expect(page.getByRole("alert").filter({hasText:"Could not check appointment changes."})).toBeVisible();
  await expect(page.getByText("No pending appointment changes.")).toHaveCount(0);
  await expect(review).toHaveCount(0);
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await retry.locator("..").screenshot({path:info.outputPath("winterfell-updates-recovery.png"),animations:"disabled"});
  try{
    await page.keyboard.press("Enter");
    const checking=page.getByRole("button",{name:"Checking changes…",exact:true});
    await expect(checking).toBeFocused();
    await expect(checking).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>reads.length).toBe(2);
  }finally{release({json:[]});}
  await expect(page.getByText("No pending appointment changes.",{exact:true})).toBeVisible();
  const check=page.getByRole("button",{name:"Check appointment changes",exact:true});
  await expect(check).toBeFocused();
  await page.keyboard.press("Space");
  await expect(review).toBeVisible();
  await review.click();
  await expect(page.getByText("Your appointments",{exact:true})).toBeVisible();
  expect(writes).toEqual([]);
});

test("390px Updates clears old action on rate limit and honors Retry-After while foregrounded",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const {reads,readTimes,writes}=await setup(page,n=>n===1?{json:[proposal]}:
    n===2?{status:429,headers:{"Retry-After":"60","Access-Control-Expose-Headers":"Retry-After"},json:{code:"RATE_LIMIT"}}:{json:[]});
  const review=page.getByRole("button",{name:"Review appointment change",exact:true});
  await expect(review).toBeVisible();
  await page.clock.fastForward(20_000);
  await expect(page.getByText("Appointment changes will be checked again shortly.")).toBeVisible();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Retry appointment changes"})).toHaveCount(0);
  await page.getByRole("tab",{name:"Home"}).click();
  await page.getByRole("tab",{name:"Notifications"}).click();
  await expect(page.getByText("Appointment changes will be checked again shortly.")).toBeVisible();
  await page.clock.runFor(55_000);
  expect(reads).toHaveLength(2);
  await page.clock.runFor(6000);
  await expect(page.getByText("No pending appointment changes.",{exact:true})).toBeVisible();
  expect(reads).toHaveLength(3);
  expect(readTimes[2]-readTimes[1]).toBeGreaterThanOrEqual(60_000);
  await page.getByRole("tab",{name:"Home"}).click();
  await page.clock.fastForward(60_000);
  expect(reads).toHaveLength(3);
  expect(writes).toEqual([]);
});

for(const width of [320,390]){
  test(`${width}px Updates preserves keyboard context when a proposal can no longer be reviewed`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    const first=width===320?{...proposal,expires_at:"2026-12-10T10:00:16Z"}:proposal;
    const {reads,writes}=await setup(page,n=>({json:n===1?[first]:[]}));
    const action=page.getByRole("button",{name:"Review appointment change",exact:true});
    const empty=page.getByText("No pending appointment changes.",{exact:true});
    await expect(action).toBeVisible();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    await action.focus();
    await expect(action).toBeFocused();
    if(width===320){
      await page.clock.fastForward(16_000);
      expect(reads).toHaveLength(1);
      await expect(empty).toBeFocused();
      await expect(empty).toBeInViewport();
      await empty.screenshot({path:info.outputPath("expired-proposal-focused-status.png"),animations:"disabled"});
    }else{
      // A later verified empty read must not take focus away from a user who moved.
      const other=page.getByRole("button",{name:"Check deadline warnings",exact:true});
      await other.focus();
      await page.clock.fastForward(21_000);
      await expect.poll(()=>reads.length).toBe(2);
      await expect(other).toBeFocused();
    }
    await expect(empty).toBeVisible();
    await expect(action).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
  });

  test(`${width}px Updates announces the initial proposal read without replacing a verified result while polling`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    let finishInitial,finishPoll;
    const initial=new Promise(resolve=>{finishInitial=resolve;});
    const poll=new Promise(resolve=>{finishPoll=resolve;});
    const {reads,writes}=await setup(page,n=>n===1?initial:poll);
    const checking=page.getByText("Checking appointment changes.",{exact:true});
    const empty=page.getByText("No pending appointment changes.",{exact:true});
    const handsOff=page.getByRole("button",{name:"Review appointment change",exact:true});
    try{
      await expect.poll(()=>reads.length).toBe(1);
      await expect(checking).toBeVisible();
      await expect(checking).toHaveAttribute("aria-live","polite");
      await expect(empty).toHaveCount(0);
      await expect(handsOff).toHaveCount(0);
      await page.addStyleTag({content:"html{zoom:1.25}"});
      await checking.evaluate(node=>node.scrollIntoView({block:"center"}));
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
      if(width===390)await page.screenshot({path:info.outputPath("winterfell-initial-updates-check.png"),animations:"disabled"});
    }finally{finishInitial({json:[]});}
    await expect(empty).toBeVisible();
    await expect(checking).toHaveCount(0);
    await page.clock.fastForward(21_000);
    try{
      await expect.poll(()=>reads.length).toBe(2);
      await expect(empty).toBeVisible();
      await expect(checking).toHaveCount(0);
      expect(writes).toEqual([]);
    }finally{finishPoll({json:[proposal]});}
    await expect(handsOff).toBeVisible();
    await handsOff.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Your appointments",{exact:true})).toBeVisible();
    expect(writes).toEqual([]);
  });
}

for(const [width,moveFocus] of [[320,false],[390,false],[390,true]]){
  test(`${width}px Updates ${moveFocus?"keeps newer focus":"restores focus"} when proposal retry requires sign-in`,async({page})=>{
    await page.setViewportSize({width,height:790});
    let settle;
    const response=new Promise(resolve=>{settle=resolve;});
    const {reads,writes}=await setup(page,n=>n===1?{status:503,json:{}}:response);
    const retry=page.getByRole("button",{name:"Retry appointment changes",exact:true});
    await expect(retry).toBeVisible();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    try{
      await retry.press("Enter");
      const checking=page.getByRole("button",{name:"Checking changes…",exact:true});
      await expect(checking).toBeFocused();
      await expect(checking).toHaveAttribute("aria-busy","true");
      await expect.poll(()=>reads.length).toBe(2);
      const warnings=page.getByRole("button",{name:"Check deadline warnings",exact:true});
      if(moveFocus)await warnings.focus();
      settle({status:401,json:{}});
      const status=page.getByText("Sign in again to check appointment changes.",{exact:true});
      await expect(status).toBeVisible();
      if(moveFocus){
        await expect(warnings).toBeFocused();
        await expect(status).not.toBeFocused();
      }else{
        await expect(status).toBeFocused();
        await expect(status).toBeInViewport();
        const box=await status.boundingBox(), tabs=await page.getByRole("tablist").boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x+box.width).toBeLessThanOrEqual(width+1);
        expect(box.y+box.height).toBeLessThanOrEqual(tabs.y+1);
      }
      await expect(retry).toHaveCount(0);
      await expect(page.getByRole("button",{name:"Review appointment change",exact:true})).toHaveCount(0);
      await expect(page.getByText("No pending appointment changes.",{exact:true})).toHaveCount(0);
      const visibility=shown=>page.evaluate(visible=>{
        Object.defineProperty(document,"hidden",{configurable:true,get:()=>!visible});
        Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>visible?"visible":"hidden"});
        document.dispatchEvent(new Event("visibilitychange"));
      },shown);
      await visibility(false);
      await page.clock.fastForward(1000);
      expect(reads).toHaveLength(2);
      await visibility(true);
      await expect(status).toBeVisible();
      await expect(page.getByText("Checking appointment changes.",{exact:true})).toHaveCount(0);
      await expect(page.getByRole("button",{name:"Review appointment change",exact:true})).toHaveCount(0);
      await expect(moveFocus?warnings:status).toBeFocused();
      await page.clock.fastForward(65_000);
      expect(reads).toHaveLength(2);
      expect(writes).toEqual([]);
      const openProfile=page.getByRole("button",{name:"Open Profile",exact:true});
      await expect(page.getByText(/Opening Profile won.t change your appointments/)).toBeVisible();
      await expect(openProfile).toBeVisible();
      if(moveFocus)await openProfile.focus();
      else await page.keyboard.press("Tab");
      await expect(openProfile).toBeFocused();
      const box=await openProfile.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width+1);
      expect(await openProfile.evaluate(node=>{
        const {x,y,width,height}=node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x+width/2,y+height/2));
      })).toBe(true);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("tab",{name:"Profile",exact:true})).toHaveAttribute("aria-selected","true");
      const signedIn=page.getByRole("heading",{name:"Signed in",exact:true});
      const signOut=page.getByRole("button",{name:"Sign out",exact:true});
      await expect(signedIn).toBeFocused({timeout:2500});
      await expect(signedIn).toBeInViewport();
      await page.keyboard.press("Tab");
      await expect(signOut).toBeFocused();
      await page.getByRole("tab",{name:"Home",exact:true}).press("Enter");
      await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
      await expect(signedIn).not.toBeFocused();
      expect(writes).toEqual([]);
    }finally{
      settle({status:401,json:{}});
      await page.unrouteAll({behavior:"wait"});
    }
  });
}
