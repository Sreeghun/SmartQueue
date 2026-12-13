import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"fixture-slot",tenant_id:"31883db4-e390-4d0c-9b74-20bee9a960ff",business:"Synthetic Studio",
  service:"Consultation",professional:"Sample practitioner",timezone:"Asia/Kolkata",allocation:"appointment",
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,branch_name:"Sample branch",
  category:"salon",specialty:"Styling",duration_min:30,buffer_min:0,available:true,published:true};
const session={access_token:"synthetic-booking-session",user_id:"fixture-user",expires_at:"2026-12-14T09:00:00Z"};
const name="SyntheticDependent".repeat(4);

for(const width of [320,390])test(`${width}px single booking keeps an enlarged attendee option readable and selectable without booking`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-12T09:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:501});}
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
    if(path.endsWith("/account/dependents"))return route.fulfill({json:{items:[
      {id:"dependent-fixture",name,active:true,relationship:"child",version:1},
    ]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("sample@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const sheet=page.getByRole("dialog");
  await sheet.getByRole("button",{name:/Sample practitioner · Consultation · Sample branch/}).press("Enter");
  await page.addStyleTag({content:'[role="radiogroup"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  const option=sheet.getByRole("radio",{name,exact:true});
  const myself=sheet.getByRole("radio",{name:"Myself",exact:true});
  await expect(option).toBeVisible();
  await expect(option.getByText(name,{exact:true})).toHaveCSS("font-size","26px");
  const fits=()=>option.evaluate(node=>{
    const b=node.getBoundingClientRect(),parent=node.parentElement.getBoundingClientRect();
    const range=document.createRange();range.selectNodeContents(node);
    return b.width<=parent.width+1&&b.left>=0&&b.right<=innerWidth+1&&b.height>=44&&
      [...range.getClientRects()].every(r=>r.left>=b.left-1&&r.right<=b.right+1);
  });
  expect(await fits(),"full attendee label stays inside its tap target and the viewport").toBe(true);
  await myself.focus();
  await page.keyboard.press("ArrowRight");
  await expect(option).toBeFocused();
  await expect(option).toHaveAttribute("aria-checked","true");
  expect(await fits()).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(myself).toBeFocused();
  await expect(myself).toHaveAttribute("aria-checked","true");
  await expect(option).toHaveAttribute("aria-checked","false");
  await page.keyboard.press("ArrowUp");
  await expect(option).toBeFocused();
  await expect(option).toHaveAttribute("aria-checked","true");
  await expect(option).toHaveAttribute("tabindex","0");
  await expect(myself).toHaveAttribute("tabindex","-1");
  await page.keyboard.press("Tab");
  await expect(sheet.getByRole("button",{name:"Flexible",exact:true})).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(option).toBeFocused();
  await myself.press("Enter");
  await expect(myself).toHaveAttribute("aria-checked","true");
  expect(writes).toEqual([]);
});
