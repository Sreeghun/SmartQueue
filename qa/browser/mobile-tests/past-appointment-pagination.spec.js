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
