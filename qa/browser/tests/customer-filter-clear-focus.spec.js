import {expect,test} from "@playwright/test";

const day="2026-12-12";
const slot={
  id:"demo-slot",tenant_id:"studio",business:"Sample Studio",category:"salon",timezone:"UTC",
  service:"Haircut",service_id:"cut",professional:"Maple stylist",professional_id:"maple",
  specialty:"Styling",available:true,published:true,allocation:"appointment",
  starts_at:day+"T10:00:00Z",ends_at:day+"T10:30:00Z",estimated_start:day+"T10:00:00Z",
  estimated_finish:day+"T10:30:00Z",upper_finish:day+"T10:30:00Z",duration_min:30,buffer_min:0,
  price_minor:50000,price_currency:"INR",
};

test.use({reducedMotion:"reduce"});
for(const width of [320,390]){
  test(`keyboard stays in context when removing one discovery or visit filter at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.clock.install({time:new Date("2026-12-11T10:00:00Z")});
    const reads=[];
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=="GET"){writes.push(url.pathname);return route.fulfill({status:405,json:{}});}
      if(url.pathname.endsWith("/schedule/catalog")){
        reads.push(Object.fromEntries(url.searchParams));
        return route.fulfill({json:[slot]});
      }
      return route.fulfill({status:401,json:{code:"AUTH_REQUIRED"}});
    });
    await page.goto("/book");
    await page.addStyleTag({content:"html{font-size:175% !important}"});
    const service=page.getByRole("textbox",{name:"Search by service"});
    const budget=page.getByRole("textbox",{name:"Maximum service price (₹)"});
    const date=page.getByLabel("Visit date",{exact:true});
    const discoveryFinish=page.getByLabel("Estimated finish by",{exact:true});
    const find=page.getByRole("button",{name:"Find service",exact:true});
    const apply=page.getByRole("button",{name:"Apply budget",exact:true});
    await service.fill("Haircut");await find.press("Enter");
    await budget.fill("600");await apply.press("Enter");
    await date.fill(day);await discoveryFinish.fill("11:00");
    await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");

    const sheet=page.getByRole("dialog",{name:"Book your visit"});
    const heading=sheet.getByRole("heading",{name:/^Availability for/});
    const finish=sheet.getByLabel("Show times estimated to finish by");
    const time=sheet.getByRole("button",{name:/^10:00.*Maple stylist.*Haircut/});
    const review=sheet.getByRole("button",{name:"Review selected appointment"});
    await expect(finish).toHaveValue("11:00");
    await time.press("Enter");
    await expect(review).toBeVisible();

    const clearService=sheet.getByRole("button",{name:"Show all services here"});
    await clearService.press("Enter");
    await expect(heading).toBeFocused();
    await expect(clearService).toBeHidden();
    await expect.poll(()=>reads.filter(r=>r.day===day).at(-1)).toMatchObject({day,max_price_minor:"60000"});
    expect(reads.filter(r=>r.day===day).at(-1)).not.toHaveProperty("service");
    await expect(finish).toHaveValue("11:00");
    await expect(time).toHaveAttribute("aria-pressed","false");
    await expect(review).toBeHidden();

    const clearBudget=sheet.getByRole("button",{name:"Clear budget here",exact:true});
    await clearBudget.press("Space");
    await expect(heading).toBeFocused();
    await expect(clearBudget).toBeHidden();
    await expect.poll(()=>reads.filter(r=>r.day===day).at(-1)).not.toHaveProperty("max_price_minor");
    await expect(finish).toHaveValue("11:00");
    await expect(time).toHaveAttribute("aria-pressed","false");

    const clearFinish=sheet.getByRole("button",{name:"Clear finish-by filter"});
    await clearFinish.press("Enter");
    await expect(finish).toBeFocused();
    await expect(finish).toHaveValue("");
    await expect(time).toHaveAttribute("aria-pressed","false");

    for(const control of [finish,heading]){
      expect(await control.evaluate(el=>{
        const bounds=el.getBoundingClientRect();
        const body=el.closest(".wf-booking-body");
        const shell=body.getBoundingClientRect();
        return bounds.left>=shell.left && bounds.right<=shell.left+body.clientWidth+1;
      })).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(service).toHaveValue("Haircut");
    await expect(budget).toHaveValue("600");
    await expect(date).toHaveValue(day);
    await expect(discoveryFinish).toHaveValue("11:00");
    await page.getByRole("button",{name:"Clear budget",exact:true}).press("Space");
    await expect(budget).toBeFocused();
    await expect(service).toHaveValue("Haircut");
    await page.getByRole("button",{name:"Clear service",exact:true}).press("Enter");
    await expect(service).toBeFocused();
    await expect(date).toHaveValue(day);
    await expect(discoveryFinish).toHaveValue("11:00");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
