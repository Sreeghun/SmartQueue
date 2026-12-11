import {expect,test} from "@playwright/test";

const clock="2026-12-11T08:00:00Z";
const account={access_token:"synthetic-offer-customer",user_id:"fixture",expires_at:"2026-12-13T10:00:00Z"};
const offer={id:"fixture-offer",slot_id:"appointment",service_id:"service",business:"Synthetic Community Clinic",
  service:"Consultation",starts_at:"2026-12-11T11:00:00Z",expires_at:"2026-12-11T10:00:00Z",
  timezone:"Asia/Kolkata",status:"offered",version:1};
test.use({reducedMotion:"reduce",hasTouch:true});

for(const width of [320,390]){
  test(`${width}px waitlist opens the intended section without reviewing or accepting an offer`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.clock.setFixedTime(new Date(clock));
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
      if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:account});
      if(req.method()!=="GET")writes.push(path);
      if(path==="/api/v1/appointment-waitlist/offers"){
        expect(req.headers().authorization).toBe("Bearer "+account.access_token);
        return route.fulfill({json:{items:[offer]}});
      }
      if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[],next_after:null}});
      return route.fulfill({json:[]});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile",exact:true}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("waitlist-test@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const activate=async loc=>{
      await loc.evaluate(node=>node.scrollIntoView({block:"center"}));
      expect((await loc.boundingBox()).height).toBeGreaterThanOrEqual(44);
      if(width===320){await loc.focus();await page.keyboard.press("Enter");}else await loc.tap();
    };
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    const open=page.getByRole("button",{name:"Open appointment waitlist",exact:true});
    const hide=page.getByRole("button",{name:"Hide appointment waitlist",exact:true});
    await expect(open).toHaveAttribute("aria-expanded","false");
    await activate(open);
    const entries=page.getByRole("heading",{name:"Appointment waitlist",exact:true});
    await expect(entries).toBeFocused();
    await expect(entries).toBeInViewport();
    await expect(hide).toHaveAttribute("aria-expanded","true");
    await activate(hide);
    await expect(entries).toHaveCount(0);
    await expect(open).toHaveAttribute("aria-expanded","false");

    await page.getByRole("tab",{name:"Notifications",exact:true}).click();
    await activate(page.getByRole("button",{name:"See appointment offers",exact:true}));
    const offers=page.getByRole("heading",{name:"Appointment slot offers",exact:true});
    await expect(offers).toBeFocused();
    await expect(offers).toBeInViewport();
    await expect(page.getByRole("button",{name:"Review offer for Consultation",exact:true})).toBeVisible();
    await expect(page.getByRole("button",{name:"Confirm appointment for Consultation",exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-waitlist-offers-handoff.png"),animations:"disabled"});
    await page.getByRole("tab",{name:"Notifications",exact:true}).click();
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await expect(offers).not.toBeFocused();
    expect(writes).toEqual([]);
  });
}
