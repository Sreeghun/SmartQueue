import {expect,test} from "@playwright/test";

const date="2026-12-12";
const row=(name,id,hour,price)=>({
  id:"slot-"+id,tenant_id:id,business:name,category:"salon",timezone:"UTC",service:"Trim",specialty:"Styling",
  professional:"Sample stylist",available:true,published:true,allocation:"appointment",
  starts_at:`${date}T${hour}:00:00Z`,ends_at:`${date}T${hour}:30:00Z`,
  estimated_start:`${date}T${hour}:00:00Z`,estimated_finish:`${date}T${hour}:30:00Z`,
  upper_finish:`${date}T${hour}:30:00Z`,duration_min:30,buffer_min:0,
  price_minor:price,price_currency:price===null?null:"INR",
});
const rows=[
  row("Unlisted Studio","unlisted","09",null),
  row("Amber Studio","amber","10",60000),
  row("Violet Studio","violet","11",30000),
  row("Indigo Studio","indigo","12",30000),
  row("Sample Free Studio","free","13",0),
];

test.use({viewport:{width:320,height:790},reducedMotion:"reduce"});

test("Explore sorts current cards by shown price, retains filters through refresh, and opens the same business/date",async({page},info)=>{
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const catalogReads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/schedule/catalog")){
      const tenant=url.searchParams.get("tenant_id"),day=url.searchParams.get("day"),service=url.searchParams.get("service");
      catalogReads.push([tenant,day,service]);
      return route.fulfill({json:tenant?rows.filter(row=>row.tenant_id===tenant):[rows[2],rows[4],rows[1],rows[0],rows[3]]});
    }
    if(path.endsWith("/profile"))return route.fulfill({json:{description:"Synthetic listing",locality:"",
      rating:null,rating_count:0}});
    return route.fulfill({status:401,json:{code:"AUTH_REQUIRED"}});
  });
  await page.goto("/book");
  const discover=page.locator("#discover");
  const cards=discover.locator(".wf-business h3");
  const sort=discover.getByRole("combobox",{name:"Sort appointments"});
  await expect(cards).toHaveText(rows.map(row=>row.business));
  await expect(sort).toHaveValue("soonest");

  const service=discover.getByRole("textbox",{name:"Search by service"});
  await service.fill("Trim");
  await discover.getByRole("button",{name:"Find service"}).click();
  await expect(discover.getByText("Next available service: Trim")).toHaveCount(5);
  const originalCount=catalogReads.length;
  await sort.focus();
  await page.keyboard.press("End");
  await expect(sort).toHaveValue("price");
  const ordered=["Sample Free Studio","Violet Studio","Indigo Studio","Amber Studio","Unlisted Studio"];
  await expect(cards).toHaveText(ordered);
  await expect(sort).toBeFocused();
  expect(catalogReads).toHaveLength(originalCount);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.clock.fastForward(20_000);
  await expect.poll(()=>catalogReads.length).toBe(originalCount+1);
  await expect(cards).toHaveText(ordered);
  await expect(sort).toHaveValue("price");
  await expect(sort).toBeFocused();
  await sort.evaluate(control=>control.scrollIntoView({block:"start"}));
  await page.screenshot({path:info.outputPath("winterfell-discovery-sort.png"),animations:"disabled",
    style:"nextjs-portal{display:none}header.sq-nav{visibility:hidden}"});

  const card=cards.filter({hasText:"Violet Studio"}).locator("../..");
  await card.getByRole("button",{name:"Explore availability"}).click();
  const sheet=page.getByRole("dialog",{name:"Book your visit"});
  await expect(sheet.getByRole("heading",{name:"Violet Studio"})).toBeVisible();
  await expect(sheet.getByLabel("Jump to date")).toHaveValue(date);
  await expect.poll(()=>catalogReads.at(-1)).toEqual(["violet",date,"Trim"]);
  await expect(sheet.getByRole("button",{name:"Confirm appointment"})).toHaveCount(0);
  expect(writes).toEqual([]);
});
