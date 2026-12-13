import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"fixture-slot",tenant_id:"31883db4-e390-4d0c-9b74-20bee9a960ff",business:"Synthetic Studio",
  service:"Consultation",professional:"Sample practitioner",timezone:"Asia/Kolkata",allocation:"appointment",
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,branch_name:"Sample branch",
  category:"salon",specialty:"Styling",duration_min:30,buffer_min:0,available:true,published:true};
const session={access_token:"synthetic-booking-session",user_id:"fixture-user",expires_at:"2026-12-14T09:00:00Z"};

for(const width of [320,390])test(`${width}px custom finish-by focuses the blank field and validates only entered preferences`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-12T09:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:501});}
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
    if(path.endsWith("/account/dependents"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("booking@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const sheet=page.getByRole("dialog");
  await sheet.getByRole("button",{name:/Sample practitioner · Consultation · Sample branch/}).press("Enter");
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"], [role="dialog"] input{font-size:26px!important;line-height:1.35!important}'});
  const custom=sheet.getByRole("button",{name:"Set a finish-by time",exact:true});
  await custom.press("Enter");
  const draft=sheet.getByRole("textbox",{name:"Finish-by time (HH:MM)",exact:true});
  const confirm=sheet.getByRole("button",{name:"Confirm appointment",exact:true});
  await expect(draft).toBeFocused();
  await expect(draft).toBeInViewport();
  await expect(draft).toHaveCSS("font-size","26px");
  await expect(confirm).toBeDisabled();
  const format=sheet.getByText("Enter a time like 14:30.",{exact:true});
  await expect(format).toHaveCount(0);
  await draft.fill("bad");
  await expect(format).toBeVisible();
  await expect(confirm).toBeDisabled();
  await draft.fill("14:15");
  await expect(sheet.getByText("Choose a finish-by time after the appointment starts.",{exact:true})).toBeVisible();
  await expect(confirm).toBeDisabled();
  await draft.fill("15:45");
  const accept=sheet.getByRole("button",{name:"Accept estimated deadline risk",exact:true});
  await expect(accept).toBeVisible();
  await expect(confirm).toBeDisabled();
  await accept.press("Enter");
  await expect(confirm).toBeEnabled();
  await draft.fill("15:55");
  await expect(accept).toBeVisible();
  await expect(confirm).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(writes).toEqual([]);
});
