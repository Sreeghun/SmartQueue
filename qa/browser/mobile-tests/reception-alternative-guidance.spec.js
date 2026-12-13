import {expect,test} from "@playwright/test";

const start="2026-12-11T08:30:00Z",end="2026-12-11T09:00:00Z";
const booking={id:"synthetic-reception-visit",token_number:73,source:"self",status:"confirmed",
  version:1,deadline:null,risk:"none",ahead:null,
  slot:{id:"synthetic-reception-slot",tenant_id:"synthetic-studio",allocation:"appointment",
    starts_at:start,ends_at:end,estimated_finish:end,upper_finish:end,service:"Synthetic reception appointment",
    business:"Synthetic Wellness Studio",professional:"Sample professional",timezone:"Asia/Kolkata"}};
const today={...booking,id:"synthetic-today-visit",token_number:74,slot:{...booking.slot,
  id:"synthetic-today-slot",service:"Synthetic appointment today",starts_at:"2026-12-12T08:30:00Z"}};
const appointmentHelp=/No check-in QR is available here for this appointment/;
const walkinHelp=/Have a walk-in ticket\? Open the status link on your ticket/;

for(const width of [320,390])test(`My Token distinguishes reception fallback from walk-in status at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.clock.setFixedTime(new Date("2026-12-12T08:00:00Z"));
  const writes=[];
  let fails=false;
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"synthetic-reception-help"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{access_token:"synthetic-reception-help-session",
      user_id:"synthetic-customer",expires_at:"2026-12-13T10:00:00Z"}});
    if(request.method()!=="GET")writes.push(path);
    if(path.endsWith("/schedule/bookings"))return fails
      ?route.fulfill({status:503,json:{detail:"Synthetic unavailable"}}):route.fulfill({json:[booking,today]});
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("reception-help@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).click();
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const refresh=page.getByRole("button",{name:"Refresh appointments",exact:true});
  const manual=page.getByText(appointmentHelp);
  await expect(manual).toBeVisible();
  await expect(manual).toContainText("Show reference WF-0073 to reception for help.");
  await expect(manual).not.toContainText("WF-0074");
  await expect(manual).toHaveCSS("user-select","text");
  await expect(page.getByText(walkinHelp)).toBeVisible();
  await expect(page.getByRole("button",{name:"Show check-in QR",exact:true})).toHaveCount(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  for(const help of [appointmentHelp,walkinHelp])expect(await page.getByText(help).evaluate(node=>{
    const bounds=node.getBoundingClientRect();
    return bounds.left>=0&&bounds.right<=window.innerWidth&&node.scrollWidth<=node.clientWidth+1;
  })).toBe(true);

  if(width===390){
    const card=page.getByText(appointmentHelp).locator("..");
    await card.screenshot({path:info.outputPath("synthetic-appointment-reception-help.png"),animations:"disabled"});
  }

  fails=true;
  await refresh.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({hasText:"Last loaded visits are read-only."})).toBeVisible();
  await expect(page.getByText(appointmentHelp)).toHaveCount(0);
  await expect(page.getByText(walkinHelp)).toBeVisible();
  await expect(refresh).toBeFocused();
  fails=false;
  await page.keyboard.press("Space");
  await expect(manual).toContainText("Show reference WF-0073 to reception for help.");
  await expect(manual).not.toContainText("WF-0074");
  await expect(page.getByText(walkinHelp)).toBeVisible();
  await expect(refresh).toBeFocused();
  expect(writes).toEqual([]);
});
