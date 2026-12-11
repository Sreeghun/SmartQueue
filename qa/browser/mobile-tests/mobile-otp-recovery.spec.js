import {expect,test} from "@playwright/test";

const fixtureSession={access_token:"fixture-session",user_id:"fixture-user",expires_at:"2099-12-11T07:00:00Z"};

for(const width of [320,390]){
  test(`${width}px mobile sign-in drops a timed-out response and requires an explicit new code`,async({page})=>{
    await page.setViewportSize({width,height:790});
    await page.clock.install();
    let release,verifications=0,requests=0;
    const pending=new Promise(resolve=>{release=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const path=new URL(route.request().url()).pathname;
      if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:`fixture-${++requests}`}});
      if(path.endsWith("/auth/verify-otp")){
        verifications++;
        if(verifications===1)await pending;
        await route.fulfill({json:fixtureSession}).catch(()=>{});
        return;
      }
      return route.fulfill({json:[]});
    });
    try{
      await page.goto("/");
      await page.getByRole("tab",{name:"Profile"}).click();
      await page.evaluate(()=>{document.body.style.zoom="1.25";});
      const email=page.getByRole("textbox",{name:"Email",exact:true});
      const code=page.getByRole("textbox",{name:"Six-digit verification code",exact:true});
      const request=page.getByRole("button",{name:"Request code",exact:true});
      await email.fill("example@example.test");
      await request.focus();
      await request.press("Enter");
      await expect(code).toBeFocused();
      await code.fill("123456");
      await page.getByRole("button",{name:"Verify",exact:true}).click();
      await expect.poll(()=>verifications).toBe(1);
      await expect(page.getByRole("button",{name:"Verifying code…",exact:true})).toHaveAttribute("aria-busy","true");
      await page.clock.fastForward(10001);
      await expect(page.getByRole("alert")).toHaveText("Sign-in was not confirmed. Request a new code before trying again.");
      await expect(email).toHaveValue("example@example.test");
      await expect(code).toHaveCount(0);
      expect((await request.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      release();
      await expect(page.getByRole("button",{name:"Sign out",exact:true})).toHaveCount(0);
      expect([requests,verifications]).toEqual([1,1]);

      await request.click();
      await expect(code).toHaveValue("");
      await code.fill("123456");
      await page.getByRole("button",{name:"Verify",exact:true}).click();
      await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
      expect([requests,verifications]).toEqual([2,2]);
    }finally{
      release();
      await page.unrouteAll({behavior:"wait"});
    }
  });
}

test("leaving Profile discards an in-flight code request without automatic replay",async({page})=>{
  let release,requests=0;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const path=new URL(route.request().url()).pathname;
    if(!path.endsWith("/auth/login"))return route.fulfill({json:[]});
    ++requests;
    await pending;
    await route.fulfill({json:{challenge_id:"abandoned"}}).catch(()=>{});
  });
  try{
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile"}).click();
    const email=page.getByRole("textbox",{name:"Email",exact:true});
    await email.fill("example@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await expect.poll(()=>requests).toBe(1);
    await page.getByRole("tab",{name:"Home"}).click();
    release();
    await page.getByRole("tab",{name:"Profile"}).click();
    await expect(email).toHaveValue("example@example.test");
    await expect(page.getByRole("button",{name:"Request code",exact:true})).toBeEnabled();
    await expect(page.getByRole("textbox",{name:"Six-digit verification code",exact:true})).toHaveCount(0);
    expect(requests).toBe(1);
  }finally{
    release();
    await page.unrouteAll({behavior:"wait"});
  }
});

for(const outcome of ["network failure","server error","malformed success"]){
  test(`an ambiguous verification (${outcome}) cannot revive the old code`,async({page})=>{
    let requests=0,verifications=0;
    await page.route("**/api/v1/**",async route=>{
      const path=new URL(route.request().url()).pathname;
      if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:`fixture-${++requests}`}});
      if(!path.endsWith("/auth/verify-otp"))return route.fulfill({json:[]});
      if(++verifications===1)return route.fulfill({status:401,json:{code:"INVALID_OTP",message:"Check the verification code."}});
      if(outcome==="network failure")return route.abort("failed");
      if(outcome==="server error")return route.fulfill({status:503,json:{code:"UNAVAILABLE"}});
      return route.fulfill({json:{...fixtureSession,access_token:""}});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile"}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    const code=page.getByRole("textbox",{name:"Six-digit verification code",exact:true});
    const verify=page.getByRole("button",{name:"Verify",exact:true});
    await code.fill("111111");
    await verify.click();
    await expect(page.getByRole("alert")).toHaveText("Check the verification code.");
    await expect(code).toBeVisible();
    await code.fill("123456");
    await verify.click();
    await expect(page.getByRole("alert")).toHaveText("Sign-in was not confirmed. Request a new code before trying again.");
    await expect(code).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toHaveCount(0);
    expect([requests,verifications]).toEqual([1,2]);
  });
}
