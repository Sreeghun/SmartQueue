import {expect,test} from "@playwright/test";

const date="2026-12-09",start=date+"T10:00:00Z",end=date+"T10:30:00Z";
const booking={id:"fixture-completed",token_number:42,status:"completed",version:1,source:"self",risk:"none",deadline:null,ahead:null,
  slot:{id:"slot",tenant_id:"sample-studio",service_id:"sample-service",business:"Synthetic Studio",service:"Sample completed visit",
    professional:"Sample stylist",timezone:"UTC",allocation:"appointment",category:"salon",specialty:"Styling",
    available:true,published:true,duration_min:30,buffer_min:0,starts_at:start,ends_at:end,
    estimated_start:start,estimated_finish:end,upper_finish:end}};
const incomplete={...booking,id:"fixture-upcoming",token_number:43,status:"confirmed",slot:{...booking.slot,service:"Sample incomplete visit"}};
const session={access_token:"fixture-rating-session",user_id:"fixture-customer",expires_at:"2026-12-11T10:00:00Z"};
const ratingPath="/api/v1/account/ratings/"+booking.id;

async function setup(page,read,save){
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const reads=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:[booking,incomplete]});
    if(path===ratingPath){
      const authorization=req.headers().authorization;
      expect(authorization).toBe("Bearer "+session.access_token);
      if(req.method()==="GET"){
        reads.push(authorization);
        return route.fulfill(await read(reads.length));
      }
      writes.push({method:req.method(),body:req.postDataJSON()});
      return route.fulfill(await save(writes.length));
    }
    if(path.startsWith("/api/v1/account/ratings/"))throw new Error("Non-completed visit asked to load a rating");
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
  await page.getByRole("tab",{name:"My Token"}).click();
  await page.getByRole("button",{name:/Show past appointments/}).click();
  await expect(page.getByText(booking.slot.service,{exact:true})).toBeVisible();
  return {reads,writes};
}

test.use({reducedMotion:"reduce"});

test("320px opt-in rating avoids history fan-out, rejects bad GET and keeps keyboard retry focused",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:{stars:"5"}}:pending);
  const open=page.getByRole("button",{name:"Rate completed visit",exact:true});
  await expect(open).toHaveCount(1);
  expect(fixture.reads).toEqual([]);
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Rating unavailable. Check again.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Save rating",exact:true})).toHaveCount(0);
  const again=page.getByRole("button",{name:"Check rating again",exact:true});
  await again.focus();
  expect((await again.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await again.evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-mobile-rating-recovery.png"),animations:"disabled"});
  try{
    await page.keyboard.press("Enter");
    await expect(again).toHaveAttribute("aria-busy","true");
    await expect(again).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(2);
  }finally{release({json:{stars:null}});}
  await expect(page.getByText("Choose a rating from 1 to 5 stars.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Save rating",exact:true})).toBeDisabled();
  await expect(again).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(fixture.writes).toEqual([]);
});

test.describe("touch browser",()=>{
  test.use({hasTouch:true});
  test("390px touch choices require a confirmed save; uncertain write never replays",async({page})=>{
    await page.setViewportSize({width:390,height:844});
    const f=await setup(page,n=>({json:{stars:n===1?2:4}}),n=>({json:{stars:n===1?3:5}}));
    await page.addStyleTag({content:"html{zoom:1.25}"});
    await page.getByRole("button",{name:"Rate completed visit",exact:true}).tap();
    const pick=n=>page.getByRole("button",{name:n+" out of 5 stars",exact:true});
    const save=page.getByRole("button",{name:"Save rating",exact:true});
    await expect(pick(2)).toHaveAttribute("aria-pressed","true");
    await pick(4).tap();
    await save.tap();
    await expect(page.getByText("Rating change not confirmed. Check before saving again.")).toBeVisible();
    await expect(save).toHaveCount(0);
    expect(f.reads).toHaveLength(1);
    const retry=page.getByRole("button",{name:"Check rating again",exact:true});
    await retry.tap();
    await expect(pick(4)).toHaveAttribute("aria-pressed","true");
    await expect(save).toBeDisabled();
    expect(f.writes).toEqual([{method:"POST",body:{stars:4}}]);
    await pick(5).tap();
    await save.tap();
    await expect(page.getByText("Verified rating saved.",{exact:true})).toBeVisible();
    expect(f.writes).toEqual([{method:"POST",body:{stars:4}},{method:"POST",body:{stars:5}}]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    await page.getByRole("button",{name:"Hide visit rating",exact:true}).tap();
    await expect(save).toHaveCount(0);
    expect(f.reads).toHaveLength(2);
  });
});

test("320px keyboard save acknowledges the committed rating and editing clears the previous confirmation",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  const fixture=await setup(page,()=>({json:{stars:2}}),()=>({json:{stars:4}}));
  await page.addStyleTag({content:"html{zoom:1.25}"});
  await page.getByRole("button",{name:"Rate completed visit",exact:true}).click();
  await expect(page.getByText("Saved rating: 2 out of 5 stars",{exact:true})).toBeVisible();
  const pick=n=>page.getByRole("button",{name:n+" out of 5 stars",exact:true});
  const save=page.getByRole("button",{name:"Save rating",exact:true});
  await pick(4).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Selected rating: 4 out of 5 stars",{exact:true})).toBeVisible();
  expect(fixture.writes).toEqual([]);
  await save.focus();
  await page.keyboard.press("Enter");
  const confirmed=page.getByText("Verified rating saved.",{exact:true});
  await expect(confirmed.locator("..")).toBeFocused();
  await expect(page.getByText("Saved rating: 4 out of 5 stars",{exact:true})).toBeVisible();
  await expect(save).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  await confirmed.evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-mobile-rating-committed.png"),animations:"disabled"});
  await pick(5).click();
  await expect(confirmed).toHaveCount(0);
  await expect(page.getByText("Selected rating: 5 out of 5 stars",{exact:true})).toBeVisible();
  expect(fixture.writes).toEqual([{method:"POST",body:{stars:4}}]);
});

for(const width of [320,390])test(`${width}px discards an unsaved rating without reading or writing`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  const saved=width===320?null:2;
  const fixture=await setup(page,()=>({json:{stars:saved}}));
  await page.addStyleTag({content:"html{zoom:1.25}"});
  await page.getByRole("button",{name:"Rate completed visit",exact:true}).click();
  const pick=n=>page.getByRole("button",{name:n+" out of 5 stars",exact:true});
  const save=page.getByRole("button",{name:"Save rating",exact:true});
  await pick(4).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Selected rating: 4 out of 5 stars",{exact:true})).toBeVisible();
  if(saved)await expect(page.getByText("Saved rating: 2 out of 5 stars",{exact:true})).toBeVisible();
  const discard=page.getByRole("button",{name:"Discard unsaved rating",exact:true});
  await expect(discard).toBeVisible();
  await expect(discard).toBeEnabled();
  expect((await discard.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await discard.focus();
  if(saved){
    await discard.evaluate(node=>node.scrollIntoView({block:"center"}));
    await page.screenshot({path:info.outputPath("winterfell-mobile-rating-draft.png"),animations:"disabled"});
  }
  await page.keyboard.press("Enter");
  await expect(pick(saved??1)).toBeFocused();
  await expect(pick(4)).toHaveAttribute("aria-pressed","false");
  await expect(discard).toHaveCount(0);
  await expect(save).toBeDisabled();
  if(saved)await expect(pick(saved)).toHaveAttribute("aria-pressed","true");
  else await expect(page.getByText("Choose a rating from 1 to 5 stars.",{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  expect(fixture.reads).toHaveLength(1);
  expect(fixture.writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px rating save timeout requires a fresh read without automatically replaying`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>({json:{stars:n===1?2:4}}),()=>held);
  await page.addStyleTag({content:"html{zoom:1.25}"});
  await page.getByRole("button",{name:"Rate completed visit",exact:true}).click();
  const save=page.getByRole("button",{name:"Save rating",exact:true});
  const retry=page.getByRole("button",{name:"Check rating again",exact:true});
  await expect(save).toBeDisabled();
  await page.getByRole("button",{name:"4 out of 5 stars",exact:true}).click();
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  try{
    await save.focus();
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.writes.length).toBe(1);
    await expect(page.getByRole("button",{name:"Saving rating…",exact:true})).toBeVisible();
    await page.clock.fastForward(10_000);
    await expect(retry).toBeFocused();
    await expect(page.getByText("Rating change not confirmed. Check before saving again.")).toBeVisible();
    await expect(save).toHaveCount(0);
    expect(fixture.reads).toHaveLength(1);
    release({json:{stars:4}});
    await expect(page.getByText("Verified rating saved.",{exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===390)await retry.locator("..").screenshot({path:info.outputPath("winterfell-rating-save-recheck.png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    await expect(page.getByText("Saved rating: 4 out of 5 stars",{exact:true})).toBeVisible();
    await expect(save).toBeDisabled();
    expect(fixture.reads).toHaveLength(2);
    expect(fixture.writes).toEqual([{method:"POST",body:{stars:4}}]);
  }finally{release({json:{stars:4}});}
});

for(const width of [320,390])test(`A stalled rating recheck offers another read without guessing the old rating at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release;const stalled=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{status:503,json:{}}:n===2?stalled:{json:{stars:2}});
  await page.addStyleTag({content:"html{zoom:1.25}"});
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const retry=page.getByRole("button",{name:"Check rating again",exact:true});
  const save=page.getByRole("button",{name:"Save rating",exact:true});
  const message=page.getByRole("alert").filter({hasText:"Checking the rating took too long. Try again."});
  await page.getByRole("button",{name:"Rate completed visit",exact:true}).press("Enter");
  await expect(retry).toBeVisible();
  let aborted=false;
  page.on("requestfailed",request=>{
    if(new URL(request.url()).pathname===ratingPath&&request.method()==="GET")aborted=true;
  });
  try{
    await retry.press("Enter");
    await expect(retry).toHaveAttribute("aria-busy","true");
    await expect(retry).toBeFocused();
    await expect(page.getByText("Checking rating…",{exact:true})).toBeVisible();
    await expect(save).toHaveCount(0);
    await retry.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(2);
    await page.clock.fastForward(10_001);
    await expect(message).toBeVisible();
    await expect.poll(()=>aborted).toBe(true);
    await expect(retry).toBeFocused();
    await expect(page.getByText("Checking rating…",{exact:true})).toHaveCount(0);
    await expect(save).toHaveCount(0);
    release({json:{stars:5}});
    await expect(page.getByText(/Saved rating: 5 out of 5 stars/)).toHaveCount(0);
    const box=await retry.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    await page.keyboard.press("Enter");
    await expect(page.getByText("Saved rating: 2 out of 5 stars",{exact:true})).toBeVisible();
    await expect(message).toHaveCount(0);
    await expect(save).toBeDisabled();
    expect(fixture.reads).toHaveLength(3);
    expect(fixture.writes).toEqual([]);
  }finally{
    release({json:{stars:5}});
    await page.unrouteAll({behavior:"wait"});
  }
});
