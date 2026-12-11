import {expect,test} from "@playwright/test";

for(const [width,scale] of [[320,200],[390,150],[1280,100]]){
  test("long waiting-room board announces only complete current calls at "+width,async({page})=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:"reduce"});
    let phase=0;
    const methods=[];
    await page.route("**/api/v1/waiting-room",route=>{
      methods.push(route.request().method());
      const rows=Array.from({length:36},(_,i)=>({
        token_number:i+1,counter:"Counter "+(i+1),state:"Serving",
        customer_name:"Private fixture from scheduling",
      }));
      rows[2].state="Called";
      rows[35].state=phase>=2?"Called again":"On hold";
      if(phase===1)rows.reverse();
      return route.fulfill({json:{tokens:rows}});
    });
    await page.goto("/waiting-room#"+"a".repeat(43));
    await page.addStyleTag({content:"html{font-size:"+scale+"%!important}"});
    const board=page.getByRole("region",{name:"Current calls"});
    const announcements=page.locator(".wf-display-announcements");
    await expect(board.getByRole("article")).toHaveCount(36);
    await expect(board).not.toHaveAttribute("aria-live",/.+/);
    await expect(announcements).toHaveAttribute("aria-live","polite");
    await expect(announcements).toHaveAttribute("aria-relevant","additions");
    await expect(announcements.locator("p")).toHaveText(["WF-0003: Called. Go to Counter 3."]);
    await announcements.evaluate(node=>{
      window.floorAdded=[];
      new MutationObserver(records=>{
        for(const record of records)
          for(const added of record.addedNodes)window.floorAdded.push(added.textContent);
      }).observe(node,{childList:true});
    });
    await page.keyboard.press("Tab");
    const focus=await page.evaluateHandle(()=>document.activeElement);
    phase=1;
    await expect(board.getByRole("article").first()).toContainText("WF-0036",{timeout:8000});
    expect(await page.evaluate(()=>window.floorAdded)).toEqual([]);
    phase=2;
    await expect(announcements.locator("p")).toHaveText([
      "WF-0003: Called. Go to Counter 3.",
      "WF-0036: Called again. Go to Counter 36.",
    ],{timeout:8000});
    expect(await page.evaluate(()=>window.floorAdded)).toEqual(["WF-0036: Called again. Go to Counter 36."]);
    expect(await focus.evaluate(element=>element===document.activeElement)).toBe(true);
    await expect(board.getByRole("article").last()).toHaveCSS("animation-name","none");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await expect(page.getByText("Private fixture from scheduling")).toHaveCount(0);
    expect(methods.length).toBeGreaterThanOrEqual(3);
    expect(new Set(methods)).toEqual(new Set(["GET"]));
  });
}
