import {expect,test} from "@playwright/test";

const endpoint="/api/v1/schedule/reschedule-proposals";
const session={access_token:"updates-private-synthetic-token",user_id:"synthetic-account",expires_at:"2026-12-11T10:00:00Z"};
const current={id:"original-slot",tenant_id:"synthetic-studio",business:"Synthetic studio",professional:"Sample stylist",
  service:"Sample haircut",timezone:"UTC",starts_at:"2026-12-12T11:00:00Z",ends_at:"2026-12-12T11:30:00Z",
  estimated_finish:"2026-12-12T11:30:00Z",upper_finish:"2026-12-12T11:40:00Z"};
const proposal={id:"proposal-fixture",booking_id:"booking-fixture",current,
  replacement:{...current,id:"replacement-slot",starts_at:"2026-12-12T12:00:00Z",ends_at:"2026-12-12T12:30:00Z",
    estimated_finish:"2026-12-12T12:30:00Z",upper_finish:"2026-12-12T12:40:00Z"},
  status:"pending",expires_at:"2026-12-10T10:45:00Z"};

async function setup(page,respond){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const reads=[],readTimes=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"synthetic-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:session});
    if(req.method()!=="GET")writes.push(path);
    if(path===endpoint){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      reads.push(path);
      readTimes.push(await page.evaluate(()=>Date.now()));
      return route.fulfill(await respond(reads.length));
    }
    if(path==="/api/v1/appointment-waitlist/offers"||path==="/api/v1/appointment-waitlist")
      return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-user@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Notifications"}).click();
  return {reads,readTimes,writes};
}

test.use({reducedMotion:"reduce",timezoneId:"Asia/Kolkata"});
for(const width of [320,390]){
  test(`Shows the latest proposal deadline without changing an appointment at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:844});
    const early={...proposal,id:"earlier-proposal",booking_id:"other-appointment",expires_at:"2026-12-10T10:15:00Z"};
    const {writes}=await setup(page,()=>({json:[proposal,early]}));
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const expiry=page.getByText(/Latest proposal expiry:.*10 Dec 2026.*4:15 pm.*GMT\+5:30/i);
    const action=page.getByRole("button",{name:"Review appointment change",exact:true});
    await expect(expiry).toBeVisible();
    expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await action.focus();
    await expect(action).toBeFocused();
    if(width===390)await expiry.locator("..").screenshot({path:info.outputPath("synthetic-proposal-expiry.png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    await expect(page.getByText("Your appointments",{exact:true})).toBeVisible();
    expect(writes).toEqual([]);
  });
}
