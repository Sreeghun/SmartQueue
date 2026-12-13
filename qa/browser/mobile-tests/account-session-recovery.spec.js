import {expect,test} from "@playwright/test";

const current={session_id:"11111111-1111-4111-8111-111111111111",created_at:"2026-12-10T07:00:00Z",expires_at:"2026-12-11T07:00:00Z",current:true};
const other={...current,session_id:"22222222-2222-4222-8222-222222222222",created_at:"2026-12-10T08:00:00Z",current:false};
const auth="/api/v1/auth/sessions",session={access_token:"fixture-session",user_id:"fixture-user",expires_at:current.expires_at};

async function setup(page,reply,revoke,advanceClock=false){
  const time=new Date("2026-12-10T10:00:00Z");
  if(advanceClock)await page.clock.install({time});
  else await page.clock.setFixedTime(time);
  const reads=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path===auth||path.startsWith(auth+"/")){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      if(path===auth){
        expect(req.method()).toBe("GET");reads.push(path);return route.fulfill(await reply(reads.length));
      }
      expect(req.method()).toBe("POST");writes.push(path);return route.fulfill(await revoke(writes.length));
    }
    if(path.includes("/schedule/")||path.endsWith("/account/favorites"))return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  return {reads,writes};
}

test.use({reducedMotion:"reduce"});

test("320px malformed device data stays unavailable until keyboard rechecks and verifies only the current session",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const f=await setup(page,n=>n===1?{json:[other]}:pending);
  const initial=page.getByRole("button",{name:"Review active sessions",exact:true});
  expect(f.reads).toEqual([]);
  await initial.focus();
  await page.keyboard.press("Enter");
  const retry=page.getByRole("button",{name:"Check sessions again",exact:true});
  await expect(page.getByText("Session list unavailable. Check again.")).toBeVisible();
  await expect(retry).toBeFocused();
  await expect(page.getByText("This is your only active session.")).toHaveCount(0);
  await expect(page.getByRole("button",{name:/revocation/})).toHaveCount(0);
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText("Account security",{exact:true}).evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-device-sessions-recovery.png"),animations:"disabled"});
  try{
    await page.keyboard.press("Enter");
    const pendingButton=page.getByRole("button",{name:"Checking sessions…",exact:true});
    await expect(pendingButton).toBeFocused();
    await expect(pendingButton).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>f.reads.length).toBe(2);
  }finally{release({json:[current]});}
  await expect(page.getByText("This is your only active session.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Refresh sessions",exact:true})).toBeFocused();
  await expect(page.getByRole("button",{name:/revocation/})).toHaveCount(0);
  expect(f.writes).toEqual([]);
});

test("320px review defaults to Keep, restores focus, and is invalidated on background",async({page})=>{
  await page.setViewportSize({width:320,height:790});
  const f=await setup(page,()=>({json:[current,other]}));
  await page.getByRole("button",{name:"Review active sessions",exact:true}).click();
  const review=page.getByRole("button",{name:"Review revocation",exact:true});
  const keep=page.getByRole("button",{name:"Keep session",exact:true});
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(keep).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(review).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(keep).toBeFocused();
  await page.evaluate(()=>{
    Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>"hidden"});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(keep).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Confirm revocation",exact:true})).toHaveCount(0);
  await expect(page.getByText("Other session",{exact:true})).toHaveCount(0);
  await page.evaluate(()=>{
    Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>"visible"});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByRole("button",{name:"Review active sessions",exact:true})).toBeVisible();
  expect(f.reads).toHaveLength(1);
  expect(f.writes).toEqual([]);
});

test.describe("touch browser",()=>{
  test.use({hasTouch:true});
  test("390px unconfirmed revocation never replays and requires an explicit new read",async({page})=>{
    await page.setViewportSize({width:390,height:844});
    const f=await setup(page,n=>({json:n===1?[current,other]:[current]}),()=>({json:{status:"unknown"}}));
    await page.getByRole("button",{name:"Review active sessions",exact:true}).tap();
    const review=page.getByRole("button",{name:"Review revocation",exact:true});
    await expect(review).toHaveCount(1);
    await review.tap();
    await page.getByRole("button",{name:"Confirm revocation",exact:true}).tap();
    await expect(page.getByText("Revocation not confirmed. Check sessions before trying again.")).toBeVisible();
    await expect(review).toHaveCount(0);
    expect(f.reads).toHaveLength(1);
    expect(f.writes).toEqual([auth+"/"+other.session_id+"/revoke"]);
    await page.getByRole("button",{name:"Check sessions again",exact:true}).tap();
    await expect(page.getByText("This is your only active session.")).toBeVisible();
    await expect(review).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    expect(f.reads).toHaveLength(2);
    expect(f.writes).toHaveLength(1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

for(const width of [320,390])test("An expired verified session clears a pending review without sending a request at "+width,async({page})=>{
  await page.setViewportSize({width,height:810});
  const nearExpiry={...other,expires_at:"2026-12-10T10:00:15Z"};
  const f=await setup(page,n=>({json:n===1?[current,nearExpiry]:n===2?[current,nearExpiry]:[current]}),undefined,true);
  await page.getByRole("button",{name:"Review active sessions",exact:true}).click();
  const review=page.getByRole("button",{name:"Review revocation",exact:true});
  const keep=page.getByRole("button",{name:"Keep session",exact:true});
  const revoke=page.getByRole("button",{name:"Confirm revocation",exact:true});
  const check=page.getByRole("button",{name:"Check sessions again",exact:true});
  const elsewhere=page.getByRole("button",{name:"Sign out",exact:true});
  const notice=page.getByText("An active session expired. Check the list again before revoking.",{exact:true});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(keep).toBeFocused();
  const box=await revoke.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  if(width===390)await elsewhere.focus();
  await page.clock.fastForward(16_000);
  await expect(notice).toBeVisible();
  await expect(revoke).toHaveCount(0);
  await expect(page.getByText("Other session",{exact:true})).toHaveCount(0);
  await expect(page.getByText("This is your only active session.",{exact:true})).toHaveCount(0);
  await expect(width===320?check:elsewhere).toBeFocused();
  expect(f.reads).toHaveLength(1);
  expect(f.writes).toEqual([]);

  await check.click();
  await expect(notice).toBeVisible();
  await expect(review).toHaveCount(0);
  expect(f.reads).toHaveLength(2);
  await check.click();
  await expect(page.getByText("This is your only active session.",{exact:true})).toBeVisible();
  expect(f.reads).toHaveLength(3);
  expect(f.writes).toEqual([]);
});

for(const width of [320,390])test("Account hides private sessions across browser page history at "+width,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release;
  let acknowledged;
  const pending=new Promise(resolve=>{release=resolve;});
  const received=new Promise(resolve=>{acknowledged=resolve;});
  const f=await setup(page,n=>n===2?pending.then(result=>{acknowledged();return result;}):{json:[current,other]});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const initial=page.getByRole("button",{name:"Review active sessions",exact:true});
  await initial.press("Enter");
  await page.getByRole("button",{name:"Review revocation",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Keep session",exact:true})).toBeFocused();
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true})));
  await expect(page.getByText("Other session",{exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Confirm revocation",exact:true})).toHaveCount(0);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
  await expect(initial).toBeFocused();
  expect((await initial.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(f.reads).toHaveLength(1);

  await initial.press("Enter");
  await expect.poll(()=>f.reads.length).toBe(2);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true})));
  release({json:[current,other]});
  await received;
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
  await expect(initial).toHaveText("Review active sessions");
  await expect(page.getByText("Other session",{exact:true})).toHaveCount(0);
  expect(f.reads).toHaveLength(2);
  expect(f.writes).toEqual([]);
});

for(const width of [320,390])test("Hide session details clears the review without signing out at "+width,async({page},info)=>{
  await page.setViewportSize({width,height:810});
  const f=await setup(page,()=>({json:[current,other]}));
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const initial=page.getByRole("button",{name:"Review active sessions",exact:true});
  const hide=page.getByRole("button",{name:"Hide session details",exact:true});
  const review=page.getByRole("button",{name:"Review revocation",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm revocation",exact:true});
  await initial.press("Enter");
  await review.press("Enter");
  await expect(confirm).toBeVisible();
  const box=await hide.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  await hide.press("Enter");
  await expect(initial).toBeFocused();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText("Other session",{exact:true})).toHaveCount(0);
  await expect(page.getByText("This session",{exact:true})).toHaveCount(0);
  const notice=page.getByText("Session details hidden. No devices were signed out.",{exact:true});
  await expect(notice).toBeVisible();
  expect(f.reads).toHaveLength(1);
  expect(f.writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===320){
    await notice.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("winterfell-sessions-hidden.png"),animations:"disabled"});
  }
  await initial.press("Enter");
  await expect(review).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await expect(notice).toHaveCount(0);
  expect(f.reads).toHaveLength(2);
  expect(f.writes).toEqual([]);
});

for(const width of [320,390])test("Revocation requires a matching fresh session list at "+width,async({page})=>{
  await page.setViewportSize({width,height:800});
  const f=await setup(page,n=>({json:n<=2?[current,other]:n===3?[{...other,current:true}]:[current]}),
    ()=>({json:{status:"revoked"}}));
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:24px!important;line-height:1.3!important}'});
  await page.getByRole("button",{name:"Review active sessions",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Review revocation",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Confirm revocation",exact:true}).press("Enter");
  const check=page.getByRole("button",{name:"Check sessions again",exact:true});
  const success=page.getByText("Session revoked. Active sessions refreshed.",{exact:true});
  const unsure=page.getByText("Revocation could not be verified. Check sessions again.",{exact:true});
  const otherRow=page.getByText("Other session",{exact:true});
  await expect(unsure).toBeVisible();
  await expect(check).toBeFocused();
  await expect(success).toHaveCount(0);
  await expect(otherRow).toHaveCount(0);
  expect(f.reads).toHaveLength(2);
  await check.press("Enter");
  await expect.poll(()=>f.reads.length).toBe(3);
  await expect(unsure).toBeVisible();
  await expect(success).toHaveCount(0);
  await check.press("Enter");
  await expect(success).toBeVisible();
  await expect(page.getByRole("button",{name:"Refresh sessions",exact:true})).toBeFocused();
  await expect(page.getByText("This is your only active session.",{exact:true})).toBeVisible();
  expect(f.reads).toHaveLength(4);
  expect(f.writes).toEqual([auth+"/"+other.session_id+"/revoke"]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

for(const width of [320,390])test(`Escape closes only the current session review at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:790});
  const another={...other,session_id:"33333333-3333-4333-8333-333333333333",created_at:"2026-12-10T09:00:00Z"};
  const f=await setup(page,()=>({json:[current,other,another]}));
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await page.getByRole("button",{name:"Review active sessions",exact:true}).press("Enter");
  const reviews=page.getByRole("button",{name:"Review revocation",exact:true});
  await expect(reviews).toHaveCount(2);
  await reviews.nth(1).press("Enter");
  const keep=page.getByRole("button",{name:"Keep session",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm revocation",exact:true});
  await expect(keep).toBeFocused();
  if(width===390)await page.keyboard.press("Tab");
  const active=width===390?confirm:keep;
  await expect(active).toBeFocused();
  await active.evaluate(node=>node.scrollIntoView({block:"center"}));
  const box=await active.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(await active.evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x+width/2,y+height/2));
  })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(keep).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  await expect(reviews).toHaveCount(2);
  await expect(reviews.nth(1)).toBeFocused();
  await expect(reviews.nth(1)).toBeInViewport();
  expect(f.reads).toHaveLength(1);
  expect(f.writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

for(const width of [320,390])test("Leaving Profile preserves accepted revocation verification without replay at "+width,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const f=await setup(page,n=>n===2?pending:{json:n===1?[current,other]:n===3?[{...other,current:true}]:[current]},()=>({json:{status:"revoked"}}));
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const control=name=>page.getByRole("button",{name,exact:true});
  await control("Review active sessions").press("Enter");
  await control("Review revocation").press("Enter");
  await control("Confirm revocation").press("Enter");
  await expect.poll(()=>f.reads.length).toBe(2);
  const home=page.getByRole("tab",{name:"Home"});
  await home.click();
  await expect(control("Checking sessions…")).toHaveCount(0);
  release({json:[current]});
  await page.getByRole("tab",{name:"Profile"}).click();
  const check=control("Check sessions again");
  const unclear=page.getByText("Revocation could not be verified. Check sessions again.",{exact:true});
  await expect(unclear).toBeVisible();
  await expect(control("Review revocation")).toHaveCount(0);
  expect(f.reads).toHaveLength(2);
  await check.press("Enter");
  await expect.poll(()=>f.reads.length).toBe(3);
  await expect(unclear).toBeVisible();
  await expect(control("Review revocation")).toHaveCount(0);
  await expect(page.getByText("Session revoked. Active sessions refreshed.")).toHaveCount(0);
  await check.press("Enter");
  await expect(page.getByText("Session revoked. Active sessions refreshed.")).toBeVisible();
  await expect(page.getByText("This is your only active session.")).toBeVisible();
  const refresh=control("Refresh sessions");
  await expect(refresh).toBeFocused();
  expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(f.reads).toHaveLength(4);
  expect(f.writes).toEqual([auth+"/"+other.session_id+"/revoke"]);
});

for(const width of [320,390])test(`${width}px an expired session check returns to sign-in without losing keyboard context`,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release,releaseLate;
  const stale=new Promise(resolve=>{releaseLate=resolve;});
  const pending=new Promise(resolve=>{release=resolve;});
  const f=await setup(page,n=>n===1?stale:pending,undefined,true);
  const action=page.getByRole("button",{name:"Review active sessions",exact:true});
  const retry=page.getByRole("button",{name:"Check sessions again",exact:true});
  const email=page.getByRole("textbox",{name:"Email",exact:true});
  const profile=page.getByRole("tab",{name:"Profile",exact:true});
  await page.addStyleTag({content:'[role="button"] > [dir], [role="alert"]{font-size:26px!important;line-height:1.35!important}'});
  await action.press("Enter");
  await expect.poll(()=>f.reads.length).toBe(1);
  try{
    await page.clock.fastForward(11_000);
    await expect(retry).toBeFocused();
    await expect(page.getByText("Session list unavailable. Check again.",{exact:true})).toBeVisible();
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await retry.press("Enter");
    await expect.poll(()=>f.reads.length).toBe(2);
    await expect(page.getByRole("button",{name:"Checking sessions…",exact:true})).toBeFocused();
    if(width===390)await profile.focus();
    releaseLate({json:[current,other]});
    await expect(page.getByText("Other session",{exact:true})).toHaveCount(0);
    release({status:401,json:{code:"INVALID_SESSION"}});
    await expect(page.getByRole("alert").filter({hasText:"Your sign-in ended. Sign in again to review active sessions."})).toBeVisible();
    await expect(email).toBeVisible();
    await expect(width===320?email:profile).toBeFocused();
    await expect(page.getByRole("button",{name:/revocation/})).toHaveCount(0);
    await expect(page.getByText("Other session",{exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(f.reads).toHaveLength(2);
    expect(f.writes).toEqual([]);
  }finally{
    releaseLate({json:[current,other]});
    release({status:401,json:{code:"INVALID_SESSION"}});
  }
});

for(const width of [320,390])test(`${width}px each session review names the exact sign-in context without requiring a revocation`,async({page})=>{
  await page.setViewportSize({width,height:790});
  const third={...other,session_id:"33333333-3333-4333-8333-333333333333",created_at:"2026-12-10T09:00:00Z"};
  const f=await setup(page,()=>({json:[current,other,third]}));
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await page.getByRole("button",{name:"Review active sessions",exact:true}).press("Enter");
  const reviews=page.getByRole("button",{name:"Review revocation",exact:true});
  const timestamps=page.getByText(/^Started .*Expires /);
  await expect(reviews).toHaveCount(2);
  const firstDescription=await timestamps.nth(1).innerText();
  const secondDescription=await timestamps.nth(2).innerText();
  expect(firstDescription).not.toEqual(secondDescription);
  await expect(reviews.first()).toHaveAccessibleDescription(firstDescription);
  await expect(reviews.last()).toHaveAccessibleDescription(secondDescription);
  await reviews.last().press("Enter");
  const keep=page.getByRole("button",{name:"Keep session",exact:true});
  await expect(keep).toBeFocused();
  await expect(keep).toHaveAccessibleDescription(secondDescription);
  const revoke=page.getByRole("button",{name:"Confirm revocation",exact:true});
  await expect(revoke).toHaveAccessibleDescription(secondDescription);
  expect((await revoke.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await keep.press("Escape");
  await expect(reviews.last()).toBeFocused();
  expect(f.reads).toHaveLength(1);
  expect(f.writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px Profile announces verified sign-in without moving focus to sign-out`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const writes=[],sessionReads=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture"}});
    if(path.endsWith("/auth/verify-otp")){
      await pending;
      return route.fulfill({json:session});
    }
    if(path.startsWith(auth))sessionReads.push(path);
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  try{
    await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
    await expect(page.getByRole("button",{name:"Verifying code…",exact:true})).toBeFocused();
    await expect(page.getByText("Signed in",{exact:true})).toHaveCount(0);
  }finally{release();}
  const signedIn=page.getByText("Signed in",{exact:true});
  await expect(signedIn).toBeFocused();
  await expect(signedIn).toBeInViewport();
  await expect(signedIn).toHaveCSS("font-size","26px");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(writes).toEqual(["/api/v1/auth/login","/api/v1/auth/verify-otp"]);
  expect(sessionReads).toEqual([]);
});
