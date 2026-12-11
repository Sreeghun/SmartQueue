import {expect,test} from "@playwright/test";

const groupId="sample-group";
const date="2026-12-12";
const members=[0,1].map(index=>({
  id:"member-"+index,version:3,status:"confirmed",source:"self",risk:"none",deadline:null,
  ahead:null,token_number:32+index,slot:{
    id:"fixture-slot-"+index,tenant_id:"fixture-clinic",service_id:"sample-service",allocation:"appointment",
    starts_at:date+"T0"+(8+index)+":00:00Z",ends_at:date+"T0"+(8+index)+":30:00Z",
    estimated_finish:date+"T0"+(8+index)+":30:00Z",upper_finish:date+"T0"+(8+index)+":30:00Z",
    service:"Synthetic visit",business:"Synthetic Family Clinic",professional:"Sample practitioner",timezone:"Asia/Kolkata",
  },
}));
const mixed={id:groupId,items:[members[0],{...members[1],status:"cancelled"}],
  estimated_finish:members[1].slot.estimated_finish,upper_finish:members[1].slot.upper_finish,deadline:null,risk:"none"};
for(const width of [320,390])test(`group receipt reports distinct visit states at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2026-12-11T08:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"synthetic-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{access_token:"synthetic-session",user_id:"synthetic-customer",expires_at:"2026-12-13T10:00:00Z"}});
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/schedule/booking-groups"))return route.fulfill({json:[mixed]});
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:mixed.items});
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("group-status@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).click();
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const button=page.getByRole("button",{name:/View receipt for Synthetic Family Clinic/});
  const summary=page.getByText("1 confirmed · 1 cancelled",{exact:true});
  await expect(summary).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded","false");
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  if(width===390)await button.locator("..").screenshot({path:info.outputPath("synthetic-mixed-group-summary.png"),animations:"disabled"});
  await button.focus();
  await page.keyboard.press("Enter");
  const close=page.getByRole("button",{name:/Hide receipt for Synthetic Family Clinic/});
  await expect(close).toBeFocused();
  await expect(page.getByText("WF-0032 · confirmed",{exact:true})).toBeVisible();
  await expect(page.getByText("WF-0033 · cancelled",{exact:true})).toBeVisible();
  expect(writes).toEqual([]);
});
