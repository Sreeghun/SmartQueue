import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const sessionRef="private-history-recovery";
const booking={id:"booking-fixture",token_number:42,status:"confirmed",source:"self",version:1,risk:"none",deadline:null,
  ahead:null,slot:{id:"slot-fixture",tenant_id:"history-studio",business:"Recovery Studio",service:"Synthetic appointment",
    professional:"Sample stylist",service_id:"service-fixture",timezone:"UTC",allocation:"appointment",starts_at:start,
    ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end}};
const session={session_id:sessionRef,user_id:"synthetic-person",expires_at:"2026-12-11T10:00:00Z",
  can_use_operations:false,can_use_queue:false};
const catalogPath="/api/v1/schedule/catalog";
const historyPath="/api/v1/schedule/bookings";

async function setup(page,respond){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const writes=[];
  let historyReads=0,catalogReads=0;
  await page.route("**/api/v1/**",async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=="GET")writes.push(path);
    if(path==="/api/v1/auth/web/session")return route.fulfill({json:session});
    if(path===historyPath){
      expect(request.headers()["x-winterfell-session"]).toBe(sessionRef);
      return route.fulfill(await respond(++historyReads));
    }
    if(path===catalogPath)catalogReads++;
    if(path==="/api/v1/appointment-waitlist")return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  return {writes,historyReads:()=>historyReads,catalogReads:()=>catalogReads};
}

test.use({reducedMotion:"reduce"});

test("320px malformed or failed reads keep last-known history read-only until explicit verified recovery",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:[booking]}:
    n===2?{json:[{...booking,slot:{...booking.slot,service:{untrusted:true}}}]}:
    n===3?pending:{json:[]});
  await page.goto("/book#my-bookings");
  const history=page.locator("#my-bookings");
  const refresh=history.getByRole("button",{name:"Refresh",exact:true});
  const card=history.getByRole("article").filter({hasText:booking.slot.service});
  const cancel=card.getByRole("button",{name:"Cancel booking",exact:true});
  await expect(cancel).toBeVisible();
  await cancel.focus();
  await page.clock.fastForward(20_000);
  const failure=history.getByRole("alert");
  await expect(failure).toContainText("Refresh before making changes.");
  await expect(failure).toContainText("Appointment history could not be read.");
  await expect(refresh).toBeFocused();
  await expect(card.getByRole("heading",{name:booking.slot.service})).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await expect(card.getByRole("button",{name:/Change appointment|QR|Check-in/i})).toHaveCount(0);
  await expect(history.getByText("No appointments booked yet.")).toHaveCount(0);
  expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await refresh.evaluate(element=>element.closest(".sq-section-head").scrollIntoView({block:"start"}));
  await page.screenshot({path:info.outputPath("winterfell-single-appointment-history-retry.png"),animations:"disabled",
    style:"nextjs-portal{display:none}header.sq-nav{visibility:hidden}"});

  const readsBefore=fixture.catalogReads();
  try{
    await page.keyboard.press("Enter");
    await expect(history.getByRole("status")).toContainText("Refreshing your appointments");
    await expect(refresh).toBeDisabled();
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(fixture.historyReads).toBe(3);
    await expect(cancel).toHaveCount(0);
  }finally{release({status:503,json:{message:"Synthetic history outage."}});}
  await expect(failure).toHaveText("Could not refresh appointments. Refresh before making changes.");
  await page.keyboard.press("Enter");
  await expect(history.getByText("No appointments booked yet.")).toBeVisible();
  await expect(refresh).toBeFocused();
  expect(fixture.catalogReads()).toBe(readsBefore);
  expect(fixture.writes).toEqual([]);
});

test("390px keyboard refresh supersedes an in-flight poll and cannot revive its older private row",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let release,finished;
  const pending=new Promise(resolve=>{release=resolve;}),lateDone=new Promise(resolve=>{finished=resolve;});
  const fixture=await setup(page,async n=>{
    if(n===1)return {json:[booking]};
    if(n===2){await pending;finished();return {json:[booking]};}
    return {json:[]};
  });
  await page.goto("/book#my-bookings");
  const history=page.locator("#my-bookings"),refresh=history.getByRole("button",{name:"Refresh",exact:true});
  await expect(history.getByRole("heading",{name:booking.slot.service})).toBeVisible();
  try{
    await page.clock.fastForward(20_000);
    await expect.poll(fixture.historyReads).toBe(2);
    const aborted=page.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname===historyPath});
    await refresh.focus();
    await page.keyboard.press("Enter");
    await aborted;
    await expect(history.getByText("No appointments booked yet.")).toBeVisible();
  }finally{release();}
  await lateDone;
  await expect(history.getByRole("heading",{name:booking.slot.service})).toHaveCount(0);
  await expect(refresh).toBeFocused();
  expect(fixture.writes).toEqual([]);
});
