import {expect,test} from "@playwright/test";

const service="Long consultation and preventive treatment planning with a detailed independent follow-up";
const baseOffer={id:"sample-offer",slot_id:"sample-slot",service_id:"sample-service",business:"Synthetic Community Care Studio",service,
  branch_name:"Synthetic North and Central Branch",starts_at:"2026-12-11T10:00:00Z",expires_at:"2026-12-10T12:00:00Z",
  timezone:"Asia/Kolkata",status:"offered",version:1};
const endpoint="/api/v1/appointment-waitlist/offers";
const session={access_token:"sample-offer-review-token",user_id:"fixture-account",expires_at:"2026-12-11T10:00:00Z"};

async function setup(page,save,list,advanceClock=false,decline){
  const now=new Date("2026-12-10T10:00:00Z");
  if(advanceClock)await page.clock.install({time:now});else await page.clock.setFixedTime(now);
  const changes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path===endpoint)return route.fulfill(list?list():{json:{items:[baseOffer]}});
    if(path===endpoint+"/"+baseOffer.id+"/decline"&&decline){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      return route.fulfill(await decline(req));
    }
    if(path===endpoint+"/"+baseOffer.id+"/accept"){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      changes.push({body:req.postDataJSON(),key:req.headers()["idempotency-key"]});
      return route.fulfill(await save(changes.length));
    }
    if(path.includes("/schedule/")||path.endsWith("/account/favorites"))return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("test@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Explore"}).click();
  await page.getByRole("button",{name:"See appointment offers",exact:true}).click();
  const review=page.getByRole("button",{name:"Review offer for "+service,exact:true});
  await expect(review).toBeVisible();
  return {changeCount:()=>changes.length,changes,review};
}
async function reachable(button){
  await button.evaluate(node=>node.scrollIntoView({block:"center"}));
  const size=await button.boundingBox();
  expect(size.height).toBeGreaterThanOrEqual(44);
  expect(size.width).toBeGreaterThanOrEqual(44);
  expect(await button.evaluate(node=>{
    const r=node.getBoundingClientRect();
    const target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return r.left>=0&&r.right<=innerWidth+1&&!!target&&node.contains(target)&&node.scrollWidth<=node.clientWidth;
  })).toBe(true);
}

test.use({reducedMotion:"reduce"});

test("320px long offer keeps keyboard on review, safe Back and explicit confirmation without a write",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  const {review,changes}=await setup(page);
  await page.addStyleTag({content:"html{font-size:200%}"});
  await reachable(review);
  await expect(review).toHaveText("Review offer");
  await review.focus();await page.keyboard.press("Enter");
  const back=page.getByRole("button",{name:"Back without booking",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm appointment for "+service,exact:true});
  await expect(back).toBeVisible();
  await expect(back).toBeFocused();
  await expect(confirm).toHaveText("Confirm appointment");
  expect(changes).toEqual([]);
  await expect(page.getByText(/Confirming reserves this exact appointment/)).toBeVisible();
  await reachable(back);await reachable(confirm);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({path:info.outputPath("winterfell-mobile-offer-review-320.png"),animations:"disabled"});
  await page.keyboard.press("Enter");
  await expect(review).toBeFocused();
  await expect(confirm).toHaveCount(0);
  expect(changes).toEqual([]);
});

test.describe("touch browser",()=>{
  test.use({hasTouch:true});
  test("390px touch review leaves long offer details readable and a single explicit acceptance",async({page})=>{
    await page.setViewportSize({width:390,height:844});
    let release;const held=new Promise(resolve=>{release=resolve;});
    const f=await setup(page,()=>held);
    await page.addStyleTag({content:"html{font-size:150%}"});
    await f.review.tap();
    const confirm=page.getByRole("button",{name:"Confirm appointment for "+service,exact:true});
    const back=page.getByRole("button",{name:"Back without booking",exact:true});
    await expect(confirm).toBeVisible();
    expect(f.changes).toEqual([]);
    await reachable(back);await reachable(confirm);
    await confirm.tap();
    try{
      await expect.poll(f.changeCount).toBe(1);
      await expect(confirm).toBeDisabled();
      expect(f.changes[0].body).toEqual({expected_version:baseOffer.version});
      expect(f.changes[0].key).toBeTruthy();
    }finally{release({status:409,json:{code:"OFFER_EXPIRED"}});}
    await expect(page.getByText("This offer expired.",{exact:true})).toBeVisible();
    expect(f.changes).toHaveLength(1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

for(const width of [320,390]){
  test(width+"px polling failure hides stale review and recovery is read-only",async({page})=>{
    await page.setViewportSize({width,height:844});
    let state="ready";
    const f=await setup(page,undefined,()=>state==="unavailable"
      ?{status:503,json:{message:"Synthetic unavailability"}}
      :{json:{items:[{...baseOffer,version:state==="recovered"?2:1}]}},true);
    await page.addStyleTag({content:'[role="button"] > * {font-size:26px !important}'});
    await f.review.click();
    const confirm=page.getByRole("button",{name:"Confirm appointment for "+service,exact:true});
    await expect(confirm).toBeVisible();
    state="unavailable"; await page.clock.runFor(20000);
    await expect(page.getByText("Could not refresh your appointment offers. Try refreshing.",{exact:true})).toBeVisible();
    await expect(confirm).toHaveCount(0);
    state="recovered"; await page.clock.runFor(20000);
    await expect(f.review).toBeVisible();
    await expect(page.getByText("Could not refresh your appointment offers. Try refreshing.",{exact:true})).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    expect(f.changes).toEqual([]);
  });
}

test("definitive acceptance conflict does not redisplay stale actions if refresh fails",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let unavailable=false;
  const f=await setup(page,()=>{unavailable=true;return {status:409,json:{code:"CUSTOMER_OVERLAP"}};},
    ()=>unavailable?{status:503,json:{message:"Synthetic unavailability"}}:{json:{items:[baseOffer]}});
  await f.review.click();
  const confirm=page.getByRole("button",{name:"Confirm appointment for "+service,exact:true});
  await confirm.click();
  await expect(page.getByText("You already have an overlapping appointment.",{exact:true})).toBeVisible();
  await expect(f.review).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect(f.changes).toHaveLength(1);
});

for(const width of [320,390])for(const stalled of [false,true])test(`An unverified offer decline (${stalled?"timeout":"unusable reply"}) cannot apply stale actions at ${width}`,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release,rechecked=false,reads=0;
  const pending=new Promise(resolve=>{release=resolve;});
  const declines=[];
  const result={...baseOffer,version:2,status:"declined"};
  const f=await setup(page,undefined,()=>{reads++;return {json:{items:[rechecked&&width===320?result:baseOffer]}};},stalled,req=>{
    declines.push({method:req.method(),body:req.postDataJSON()});
    return pending;
  });
  const decline=page.getByRole("button",{name:"Decline offer for "+service,exact:true});
  const refresh=page.getByRole("button",{name:"Refresh appointment offers",exact:true});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await reachable(decline);
  await decline.focus();
  const before=reads;
  try{
    await page.keyboard.press("Enter");
    const keep=page.getByRole("button",{name:"Keep offer",exact:true});
    await expect(keep).toBeFocused();
    expect(declines).toEqual([]);
    if(width===390)await page.screenshot({path:test.info().outputPath("mobile-keep-offer.png")});
    await page.keyboard.press("Enter");
    await expect(decline).toBeFocused();
    expect(declines).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(keep).toBeFocused();
    const confirm=page.getByRole("button",{name:"Confirm decline for "+service,exact:true});
    await reachable(confirm);
    await confirm.focus();
    await page.keyboard.press("Enter");
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>declines.length).toBe(1);
    if(stalled){
      await page.clock.fastForward(8_500);
      await expect(page.getByText(/Could not confirm the decline/)).toBeVisible();
      await expect(confirm).toHaveCount(0);
      await expect(refresh).toBeFocused();
      expect(reads).toBe(before);
    }
  }finally{release(stalled?{json:result}:width===320?{json:{...result,id:"wrong-offer"}}:{status:503,json:{}});}
  await expect(page.getByText(/Could not confirm the decline/)).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(f.review).toHaveCount(0);
  await expect(decline).toHaveCount(0);
  await expect(page.getByText(/Offer declined\. No appointment/)).toHaveCount(0);
  expect(reads).toBe(before);
  rechecked=true;
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Could not confirm the decline/)).toHaveCount(0);
  await expect(refresh).toBeFocused();
  if(width===320)await expect(page.getByText("Declined",{exact:true})).toBeVisible();
  else await expect(f.review).toBeVisible();
  expect(declines).toEqual([{method:"PATCH",body:{expected_version:1}}]);
  expect(f.changes).toEqual([]);
  expect(reads).toBe(before+1);
});
