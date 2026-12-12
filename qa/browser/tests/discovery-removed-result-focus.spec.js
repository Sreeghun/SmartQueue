import {expect,test} from "@playwright/test";

const start="2030-01-08T08:00:00Z",end="2030-01-08T08:30:00Z";
const first={id:"sample-first",tenant_id:"sample-first-studio",service_id:"sample-service",business:"Sample First Studio",
  category:"salon",timezone:"Asia/Kolkata",professional:"Sample stylist",specialty:"Styling",service:"Haircut",
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,
  duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};
const second={...first,id:"sample-retained",tenant_id:"sample-retained-studio",business:"Sample Remaining Studio"};
for(const [width,zoom,control] of [[320,200,"explore"],[390,175,"profile"]]){
  test(`removed Discover result retains keyboard position at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.install({time:new Date("2030-01-07T09:00:00Z")});
    let reads=0;
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(req.method()!=="GET"){writes.push([req.method(),path]);return route.fulfill({status:405});}
      if(path.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
      if(path.endsWith("/schedule/catalog")){
        expect(req.headers()["x-winterfell-session"]).toBeUndefined();
        return route.fulfill({json:++reads===1?[first,second]:[second]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto("/book");
    await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
    const region=page.getByRole("group",{name:"Appointment search results"});
    const firstCard=page.locator("#discover article").filter({has:page.getByRole("heading",{name:first.business,exact:true})});
    const survivor=page.locator("#discover article").filter({has:page.getByRole("heading",{name:second.business,exact:true})});
    const disappearing=control==="explore"
      ?firstCard.getByRole("button",{name:"Explore availability"})
      :firstCard.getByRole("link",{name:`View profile for ${first.business}`});
    await disappearing.focus();
    await expect(disappearing).toBeFocused();
    await expect(region.getByRole("status")).toContainText("Showing 2 businesses");
    await page.clock.fastForward(21_000);
    await expect(firstCard).toHaveCount(0);
    await expect(region.getByRole("status")).toContainText("Showing 1 business");
    await expect(region).toBeFocused();
    await page.keyboard.press("Tab");
    const open=survivor.getByRole("button",{name:"Explore availability"});
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport();
    await page.clock.fastForward(21_000);
    await expect.poll(()=>reads).toBe(3);
    await expect(open).toBeFocused();
    expect(await survivor.evaluate(card=>card.scrollWidth<=card.clientWidth&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await expect(page.getByRole("dialog",{name:"Book your visit"})).toBeHidden();
    expect(writes).toEqual([]);
  });
}
