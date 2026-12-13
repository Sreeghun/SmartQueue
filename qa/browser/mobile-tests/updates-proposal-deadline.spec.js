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

test.use({reducedMotion:"reduce",timezoneId:"Asia/Kolkata"});
for(const width of [320,390]){
  test(`Shows the latest proposal deadline without changing an appointment at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:844});
    const early={...proposal,id:"earlier-proposal",booking_id:"other-appointment",expires_at:"2026-12-10T10:15:00Z"};
    const {writes}=await setup(page,()=>({json:[proposal,early]}));
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const expiry=page.getByText(/Latest proposal expiry:.*10 Dec 2026.*4:15 pm.*GMT\+5:30/i);
    const action=page.getByRole("button",{name:"Review appointment change",exact:true});
    await expect(expiry).toBeVisible();
    expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await action.focus();
    await expect(action).toBeFocused();
    if(width===390)await expiry.locator("..").screenshot({path:info.outputPath("synthetic-proposal-expiry.png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    await expect(page.getByText("Your appointments",{exact:true})).toBeVisible();
    expect(writes).toEqual([]);
  });
}

for(const width of [320,390])test(`${width}px returning to Updates checks the withdrawn proposal immediately without exposing stale action`,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const f=await setup(page,n=>n===1?{json:[proposal]}:held);
  await page.addStyleTag({content:'[role="button"] > [dir], [aria-live] {font-size:25px!important;line-height:1.35!important}'});
  const action=page.getByRole("button",{name:"Review appointment change",exact:true});
  const updates=page.getByRole("tab",{name:"Notifications",exact:true});
  const checking=page.getByText("Checking appointment changes.",{exact:true});
  await expect(action).toBeVisible();
  await action.scrollIntoViewIfNeeded();
  const box=await action.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  await updates.focus();
  expect(f.reads).toHaveLength(1);
  const visible=state=>page.evaluate(current=>{
    Object.defineProperty(document,"hidden",{configurable:true,get:()=>!current});
    Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>current?"visible":"hidden"});
    document.dispatchEvent(new Event("visibilitychange"));
  },state);
  try{
    await visible(false);
    await expect(action).toHaveCount(0);
    await expect(checking).toBeVisible();
    await page.clock.fastForward(1000);
    expect(f.reads).toHaveLength(1);
    const resumed=await page.evaluate(()=>Date.now());
    await visible(true);
    await expect.poll(()=>f.readTimes.length).toBe(2);
    expect(f.readTimes[1]-resumed).toBeLessThan(4000);
    await expect(action).toHaveCount(0);
    await expect(updates).toBeFocused();
  }finally{release({json:[{...proposal,status:"superseded"}]});}
  await expect(page.getByText("No pending appointment changes.",{exact:true})).toBeVisible();
  await expect(action).toHaveCount(0);
  await expect(updates).toBeFocused();
  expect(f.writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

for(const width of [320,390])test(`${width}px Updates opens the proposed-changes section while verifying the current result`,async({page})=>{
  await page.setViewportSize({width,height:790});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:[proposal]}:n===2?pending:{json:width===320?[proposal]:[]});
  const jump=page.getByRole("button",{name:"Review appointment change",exact:true});
  const heading=page.getByRole("heading",{name:"Proposed appointment changes",exact:true});
  const review=page.getByRole("button",{name:"Review proposed time",exact:true});
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  try{
    await jump.press("Enter");
    await expect(page.getByRole("tab",{name:"My Token",exact:true})).toHaveAttribute("aria-selected","true");
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(heading).toHaveCSS("font-size","26px");
    await expect(page.getByText("Checking proposed changes.",{exact:true})).toBeVisible();
    await expect(review).toHaveCount(0);
  }finally{release({json:width===320?[proposal]:[]});}
  if(width===320)await expect(review).toBeVisible();
  else await expect(page.getByText("No proposed appointment changes to review.",{exact:true})).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByRole("button",{name:"Accept new time",exact:true})).toHaveCount(0);
  expect(fixture.reads).toHaveLength(2);
  expect(fixture.writes).toEqual([]);
  await page.getByRole("tab",{name:"Home",exact:true}).press("Enter");
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  if(width===320)await expect(heading).not.toBeFocused();
  else await expect(heading).toHaveCount(0);
});
