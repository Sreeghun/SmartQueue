import {expect,test} from "@playwright/test";

const session={access_token:"synthetic-push-settings-token",user_id:"sample-customer",expires_at:"2026-12-11T12:00:00Z"};
const endpoint="/api/v1/account/mobile-push";
const note="Device push is not available in this browser. Appointment updates are still available here.";
test.use({hasTouch:true,reducedMotion:"reduce"});

async function setup(page,width){
  await page.setViewportSize({width,height:760});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const requests=[];
  let permissionRequests=0;
  await page.exposeFunction("recordPushPermissionRequest",()=>{permissionRequests++;});
  await page.addInitScript(()=>{
    if(window.Notification)window.Notification.requestPermission=()=>{
      void window.recordPushPermissionRequest();
      return Promise.resolve("denied");
    };
  });
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path===endpoint)requests.push(req.method());
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"fixture-code"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:session});
    if(path==="/api/v1/auth/logout")return route.fulfill({status:204});
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("settings-test@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Notifications",exact:true}).click();
  return {requests,permissionRequests:()=>permissionRequests};
}

for(const width of [320,390]){
  test(`${width}px Updates explains browser push without requesting permissions or settings`,async({page},testInfo)=>{
    const fixture=await setup(page,width);
    const info=page.getByText(note,{exact:true});
    await expect(page.getByRole("heading",{name:"Push notifications",exact:true})).toBeVisible();
    await expect(info).toBeVisible();
    await info.evaluate(node=>{
      node.style.fontSize="26px";node.style.lineHeight="1.4";
      node.scrollIntoView({block:"center"});
    });
    await expect(info).toHaveCSS("font-size","26px");
    expect(await info.evaluate(node=>{
      const range=document.createRange();range.selectNodeContents(node);
      const b=node.getBoundingClientRect();
      return b.left>=0&&b.right<=innerWidth+1&&[...range.getClientRects()].every(r=>r.left>=b.left-1&&r.right<=b.right+1);
    })).toBe(true);
    await expect(page.getByRole("button",{name:/enable push|turn off push|check push settings/i})).toHaveCount(0);
    await expect(page.getByText("No pending appointment changes.",{exact:true})).toBeVisible();
    expect(fixture.requests).toEqual([]);
    expect(fixture.permissionRequests()).toBe(0);
    await page.getByRole("tab",{name:"Profile",exact:true}).tap();
    await page.getByRole("button",{name:"Sign out",exact:true}).tap();
    await expect(page.getByRole("button",{name:"Request code",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"Notifications",exact:true}).tap();
    await expect(info).toHaveCount(0);
    await expect(page.getByRole("heading",{name:"Your private updates",exact:true})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Deadline warnings",exact:true})).toHaveCount(0);
    await expect(page.getByText("No pending appointment changes.",{exact:true})).toHaveCount(0);
    const signIn=page.getByRole("button",{name:"Go to sign in",exact:true});
    await page.addStyleTag({content:"html{zoom:1.25}"});
    await signIn.evaluate(node=>node.scrollIntoView({block:"center"}));
    expect((await signIn.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===320){
      await page.screenshot({path:testInfo.outputPath("winterfell-updates-private-sign-in.png"),animations:"disabled"});
      await signIn.focus();
      await page.keyboard.press("Enter");
    }else await signIn.tap();
    await expect(page.getByRole("tab",{name:"Profile",exact:true})).toHaveAttribute("aria-selected","true");
    await expect(page.getByRole("textbox",{name:"Email",exact:true})).toBeVisible();
    expect(fixture.requests).toEqual([]);
    expect(fixture.permissionRequests()).toBe(0);
  });
}

for(const width of [320,390])test(`${width}px signed-out Updates hands keyboard focus to the existing sign-in draft once`,async({page})=>{
  await page.setViewportSize({width,height:790});
  const authenticated=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.startsWith("/api/v1/auth/")||path.startsWith("/api/v1/account/")||req.method()!=="GET")
      authenticated.push([req.method(),path]);
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  const profile=page.getByRole("tab",{name:"Profile",exact:true});
  const updates=page.getByRole("tab",{name:"Notifications",exact:true});
  await profile.press("Enter");
  const email=page.getByRole("textbox",{name:"Email",exact:true});
  await email.fill("draft@example.test");
  await updates.press("Enter");
  const signIn=page.getByRole("button",{name:"Go to sign in",exact:true});
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await expect(signIn.getByText("Go to sign in",{exact:true})).toHaveCSS("font-size","26px");
  await signIn.press("Enter");
  await expect(profile).toHaveAttribute("aria-selected","true");
  await expect(email).toBeFocused();
  await expect(email).toBeInViewport();
  await expect(email).toHaveValue("draft@example.test");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await updates.press("Enter");
  await profile.press("Enter");
  await expect(email).not.toBeFocused();
  await expect(email).toHaveValue("draft@example.test");
  expect(authenticated).toEqual([]);
});
