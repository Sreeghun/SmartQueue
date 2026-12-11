import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
const name="Sample appointment professional";
const profile={id,name:"Synthetic Studio",category:"salon",description:"",locality:"",timezone:"UTC",rating:null,rating_count:0};
const slot={id:"sample-slot",tenant_id:id,allocation:"appointment",available:true,published:true,
  professional_id:professional,professional:name,specialty:"Business-listed consultation",
  starts_at:"2032-01-07T13:00:00Z",service:"Sample service",branch_name:"Sample branch",timezone:"UTC"};

for(const width of [320,390])test(`professional handoff stays honest and focus recovers at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.install({time:new Date("2030-01-07T12:00:00Z")});
  let reads=0;
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET")writes.push(request.method());
    if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(url.pathname.endsWith("/profile"))return route.fulfill({json:profile});
    if(url.pathname.endsWith("/schedule/catalog")){
      expect(url.searchParams.get("tenant_id")).toBe(id);
      expect(request.headers()["x-winterfell-session"]).toBeUndefined();
      reads++;
      return route.fulfill({json:[{...slot,starts_at:reads===1?slot.starts_at:"2030-01-07T13:00:00Z"}]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto(`/business/${id}/professionals/${professional}`);
  await page.addStyleTag({content:"html{font-size:150% !important;}"});
  await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
  await expect(page.getByText("This listing does not verify professional credentials.")).toBeVisible();
  const panel=page.locator("section[aria-labelledby=professional-appointment-preview]");
  const scoped=panel.getByRole("link",{name:"Go to appointment booking"});
  const generic=panel.getByRole("link",{name:"Browse other appointments"});
  await expect(scoped).toHaveCount(0);
  await expect(generic).toHaveAttribute("href","/book#discover");
  await expect(generic).toHaveClass(/sq-outline/);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  if(width===390)await panel.screenshot({path:info.outputPath("professional-limited-preview.png"),animations:"disabled"});
  await generic.focus();
  await page.clock.fastForward(61_000);
  await expect(panel).toBeFocused();
  await expect(panel.getByRole("status")).toContainText("Availability preview expired.");
  await expect(generic).toHaveCount(0);
  await panel.getByRole("button",{name:"Refresh availability"}).focus();
  await page.keyboard.press("Enter");
  const query=new URLSearchParams({business:id,day:"2030-01-07",professional}).toString();
  await expect(scoped).toHaveAttribute("href","/book?"+query+"#discover");
  await expect(panel).toBeFocused();
  await expect(generic).toHaveCount(0);
  expect(reads).toBe(2);
  expect(writes).toEqual([]);
});
