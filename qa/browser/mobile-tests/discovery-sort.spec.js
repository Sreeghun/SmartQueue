import {expect,test} from "@playwright/test";

const day="2026-12-13";
const row=(name,id,hour,price)=>({
  id:"slot-"+id,tenant_id:id,business:name,category:"salon",timezone:"UTC",service:"Trim",specialty:"Styling",
  professional:"Sample stylist",available:true,published:true,allocation:"appointment",
  starts_at:`${day}T${hour}:00:00Z`,ends_at:`${day}T${hour}:30:00Z`,
  estimated_start:`${day}T${hour}:00:00Z`,estimated_finish:`${day}T${hour}:30:00Z`,
  upper_finish:`${day}T${hour}:30:00Z`,duration_min:30,buffer_min:0,
  price_minor:price,price_currency:price===null?null:"INR",
});
const rows=[
  row("Violet Studio","violet","11",30000),row("Sample Free Studio","free","13",0),
  row("Amber Studio","amber","10",60000),row("Unlisted Studio","unlisted","09",null),
];
const byTime=["Unlisted Studio","Amber Studio","Violet Studio","Sample Free Studio"];
const byPrice=["Sample Free Studio","Violet Studio","Amber Studio","Unlisted Studio"];

test("Expo Explore sorts current priced cards without fetching and preserves filters, refresh and date",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const reads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog")){
      expect(req.headers().authorization).toBeUndefined();
      const params=Object.fromEntries(url.searchParams);
      reads.push(params);
      return route.fulfill({json:params.tenant_id?rows.filter(row=>row.tenant_id===params.tenant_id):rows});
    }
    return route.fulfill({status:404,json:{code:"NOT_FOUND"}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore"}).click();
  const availability=page.getByRole("button",{name:"Explore availability",exact:true});
  const order=()=>availability.evaluateAll(actions=>actions.map(action=>action.parentElement.innerText.split("\n")
    .find(text=>text.endsWith(" Studio"))));
  const sort=page.getByRole("radiogroup",{name:"Sort appointments"});
  await expect(sort.getByRole("radio",{name:"Soonest available"})).toHaveAttribute("aria-checked","true");
  await expect.poll(order).toEqual(byTime);

  await page.getByRole("textbox",{name:"Search by service"}).fill("Trim");
  await page.getByRole("button",{name:"Find service",exact:true}).click();
  await page.getByRole("textbox",{name:"Search by area or city"}).fill("Central");
  await page.getByRole("button",{name:"Find area",exact:true}).click();
  await page.getByRole("textbox",{name:"Visit date (YYYY-MM-DD)"}).fill(day);
  await page.getByRole("button",{name:"Apply visit date",exact:true}).click();
  const readFilter=()=>reads.filter(row=>row.service==="Trim"&&row.locality==="Central"&&row.visit_day===day);
  await expect.poll(()=>readFilter().length).toBeGreaterThan(0);
  await expect.poll(order).toEqual(byTime);
  const before=reads.length;
  const price=sort.getByRole("radio",{name:"Lowest listed service price"});
  const soonest=sort.getByRole("radio",{name:"Soonest available"});
  await soonest.focus();
  await page.keyboard.press("ArrowRight");
  await expect(price).toBeFocused();
  await page.keyboard.press("Home");
  await expect(soonest).toBeFocused();
  await price.focus();
  await page.keyboard.press("Space");
  await expect(price).toHaveAttribute("aria-checked","true");
  await expect(price).toBeFocused();
  await expect.poll(order).toEqual(byPrice);
  expect(reads).toHaveLength(before);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const filterCount=readFilter().length;
  await page.clock.fastForward(20_000);
  await expect.poll(()=>readFilter().length).toBeGreaterThan(filterCount);
  await expect(price).toHaveAttribute("aria-checked","true");
  await expect(price).toBeFocused();
  await expect.poll(order).toEqual(byPrice);
  await sort.evaluate(node=>node.parentElement.scrollIntoView({block:"start"}));
  await page.screenshot({path:info.outputPath("winterfell-mobile-discovery-sort.png"),animations:"disabled"});

  await availability.nth(1).click();
  await expect(page.getByText("Showing services matching Trim",{exact:true})).toBeVisible();
  await expect(page.getByText(day,{exact:true})).toBeVisible();
  await expect.poll(()=>reads.findLast(params=>params.tenant_id)).toMatchObject({tenant_id:"violet",day,service:"Trim"});
  expect(writes).toEqual([]);
});
