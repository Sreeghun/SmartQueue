import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const booking={id:"sample-visit",token_number:34,status:"checked_in",version:1,source:"self",risk:"none",deadline:null,ahead:null,
  slot:{id:"sample-visit-slot",tenant_id:"synthetic-clinic",business:"Synthetic Wellness Clinic",service:"Physiotherapy follow-up",
    professional:"Sample practitioner",service_id:"sample-service",timezone:"Asia/Kolkata",allocation:"appointment",
    starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,
    category:"clinic",specialty:"Wellness",duration_min:30,buffer_min:0,available:false,published:true}};
const session={access_token:"sample-checked-in-session",user_id:"fixture-user",expires_at:"2026-12-14T09:00:00Z"};

for(const width of [320,390])test(`${width}px My Token preserves keyboard context when service starts during cancel review`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-12T09:59:30Z")});
  const writes=[];
  let progress=false,reads=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:501});}
    if(path.endsWith("/schedule/bookings")){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      reads++;
      return route.fulfill({json:[progress?{...booking,status:"serving",version:2}:booking]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("progress@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  await page.addStyleTag({content:'[dir="auto"], [aria-live="polite"] > span{font-size:26px!important;line-height:1.35!important}'});
  const waiting=page.getByText("Reception has checked you in. Wait for staff to call you.",{exact:true});
  await expect(waiting).toBeVisible();
  await page.getByRole("button",{name:"Cancel booking",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Keep appointment",exact:true})).toBeFocused();
  const previous=reads;
  progress=true;
  await page.clock.fastForward(21_000);
  await expect(page.getByRole("button",{name:"Confirm cancellation",exact:true})).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
  const status=page.getByText("Staff have started your appointment.",{exact:true});
  await expect(status).toBeVisible();
  await expect(status.locator("..")).toBeFocused();
  await expect(status).toBeInViewport();
  await expect(status).toHaveCSS("font-size","26px");
  await expect(status.locator("../..").getByText("WF-0034",{exact:true})).toBeVisible();
  expect(reads).toBe(previous+1);
  expect(writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px My Token explains a reception cancellation that closes keyboard review`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-12T09:59:30Z")});
  const writes=[];
  let cancelled=false,reads=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:501});}
    if(path.endsWith("/schedule/bookings")){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      reads++;
      return route.fulfill({json:[cancelled?{...booking,status:"cancelled",version:2}:booking]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("progress@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await page.getByRole("button",{name:"Cancel booking",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Keep appointment",exact:true})).toBeFocused();
  const previous=reads;
  cancelled=true;
  await page.clock.fastForward(21_000);
  await expect(page.getByRole("button",{name:"Confirm cancellation",exact:true})).toHaveCount(0);
  const status=page.getByText("Appointment WF-0034 is now cancelled. Find it in past appointments.",{exact:true});
  await expect(status).toBeFocused();
  await expect(status).toBeInViewport();
  await expect(status).toHaveCSS("font-size","26px");
  await expect(page.getByRole("button",{name:"Show past appointments (1)",exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(reads).toBe(previous+1);
  expect(writes).toEqual([]);
});
