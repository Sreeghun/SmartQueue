import {expect,test} from "@playwright/test";

const expires_at="2026-12-11T10:00:00Z",start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const sessionRef="history-320-token";
const receipt={id:"group-one",deadline:null,risk:"none",estimated_finish:end,upper_finish:end,
  items:[1,2].map(i=>({id:"booking-"+i,token_number:i,version:1,status:"confirmed",
    slot:{id:"slot-"+i,tenant_id:"history-studio",business:"Receipt Studio",service:"Sample appointment "+i,
      professional:"Sample stylist",service_id:"service-"+i,timezone:"UTC",starts_at:start}}))};
const duplicate={...receipt,items:[receipt.items[0],receipt.items[0]]};

test.use({viewport:{width:320,height:790},reducedMotion:"reduce"});

test("My bookings distinguishes invalid group receipts from empty and keeps retry focus at 320px",async({page},info)=>{
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const reads=[],writes=[];
  let queue=[],release;
  const pending=new Promise(resolve=>{release=resolve;});
  queue=[{json:{items:[]}},pending,{json:[]},{json:[receipt]}];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:{session_id:sessionRef,user_id:"synthetic-person",
      expires_at,can_use_operations:false,can_use_queue:false}});
    if(path.endsWith("/schedule/booking-groups")){
      expect(req.headers()["x-winterfell-session"]).toBe(sessionRef);
      reads.push(path);
      return route.fulfill(await(queue.shift()??{json:[receipt]}));
    }
    if(path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book#my-bookings");
  const history=page.getByRole("region",{name:"Private group receipts"});
  await history.getByRole("button",{name:"View group bookings"}).focus();
  await page.keyboard.press("Enter");
  const retry=history.getByRole("button",{name:"Retry group bookings"});
  await expect(history.getByRole("alert")).toHaveText("Could not load group bookings.");
  await expect(retry).toBeFocused();
  await expect(history.getByText("No group appointments booked yet.")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await history.screenshot({path:info.outputPath("winterfell-group-history-recovery.png"),animations:"disabled",
    style:"nextjs-portal{display:none}header.sq-nav{visibility:hidden}"});
  try{
    await page.keyboard.press("Enter");
    const checking=history.getByRole("button",{name:"Checking group bookings"});
    await expect(history.getByRole("status")).toHaveText("Loading group bookings…");
    await expect(checking).toBeFocused();
    await expect(checking).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect.poll(()=>reads.length).toBe(2);
    await expect(history.getByRole("alert")).toHaveCount(0);
  }finally{release({json:[duplicate]});}

  await expect(history.getByRole("alert")).toHaveText("Could not load group bookings.");
  await expect(history.getByText(/Receipt Studio/)).toHaveCount(0);
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(history.getByText("No group appointments booked yet.")).toBeVisible();
  const hide=history.getByRole("button",{name:"Hide group bookings"});
  await expect(hide).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await history.getByText(/Receipt Studio · 2 appointments/).click();
  await expect(history.getByRole("button",{name:"Cancel entire group"})).toBeVisible();
  expect(writes).toEqual([]);
});

test("only changed booking versions invalidate group actions and safe refresh restores the expanded detail",async({page})=>{
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  let groupReads=0,bookingReads=0,release,recheck,changed=false,unreadable=false;
  const pending=new Promise(resolve=>{release=resolve;});
  const third=new Promise(resolve=>{recheck=resolve;});
  const currentRows=receipt.items.map(item=>({...item,source:"self",ahead:null,risk:"none",deadline:null,actual_finish:null,
    slot:{...item.slot,estimated_start:start,estimated_finish:end,upper_finish:end,ends_at:end,allocation:"appointment"}}));
  const updated=[{...currentRows[0],version:2,status:"cancelled"},currentRows[1]];
  await page.route("**/api/v1/**",async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:{session_id:sessionRef,user_id:"stable-person",
      expires_at,can_use_operations:false,can_use_queue:false}});
    if(path.endsWith("/schedule/booking-groups"))return route.fulfill(++groupReads===1?{json:[receipt]}:groupReads===2?await pending:await third);
    if(path.endsWith("/schedule/bookings")){
      bookingReads++;
      // An unchanged poll can return the rows in a different order.
      return route.fulfill({json:unreadable?[null]:changed?updated:bookingReads===1?currentRows:[...currentRows].reverse()});
    }
    if(path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book#my-bookings");
  await expect(page.getByRole("heading",{name:"Sample appointment 1",exact:true})).toBeVisible();
  const history=page.getByRole("region",{name:"Private group receipts"});
  await history.getByRole("button",{name:"View group bookings"}).click();
  await history.getByText(/Receipt Studio · 2 appointments/).click();
  const cancel=history.getByRole("button",{name:"Cancel entire group"});
  await expect(cancel).toBeVisible();
  await cancel.focus();
  await page.keyboard.press("Enter");
  const cancelReview=history.getByRole("button",{name:"Confirm group cancellation"});
  await expect(cancelReview).toBeVisible();
  await page.clock.fastForward(20_000);
  await expect.poll(()=>bookingReads).toBeGreaterThanOrEqual(2);
  await expect(cancelReview).toBeVisible();
  expect(groupReads).toBe(1);
  try{
    changed=true;
    await page.clock.fastForward(20_000);
    await expect.poll(()=>groupReads).toBe(2);
    await expect(history.getByRole("status")).toHaveText("Loading group bookings…");
    await expect(cancelReview).toHaveCount(0);
    await expect(history.getByText("Sample appointment 1 · Myself")).toHaveCount(0);
  }finally{release({json:[{...receipt,items:updated}]});}
  await expect(history.getByText("WF-0001 · cancelled",{exact:true})).toBeVisible();
  await expect(cancel).toHaveCount(0);
  try{
    unreadable=true;
    await page.clock.fastForward(20_000);
    await expect.poll(()=>groupReads).toBe(3);
    await expect(page.locator("#my-bookings").getByRole("alert")).toContainText("Appointment history could not be read.");
    await expect(history.getByRole("status")).toHaveText("Loading group bookings…");
    await expect(history.getByText("WF-0001 · cancelled",{exact:true})).toHaveCount(0);
  }finally{recheck({json:[{...receipt,items:updated}]});}
  await expect(history.getByText("WF-0001 · cancelled",{exact:true})).toBeVisible();
});
