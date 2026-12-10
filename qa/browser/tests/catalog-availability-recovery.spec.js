import {expect,test} from "@playwright/test";

const business="31883db4-e390-4d0c-9b74-20bee9a960ff";
const other="31883db4-e390-4d0c-9b74-20bee9a960fe";
const starts_at="2026-12-11T10:00:00Z",end="2026-12-11T10:30:00Z";
const slot={id:"safe-appointment",tenant_id:business,business:"Recovery Studio",category:"salon",timezone:"UTC",
  service:"Synthetic cut",professional:"Sample Stylist",specialty:"Hair",starts_at,ends_at:end,
  estimated_start:starts_at,estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0,
  allocation:"appointment",available:true,published:true};

test.use({viewport:{width:320,height:790},reducedMotion:"reduce"});

test("malformed discovery and foreign availability recover using the same date without writes",async({page},info)=>{
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const scoped=[],writes=[];
  let discovery=0;
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(url.pathname.endsWith("/profile"))return route.fulfill({json:{description:"Synthetic profile",locality:"",rating:null,rating_count:0}});
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({json:[]});
    if(!url.searchParams.has("day"))return route.fulfill({json:++discovery===1?[{...slot,timezone:"Invalid/Zone"}]:[slot]});
    expect(request.headers()["x-winterfell-session"]).toBeUndefined();
    const count=scoped.push([url.searchParams.get("tenant_id"),url.searchParams.get("day")]);
    return route.fulfill({json:count===1?[slot,{...slot,id:"foreign-slot",tenant_id:other,professional:"Foreign Stylist"}]:[slot]});
  });
  await page.goto("/book");
  const discoveryPanel=page.locator("#discover");
  await expect(discoveryPanel.getByRole("alert")).toHaveText("Appointments could not be read. Refresh to try again.");
  await expect(discoveryPanel.getByText("No published appointments found")).toHaveCount(0);
  await discoveryPanel.getByRole("button",{name:"Refresh",exact:true}).click();
  await discoveryPanel.getByRole("button",{name:"Explore availability"}).click();
  const sheet=page.getByRole("dialog",{name:"Book your visit"});
  await expect(sheet.getByRole("alert")).toHaveText("Availability could not be read. Try checking this date again.");
  await expect(sheet.getByText("Foreign Stylist")).toHaveCount(0);
  await expect(sheet.getByRole("button",{name:/Sample Stylist · Synthetic cut/})).toHaveCount(0);
  await expect(sheet.getByRole("button",{name:"Confirm appointment"})).toHaveCount(0);
  const retry=sheet.getByRole("button",{name:"Check this date again"});
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await sheet.getByRole("group",{name:"Availability refresh"}).screenshot({path:info.outputPath("winterfell-availability-retry.png"),animations:"disabled",
    style:"nextjs-portal{display:none}"});
  await page.keyboard.press("Enter");
  await expect(sheet.getByLabel("Jump to date")).toHaveValue("2026-12-11");
  await expect(sheet.getByRole("button",{name:/Sample Stylist · Synthetic cut/})).toHaveAttribute("aria-pressed","false");
  await expect(retry).toBeFocused();
  expect(scoped).toEqual([[business,"2026-12-11"],[business,"2026-12-11"]]);
  expect(writes).toEqual([]);
});
