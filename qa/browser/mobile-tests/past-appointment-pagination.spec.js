import {expect,test} from "@playwright/test";

const session={access_token:"synthetic-history-session",user_id:"synthetic-customer",expires_at:"2026-12-12T10:00:00Z"};
function booking(day){
  const start="2026-12-"+String(day).padStart(2,"0")+"T10:00:00Z";
  const end=start.replace("10:00","10:30");
  return {id:"history-"+day,token_number:day,status:"completed",version:1,source:"self",risk:"none",deadline:null,ahead:null,
    slot:{id:"slot-"+day,tenant_id:"sample-studio",service_id:"sample-service",business:"Synthetic Studio",
      service:"Sample completed visit "+day,professional:"Sample stylist",timezone:"UTC",allocation:"appointment",
      category:"salon",specialty:"Styling",available:true,published:true,duration_min:30,buffer_min:0,starts_at:start,
      ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end}};
}

test.use({reducedMotion:"reduce"});

for(const width of [320,390])test("past history pages stay explicit and read-only at "+width+"px",async({page},info)=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-11T10:00:00Z"));
  const privateRequests=[];
  let phase="initial",release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/bookings")){
      privateRequests.push([req.method(),path]);
      if(phase==="held"){await held;return route.fulfill({status:503,json:{}});}
      return route.fulfill({json:Array.from({length:8},(_,i)=>booking(i+1))});
    }
    if(path.includes("/account/ratings/")||req.method()!=="GET")privateRequests.push([req.method(),path]);
    return route.fulfill({json:path.includes("/schedule/")||path.endsWith("/account/favorites")?[]:{items:[]}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("history@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token"}).click();
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const disclosure=page.getByRole("button",{name:/Show past appointments/});
  const latest=page.getByRole("heading",{name:/Sample completed visit/});
  await expect(disclosure).toHaveAttribute("aria-expanded","false");
  const initialRequests=privateRequests.slice();
  await disclosure.focus();
  await page.keyboard.press("Enter");
  await expect(latest).toHaveText(["8","7","6","5","4"].map(n=>"Sample completed visit "+n));
  await expect(page.getByText("Showing 5 of 8 past appointments, newest first.")).toBeVisible();
  const older=page.getByRole("button",{name:"Show older appointments"});
  await older.focus();
  expect((await older.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(width===390)await page.screenshot({path:info.outputPath("Winterfell-Mobile-Past-Visits.png"),animations:"disabled"});
  await page.keyboard.press("Enter");
  const trim=page.getByRole("button",{name:"Show latest five only"});
  await expect(trim).toBeFocused();
  await expect(latest).toHaveCount(8);
  await page.keyboard.press("Enter");
  await expect(older).toBeFocused();
  await expect(latest).toHaveCount(5);
  await page.getByRole("button",{name:/Hide past appointments/}).click();
  await expect(latest).toHaveCount(0);
  await disclosure.click();
  await expect(latest).toHaveCount(5);
  expect(privateRequests).toEqual(initialRequests);
  const none=page.getByText("No active or upcoming appointments.",{exact:true});
  await expect(none).toBeVisible();
  phase="held";
  const refresh=page.getByRole("button",{name:"Refresh appointments",exact:true});
  await refresh.press("Enter");
  try{
    await expect(page.getByText("Checking your appointments.",{exact:true})).toBeVisible();
    await expect(none).toHaveCount(0);
    await expect(latest).toHaveCount(5);
    await expect.poll(()=>privateRequests.length).toBe(initialRequests.length+1);
  }finally{release();}
  await expect(page.getByText("Could not refresh appointments. Last loaded visits are read-only.")).toBeVisible();
  await expect(none).toHaveCount(0);
  phase="recovered";
  await refresh.press("Enter");
  await expect(none).toBeVisible();
  await expect(latest).toHaveCount(5);
  expect(privateRequests).toEqual([...initialRequests,["GET","/api/v1/schedule/bookings"],["GET","/api/v1/schedule/bookings"]]);
});

for(const width of [320,390])test(`${width}px history exposes scoped active, upcoming and disclosed past regions`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-11T10:00:00Z"));
  const ongoing=booking(11),future=booking(12),past=booking(10);
  const rows=[
    {...ongoing,status:"serving",slot:{...ongoing.slot,service:"Active synthetic visit"}},
    {...future,status:"confirmed",slot:{...future.slot,service:"Upcoming synthetic visit"}},
    {...past,status:"cancelled",slot:{...past.slot,service:"Past synthetic visit"}},
  ];
  const requests=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/bookings")||req.method()!=="GET")requests.push([req.method(),path]);
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:rows});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("history@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  const active=page.getByRole("region",{name:"In progress or needs attention (1)",exact:true});
  const next=page.getByRole("region",{name:"Upcoming appointments (1)",exact:true});
  const history=page.getByRole("region",{name:"Past appointments",exact:true});
  const disclosure=page.getByRole("button",{name:"Show past appointments (1)",exact:true});
  await expect(active.getByRole("heading",{name:"Active synthetic visit",exact:true})).toBeVisible();
  await expect(next.getByRole("heading",{name:"Upcoming synthetic visit",exact:true})).toBeVisible();
  await expect(active.getByRole("heading",{name:"Upcoming synthetic visit",exact:true})).toHaveCount(0);
  await expect(history).toHaveCount(0);
  const before=requests.slice();
  await disclosure.press("Enter");
  const hide=page.getByRole("button",{name:"Hide past appointments (1)",exact:true});
  await expect(hide).toBeFocused();
  await expect(hide).toHaveAttribute("aria-expanded","true");
  const controlled=await hide.getAttribute("aria-controls");
  expect(controlled).toBeTruthy();
  await expect(history).toHaveAttribute("id",controlled);
  await expect(history.getByRole("heading",{name:"Past synthetic visit",exact:true})).toBeVisible();
  await expect(history.getByRole("heading",{name:"Active synthetic visit",exact:true})).toHaveCount(0);
  await hide.press("Enter");
  await expect(disclosure).toBeFocused();
  await expect(history).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(requests).toEqual(before);
});

for(const width of [320,390])test(`${width}px My Token recovers focus when the last past appointment is no longer returned`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-11T10:00:00Z")});
  const history=[],writes=[];
  let hold=false,release;
  const delayed=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(req.method()!=="GET")writes.push([req.method(),path]);
    if(path.endsWith("/schedule/bookings")){
      history.push(req.method());
      if(hold){await delayed;return route.fulfill({json:[]});}
      return route.fulfill({json:[booking(1)]});
    }
    return route.fulfill({json:path.includes("/schedule/")||path.endsWith("/account/favorites")?[]:{items:[]}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("history@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  const past=page.getByRole("region",{name:"Past appointments",exact:true});
  const input=page.getByRole("textbox",{name:"Past appointment reference",exact:true});
  const refresh=page.getByRole("button",{name:"Refresh appointments",exact:true});
  await page.getByRole("button",{name:"Show past appointments (1)",exact:true}).press("Enter");
  await input.fill("WF-0001");
  await expect(past.getByRole("heading",{name:"Sample completed visit 1",exact:true})).toBeVisible();
  await expect(input).toBeFocused();
  const count=history.length;
  try{
    hold=true;
    await page.clock.fastForward(21_000);
    await expect.poll(()=>history.length).toBe(count+1);
    await expect(input).toBeFocused();
  }finally{release();}
  await expect(past).toHaveCount(0);
  await expect(page.getByText("No appointments booked yet.",{exact:true})).toBeVisible();
  await expect(refresh).toBeFocused({timeout:2500});
  await expect(refresh).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(history).toHaveLength(count+1);
  expect(writes).toEqual([]);
});
