import {expect,test} from "@playwright/test";

const slot=(id,business,price)=>({
  id,tenant_id:id,business,category:"salon",timezone:"UTC",service:"Trim",specialty:"Styling",
  professional:"Sample stylist",available:true,published:true,allocation:"appointment",
  starts_at:"2026-12-12T10:00:00Z",ends_at:"2026-12-12T10:30:00Z",
  estimated_start:"2026-12-12T10:00:00Z",estimated_finish:"2026-12-12T10:30:00Z",
  upper_finish:"2026-12-12T10:30:00Z",duration_min:30,buffer_min:0,
  price_minor:price,price_currency:price===null?null:"INR",
});
const unlisted=slot("unlisted-studio","Sample Unlisted Studio",null);
const zero=slot("zero-studio","Sample Zero Studio",0);
const above=slot("above-studio","Sample Paid Studio",100);

test.use({reducedMotion:"reduce"});
for(const width of [320,390,1280]){
  test(`budget results verify exact listed prices and allow keyboard recheck at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:850});
    await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
    let budgetReads=0;
    let outcome="out-of-budget";
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const request=route.request(),url=new URL(request.url());
      if(request.method()!=="GET")writes.push(url.pathname);
      if(url.pathname.endsWith("/schedule/catalog")){
        if(!url.searchParams.has("max_price_minor"))return route.fulfill({json:[unlisted,zero,above]});
        expect(url.searchParams.get("max_price_minor")).toBe("0");
        expect(url.searchParams.get("service")).toBe("Trim");
        budgetReads++;
        if(outcome==="offline")return route.fulfill({status:503,json:{detail:"Price check temporarily unavailable"}});
        if(outcome==="unlisted")return route.fulfill({json:[zero,unlisted]});
        return route.fulfill({json:outcome==="verified"?[zero]:[zero,above]});
      }
      return route.fulfill({status:401,json:{code:"AUTH_REQUIRED"}});
    });
    await page.goto("/book");
    await page.addStyleTag({content:"html{font-size:150%}"});
    const discover=page.locator("#discover");
    await expect(discover.getByText("Trim · Price not listed",{exact:true})).toBeVisible();
    await expect(discover.getByText("Trim · Listed price ₹0.00",{exact:true})).toBeVisible();
    if(width===390){
      await discover.getByRole("heading",{name:"Sample Unlisted Studio"}).evaluate(node=>node.scrollIntoView({block:"center"}));
      await page.screenshot({path:info.outputPath("winterfell-discovery-price-390.png"),animations:"disabled"});
    }
    const service=discover.getByRole("textbox",{name:"Search by service"});
    await service.fill("Trim");
    await discover.getByRole("button",{name:"Find service"}).click();
    await expect(discover.getByText("Next available service: Trim")).toHaveCount(3);
    const budget=discover.getByRole("textbox",{name:"Maximum service price (₹)"});
    await budget.fill("0");
    const apply=discover.getByRole("button",{name:"Apply budget"});
    const cards=discover.locator(".wf-business");
    const warning=discover.getByText("The available prices could not be verified for this budget. Apply budget again to retry.",{exact:true});
    await apply.focus();
    await page.keyboard.press("Enter");
    await expect(warning).toBeVisible();
    await expect(cards).toHaveCount(0);
    await expect(discover.getByText("No published appointments found")).toHaveCount(0);
    await expect(apply).toBeFocused();

    outcome="unlisted";
    await page.keyboard.press("Enter");
    await expect.poll(()=>budgetReads).toBe(2);
    await expect(warning).toBeVisible();
    await expect(cards).toHaveCount(0);

    outcome="verified";
    await page.keyboard.press("Enter");
    await expect(cards).toHaveCount(1);
    await expect(cards.getByText("Trim · Listed price ₹0.00",{exact:true})).toBeVisible();
    await expect(apply).toBeFocused();

    outcome="offline";
    await page.keyboard.press("Enter");
    await expect(discover.getByRole("alert")).toBeVisible();
    await expect(cards).toHaveCount(0);
    await expect(budget).toHaveValue("0");
    await expect(service).toHaveValue("Trim");
    await expect(apply).toBeFocused();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
