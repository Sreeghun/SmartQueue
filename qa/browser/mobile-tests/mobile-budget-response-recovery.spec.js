import {expect,test} from "@playwright/test";

const start="2026-12-12T08:00:00Z",end="2026-12-12T08:30:00Z";
const tenant="budget-studio";
const slot={id:"listed-zero",tenant_id:tenant,business:"Synthetic Budget Studio",service:"Short visit",category:"salon",
  professional:"Sample clinician",specialty:"Care",timezone:"Asia/Kolkata",price_currency:"INR",price_minor:0,
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,
  duration_min:30,buffer_min:0,allocation:"appointment",published:true,available:true};
const unpriced={...slot,id:"unpriced",service:"Unlisted visit",price_currency:null,price_minor:null};
const paid={...slot,id:"paid",service:"Paid visit",price_minor:75000};
const notice="Could not verify these prices against your budget. Check again or clear the budget filter.";
test.use({hasTouch:true,reducedMotion:"reduce"});

for(const width of [320,390]){
  test(`${width}px budget fails closed on inconsistent prices and keeps explicit unlisted-price recovery`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.clock.setFixedTime(new Date("2026-12-11T09:00:00Z"));
    let globalBudget=0,detailBudget=0;
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url()),q=url.searchParams;
      if(req.method()!=="GET")writes.push(url.pathname);
      if(url.pathname.endsWith("/schedule/catalog")){
        if(!q.has("max_price_minor")){
          return route.fulfill({json:q.get("tenant_id")?[slot,unpriced,paid]:
            [slot,{...unpriced,tenant_id:"unlisted-studio",business:"Synthetic Unlisted Studio"}]});
        }
        expect(q.get("max_price_minor")).toBe("0");
        return route.fulfill({json:q.get("tenant_id")?(++detailBudget===1?[slot,paid]:[slot]):
          (++globalBudget===1?[slot,unpriced]:[slot])});
      }
      return route.fulfill({status:404,json:{}});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    await expect(page.getByText("Unlisted visit · Price not listed",{exact:true})).toBeVisible();
    const activate=async control=>{
      await control.evaluate(node=>node.scrollIntoView({block:"center"}));
      expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
      if(width===320){await control.focus();await page.keyboard.press("Enter");}else await control.tap();
    };
    await page.getByRole("textbox",{name:"Maximum service price (₹)",exact:true}).fill("0");
    await activate(page.getByRole("button",{name:"Apply budget",exact:true}));
    const globalError=page.getByText(notice,{exact:true});
    await expect(globalError).toBeVisible();
    await expect(page.getByText("No available appointments found.",{exact:true})).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Explore availability",exact:true})).toHaveCount(0);
    const retry=page.getByRole("button",{name:"Retry search",exact:true});
    if(width===390){
      await retry.evaluate(node=>node.scrollIntoView({block:"center"}));
      await page.screenshot({path:info.outputPath("winterfell-budget-read-recovery.png"),animations:"disabled"});
    }
    await activate(retry);
    const explore=page.getByRole("button",{name:"Explore availability",exact:true});
    await expect(explore).toHaveCount(1);
    await expect(page.getByText("Short visit · Listed price ₹0.00",{exact:true})).toBeVisible();
    await activate(explore);

    const dialog=page.getByRole("dialog");
    await expect(dialog.getByText(notice,{exact:true})).toBeVisible();
    await expect(dialog.getByRole("button",{name:/Paid visit/})).toHaveCount(0);
    await expect(dialog.getByRole("button",{name:/Short visit.*Listed price/})).toHaveCount(0);
    await activate(dialog.getByRole("button",{name:"Check this date again",exact:true}));
    await expect(dialog.getByRole("button",{name:/Short visit.*Listed price ₹0.00/})).toBeVisible();
    await activate(dialog.getByRole("button",{name:"Clear budget here",exact:true}));
    await expect(dialog.getByRole("button",{name:/Unlisted visit.*Price not listed/})).toBeVisible();
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
  });
}
