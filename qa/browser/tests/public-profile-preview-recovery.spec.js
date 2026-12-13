import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
const profile={id,name:"Synthetic preview studio",category:"salon",description:"Sample public profile",
  locality:"",timezone:"Asia/Kolkata",rating:null,rating_count:0};
const starts_at="2026-12-12T11:00:00Z";
const branch={name:"Central",timezone:profile.timezone,next_appointment:starts_at};
const time={id:"slot",tenant_id:id,service:"Sample cut",professional:"Sample stylist",professional_id:professional,
  branch_name:branch.name,timezone:profile.timezone,starts_at,allocation:"appointment",available:true,published:true};

async function setup(page,fixtures){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const reads={profile:0,branches:0,appointments:0},writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    expect(req.headers()["x-winterfell-session"]).toBeUndefined();
    expect(req.headers().cookie).toBeUndefined();
    if(path.endsWith("/profile")){reads.profile++;return route.fulfill({json:profile});}
    if(path.endsWith("/branches"))return route.fulfill({json:fixtures.branches?.[reads.branches++]??[]});
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:fixtures.appointments?.[reads.appointments++]??[]});
    return route.fulfill({status:404,json:{}});
  });
  return {reads,writes};
}

test.use({viewport:{width:320,height:790},reducedMotion:"reduce"});

test("malformed public previews retry independently without reporting empty or restoring unsafe links",async({page},info)=>{
  const {reads,writes}=await setup(page,{branches:[[null],[]],appointments:[{items:[]},[time]]});
  await page.goto(`/business/${id}`);
  const branches=page.getByRole("region",{name:"Branches with published availability"});
  const appointments=page.getByRole("region",{name:"Upcoming published times"});
  await expect(page.getByRole("heading",{name:profile.name})).toBeVisible();
  await expect(branches.getByRole("alert")).toHaveText("Could not load public branches right now.");
  await expect(appointments.getByRole("alert")).toHaveText("Appointment availability is temporarily unavailable.");
  await expect(branches.getByText("No branch appointments are currently listed.")).toHaveCount(0);
  await expect(appointments.getByText("No available appointments are currently published.")).toHaveCount(0);
  await expect(appointments.getByRole("link",{name:"Browse other appointments"})).toHaveAttribute("href","/book#discover");
  const branchRetry=branches.getByRole("button",{name:"Retry branches"});
  await branchRetry.focus();
  expect((await branchRetry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await branches.screenshot({path:info.outputPath("winterfell-public-branch-preview-retry.png"),animations:"disabled",
    style:"nextjs-portal{display:none}"});
  await page.keyboard.press("Enter");
  await expect(branches.getByText("No branch appointments are currently listed.")).toBeVisible();
  await expect(branches).toBeFocused();
  expect(reads).toEqual({profile:1,branches:2,appointments:1});
  await appointments.getByRole("button",{name:"Retry availability"}).click();
  await expect(appointments.getByText(time.service,{exact:true})).toBeVisible();
  await expect(appointments.getByRole("link",{name:"Go to appointment booking"})).toHaveAttribute("href",/\/book\?business=/);
  expect(reads).toEqual({profile:1,branches:2,appointments:2});
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("malformed branch appointment times never hide valid branch facts or become bookable",async({page})=>{
  const {reads,writes}=await setup(page,{branches:[[branch]],
    appointments:[[{...time,timezone:"Invalid/Zone"}],[],[]]});
  await page.goto(`/business/${id}/branches/${Buffer.from(branch.name).toString("hex")}`);
  await expect(page.getByRole("heading",{name:branch.name})).toBeVisible();
  await expect(page.getByText("Branch appointment preview unavailable or expired.")).toBeVisible();
  await expect(page.getByText(/No matching branch times/)).toHaveCount(0);
  await expect(page.getByRole("link",{name:"Go to appointment booking"})).toHaveCount(0);
  await expect(page.getByRole("link",{name:"Browse other appointments"})).toHaveAttribute("href","/book#discover");
  await page.getByRole("button",{name:"Refresh branch appointments"}).click();
  await expect(page.getByText(/No matching branch times/)).toBeVisible();
  await expect(page.getByRole("heading",{name:branch.name})).toBeVisible();
  expect(reads).toEqual({profile:1,branches:1,appointments:3});
  expect(writes).toEqual([]);
});

test("malformed professional availability distinguishes retry from the verified empty preview",async({page})=>{
  const {reads,writes}=await setup(page,{appointments:[[{...time,professional:{label:"Render risk"}}],[]]});
  await page.goto(`/business/${id}/professionals/${professional}`);
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Could not load appointments right now.");
  await expect(page.getByRole("heading",{name:"No times shown for this professional"})).toHaveCount(0);
  await page.getByRole("button",{name:"Retry availability"}).click();
  await expect(page.getByRole("heading",{name:"No times shown for this professional"})).toBeVisible();
  expect(reads).toEqual({profile:1,branches:0,appointments:2});
  expect(writes).toEqual([]);
});

for(const width of [320,390])test(`expired business booking context returns keyboard focus at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:850});
  const {reads,writes}=await setup(page,{branches:[[branch]],appointments:[[time],[time]]});
  await page.goto(`/business/${id}`);
  await page.addStyleTag({content:"html{font-size:150%}"});
  const preview=page.getByRole("region",{name:"Upcoming published times"});
  const booking=preview.getByRole("link",{name:"Go to appointment booking"});
  await expect(booking).toHaveAttribute("href",/\/book\?business=/);
  await booking.focus();
  await page.clock.fastForward(61_000);
  await expect(preview).toBeFocused();
  await expect(booking).toHaveCount(0);
  await expect(preview.getByRole("link",{name:"Browse other appointments"})).toHaveAttribute("href","/book#discover");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(reads.appointments).toBe(1);
  if(width===390)await preview.screenshot({path:info.outputPath("winterfell-public-booking-preview-expired.png"),
    animations:"disabled"});
  await page.keyboard.press("Tab");
  await expect(preview.getByRole("button",{name:"Refresh availability"})).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(booking).toHaveAttribute("href",/\/book\?business=/);
  expect(reads.appointments).toBe(2);
  expect(writes).toEqual([]);
});

for(const [width,zoom] of [[320,200],[390,175]])test(`expiry keeps focus in the professional profile at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:790});
  const {reads,writes}=await setup(page,{appointments:[[time],[time]]});
  await page.goto(`/business/${id}/professionals/${professional}`);
  const link=page.getByRole("link",{name:"Go to appointment booking"});
  await expect(link).toHaveAttribute("href",/\/book\?business=/);
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
  await link.focus();
  await expect(link).toBeFocused();
  await page.clock.fastForward(61_000);
  const preview=page.getByRole("region",{name:"Professional profile",exact:true});
  await expect(preview).toBeFocused();
  await expect(link).toHaveCount(0);
  const refresh=preview.getByRole("button",{name:"Refresh availability"});
  await expect(refresh).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(refresh).toBeFocused();
  expect(reads.appointments).toBe(1);
  await page.keyboard.press("Enter");
  await expect(link).toHaveAttribute("href",/\/book\?business=/);
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole("region",{name:"Upcoming published times",exact:true})).toBeFocused();
  expect(reads.appointments).toBe(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(writes).toEqual([]);
});

test("expiry of branch hours and booking context returns focus to main",async({page})=>{
  const {writes}=await setup(page,{branches:[[branch]],appointments:[[time]]});
  await page.goto(`/business/${id}/branches/${Buffer.from(branch.name).toString("hex")}`);
  const link=page.getByRole("link",{name:"Go to appointment booking"});
  await expect(link).toHaveAttribute("href",/\/book\?business=/);
  await link.focus();
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("main")).toBeFocused();
  await expect(link).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Refresh branch",exact:true})).toBeVisible();
  expect(writes).toEqual([]);
});
