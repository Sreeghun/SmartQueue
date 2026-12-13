import {expect,test} from "@playwright/test";

for(const [width,textSize] of [[320,200],[390,150],[1280,125]]){
  test("waiting-room reconnect is keyboard-safe with enlarged text at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:"reduce"});
    let requests=0;
    let completeRetry;
    const retryResponse=new Promise(resolve=>{completeRetry=resolve;});
    const snapshot={tokens:[{token_number:77,counter:"Counter 2",state:"Called",customer_name:"Private fixture"}]};
    await page.route("**/api/v1/waiting-room",async route=>{
      expect(route.request().method()).toBe("GET");
      expect(route.request().headers().cookie).toBeUndefined();
      requests++;
      if(requests===1)return route.fulfill({status:503,json:{}});
      if(requests===2)return route.fulfill({status:503,json:await retryResponse});
      return route.fulfill({json:snapshot});
    });
    await page.goto("/waiting-room#"+"a".repeat(43));
    await page.addStyleTag({content:"html{font-size:"+textSize+"%!important}"});
    const retry=page.getByRole("button",{name:"Try again"});
    const hidden=page.getByText("Token information is hidden until the connection is restored.");
    const status=page.getByRole("status");
    await expect(retry).toBeVisible();
    await expect(status).toHaveText("Connection interrupted. This display will retry.");
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await expect(retry).toHaveCSS("animation-name","none");
    await page.keyboard.press("Tab");
    if(!await retry.evaluate(el=>el===document.activeElement))await page.keyboard.press("Tab");
    await expect(retry).toBeFocused();
    if(width===390)await page.screenshot({path:info.outputPath("waiting-room-reconnect.png"),animations:"disabled",fullPage:true,style:"nextjs-portal{display:none}"});
    await page.keyboard.press("Enter");
    const checking=page.getByRole("button",{name:"Checking…"});
    await expect(checking).toBeDisabled();
    await expect(checking).toBeFocused();
    await expect(status).toHaveText("Checking the queue connection…");
    await page.keyboard.press("Enter");
    await expect(hidden).toBeVisible();
    expect(requests).toBe(2);
    completeRetry({});
    await expect(status).toHaveText("Connection interrupted. This display will retry.");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Space");
    await expect(status).toHaveText("Live queue display");
    await expect(status).toBeFocused();
    // The spoken call intentionally repeats the visible card's token number.
    await expect(page.getByText("WF-0077", { exact: true })).toBeVisible();
    await expect(page.locator(".wf-display-announcements").getByText(
      "WF-0077: Called. Go to Counter 2.", { exact: true },
    )).toHaveCount(1);
    await expect(page.getByText("Private fixture")).toHaveCount(0);
    expect(requests).toBe(3);
  });
}
