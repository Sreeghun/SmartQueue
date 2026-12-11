import {expect,test} from "@playwright/test";

for(const [width,textSize] of [[320,200],[390,150]]){
  test("waiting-room restore rechecks its grant without showing frozen calls at "+width,async({page})=>{
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.install();
    let requests=0,releaseOld,releaseFresh;
    const oldResponse=new Promise(resolve=>{releaseOld=resolve;});
    const freshResponse=new Promise(resolve=>{releaseFresh=resolve;});
    const snapshot={tokens:[{token_number:99,counter:"Counter 2",state:"Called"}]};
    await page.route("**/api/v1/waiting-room",async route=>{
      expect(route.request().method()).toBe("GET");
      expect(route.request().headers().cookie).toBeUndefined();
      requests++;
      if(requests===2){await oldResponse;return route.fulfill({json:snapshot});}
      if(requests===3){await freshResponse;return route.fulfill({status:404,json:{}});}
      return route.fulfill({json:snapshot});
    });
    try{
      await page.goto("/waiting-room#"+"a".repeat(43));
      await page.addStyleTag({content:"html{font-size:"+textSize+"%!important}"});
      const call=page.getByRole("region",{name:"Current calls"}).getByText("WF-0099",{exact:true});
      const announcement=page.locator(".wf-display-announcements").getByText("WF-0099: Called. Go to Counter 2.",{exact:true});
      await expect(call).toBeVisible();
      await expect(announcement).toHaveCount(1);
      await page.clock.fastForward(5100);
      await expect.poll(()=>requests).toBe(2);
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true})));
      await expect(call).toHaveCount(0);
      await expect(announcement).toHaveCount(0);
      await page.clock.fastForward(15000);
      expect(requests).toBe(2);
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
      await expect.poll(()=>requests).toBe(3);
      releaseOld();
      await expect(call).toHaveCount(0);
      await expect(announcement).toHaveCount(0);
      await expect(page.getByRole("status")).toHaveText("Connecting to the queue…");
      releaseFresh();
      await expect(page.getByRole("status")).toHaveText("This display link is unavailable. Ask reception for a new one.");
      await expect(call).toHaveCount(0);
      await expect(announcement).toHaveCount(0);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.clock.fastForward(10000);
      expect(requests).toBe(3);
    }finally{
      releaseOld();releaseFresh();
      await page.unrouteAll({behavior:"wait"});
    }
  });
}
