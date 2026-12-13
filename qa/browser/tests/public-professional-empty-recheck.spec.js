import {expect,test} from "@playwright/test";

const business="31883db4-e390-4d0c-9b74-20bee9a960ff";
const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
const name="Sample appointment professional";
const profile={id:business,name:"Synthetic Studio",category:"salon",description:"",locality:"",timezone:"UTC",rating:null,rating_count:0};
const slot={id:"sample-slot",tenant_id:business,allocation:"appointment",available:true,published:true,
  professional_id:professional,professional:name,business:profile.name,service_id:"matching-service",category:"salon",specialty:"Business-listed consultation",
  starts_at:"2030-01-07T13:00:00Z",ends_at:"2030-01-07T13:30:00Z",duration_min:30,buffer_min:0,estimated_start:"2030-01-07T13:00:00Z",estimated_finish:"2030-01-07T13:30:00Z",upper_finish:"2030-01-07T13:30:00Z",service:"Sample service",branch_name:"Sample branch",timezone:"UTC"};

for(const [width,textSize] of [[320,200],[390,175],[768,150]])test(`empty professional preview gives clear next steps at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2030-01-07T12:00:00Z"));
  let profileReads=0,catalogReads=0;
  const writes=[],contextReads=[];
  await page.route("**/api/v1/**",async route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET"){writes.push(request.method());return route.fulfill({status:405,json:{}});}
    if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(url.pathname.endsWith("/profile")){profileReads++;return route.fulfill({json:profile});}
    if(url.pathname.endsWith("/schedule/catalog")){
      expect(request.headers()["x-winterfell-session"]).toBeUndefined();
      expect(request.headers()["x-tenant-id"]).toBeUndefined();
      const site=url.searchParams.get("tenant_id"),day=url.searchParams.get("day");
      const other={...slot,id:"other-slot",professional_id:"b49308c3-6082-4187-a26f-7c7547b62c20",professional:"Different professional"};
      if(day){contextReads.push([site,day]);return route.fulfill({json:[slot,other]});}
      if(!site)return route.fulfill({json:[]});
      expect(site).toBe(business);
      catalogReads++;
      return route.fulfill({json:catalogReads===1?[other]:[slot]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto(`/business/${business}/professionals/${professional}`);
  await page.addStyleTag({content:`html{font-size:${textSize}% !important;}`});
  const preview=page.locator("section[aria-labelledby=professional-appointment-preview]");
  await expect(preview.getByRole("heading",{name:"No times shown for this professional"})).toBeVisible();
  await expect(preview.getByRole("status")).toContainText("It is not a complete schedule.");
  await expect(preview.getByText("Different professional")).toHaveCount(0);
  await expect(preview.getByRole("link",{name:"Browse other appointments"})).toHaveAttribute("href","/book#discover");
  const scoped=preview.getByRole("link",{name:"Go to appointment booking"});
  await expect(scoped).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  const recheck=preview.getByRole("button",{name:"Check published times again"});
  await recheck.focus();
  await page.keyboard.press("Enter");
  await expect(preview).toBeFocused();
  await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
  await expect(scoped).toHaveAttribute("href","/book?"+new URLSearchParams({business,day:"2030-01-07",professional})+"#discover");
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect({profileReads,catalogReads,writes}).toEqual({profileReads:1,catalogReads:2,writes:[]});
  await scoped.press("Enter");
  await expect(page).toHaveURL(new RegExp("/book\\?"));
  const modal=page.getByRole("dialog",{name:"Book your visit"});
  await expect(modal).toBeVisible();
  await expect(modal.getByLabel("Jump to date")).toHaveValue("2030-01-07");
  await expect(modal.getByRole("button",{name:/Sample appointment professional · Sample service/})).toHaveAttribute("aria-pressed","false");
  await expect(modal.getByText("Different professional")).toHaveCount(0);
  await expect(modal.getByRole("button",{name:"Confirm appointment",exact:true})).toHaveCount(0);
  expect(contextReads.length).toBeGreaterThan(0);
  expect(contextReads.every(([id,date])=>id===business&&date==="2030-01-07")).toBe(true);
  expect(writes).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp("/business/"+business+"/professionals/"+professional+"$"));
  await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
  await expect(scoped).toBeVisible();
  await expect(modal).toHaveCount(0);
  expect(writes).toEqual([]);

});
