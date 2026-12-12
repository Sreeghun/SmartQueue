import {expect,test} from "@playwright/test";

for(const [width,zoom,shape] of [[320,200,{}],[390,175,{accepting_walk_ins:"false"}]]){
  test(`kiosk distinguishes unverified status from a verified pause at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:"reduce"});
    const grant="K".repeat(43);
    let reads=0;
    const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const request=route.request(),url=new URL(request.url());
      if(request.method()!=="GET"){
        writes.push([request.method(),url.pathname]);
        return route.fulfill({status:405});
      }
      expect(url.pathname).toBe("/api/v1/kiosk");
      expect(url.search).toBe("");
      const headers=await request.allHeaders();
      expect(headers.authorization).toBe("Kiosk "+grant);
      for(const key of ["cookie","referer","x-winterfell-session"])expect(headers[key]).toBeUndefined();
      return route.fulfill({json:++reads===1?shape:{accepting_walk_ins:reads===3}});
    });
    await page.goto("/kiosk#"+grant);
    await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
    const unverified=page.getByText("Could not verify whether walk-ins are open.",{exact:false});
    const paused=page.getByText("This queue is not accepting walk-ins right now.",{exact:false});
    const recheck=page.getByRole("button",{name:"Check again"});
    const issue=page.getByRole("button",{name:"Get a walk-in ticket"});
    await expect(unverified).toBeVisible();
    await expect(paused).toHaveCount(0);
    await expect(issue).toHaveCount(0);
    await recheck.focus();
    await page.keyboard.press("Enter");
    await expect(paused).toBeVisible();
    await expect(unverified).toHaveCount(0);
    await expect(recheck).toBeFocused();
    await expect(issue).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(issue).toBeEnabled();
    await expect(issue).toBeFocused();
    await expect(recheck).toHaveCount(0);
    expect(reads).toBe(3);
    expect(writes).toEqual([]);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  });
}
