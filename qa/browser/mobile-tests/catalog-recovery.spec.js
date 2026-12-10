import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const day="2026-12-12",start=day+"T10:00:00Z",end=day+"T10:30:00Z";
const slot={id:"slot",tenant_id:id,business:"Sample Recovery Studio",category:"salon",
  service:"Sample cut",professional:"Sample Stylist",specialty:"",timezone:"UTC",
  allocation:"appointment",available:true,published:true,duration_min:30,buffer_min:0,
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};

test("Expo rejects malformed discovery and foreign details, then safely retries same filters and date",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  let discovery=0;
  const scoped=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog")){
      expect(req.headers().authorization).toBeUndefined();
      if(!url.searchParams.has("day"))return route.fulfill({json:++discovery===1?{items:[]}:[slot]});
      const count=scoped.push([url.searchParams.get("tenant_id"),url.searchParams.get("day"),url.searchParams.get("service")]);
      return route.fulfill({json:count===1?[slot,{...slot,id:"foreign",tenant_id:"other",professional:"Foreign Stylist"}]:[slot]});
    }
    return route.fulfill({status:404,json:{code:"NOT_FOUND"}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore"}).click();
  await expect(page.getByRole("alert").filter({hasText:"Appointments could not be read."})).toBeVisible();
  await expect(page.getByText("No available appointments found.",{exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"Retry appointments",exact:true}).click();
  await expect(page.getByRole("button",{name:"Explore availability",exact:true})).toBeVisible();
  await page.getByRole("textbox",{name:"Search by service"}).fill("Sample");
  await page.getByRole("button",{name:"Find service"}).click();
  await expect(page.getByText("Next available service: Sample cut")).toBeVisible();
  await page.getByRole("button",{name:"Explore availability",exact:true}).click();
  const error=page.getByRole("alert").filter({hasText:"Availability could not be read."});
  await expect(error).toBeVisible();
  await expect(page.getByText("Foreign Stylist",{exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:/Sample Stylist · Sample cut/})).toHaveCount(0);
  await expect(page.getByText("No matching available time. Try another selection.")).toHaveCount(0);
  const retry=page.getByRole("button",{name:"Check this date again"});
  await retry.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("winterfell-mobile-date-retry.png"),animations:"disabled"});
  await retry.click();
  await expect(page.getByRole("button",{name:/Sample Stylist · Sample cut/})).toBeVisible();
  expect(scoped).toEqual([[id,day,"Sample"],[id,day,"Sample"]]);
  expect(writes).toEqual([]);
});
