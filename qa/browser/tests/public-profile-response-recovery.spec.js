import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
const branch="Central";
const profile={id,name:"Synthetic studio",category:"salon",description:"Synthetic public facts",
  locality:"Sample locality",timezone:"Asia/Kolkata",rating:4.5,rating_count:2,
  opening_hours:[{weekday:0,opens_at:"09:00",closes_at:"17:00"}]};
const start="2026-12-12T11:00:00Z",end="2026-12-12T11:30:00Z";
const slot={id:"sample",tenant_id:id,professional_id:professional,service_id:"sample-service",
  business:profile.name,category:profile.category,timezone:profile.timezone,professional:"Synthetic stylist",specialty:"Styling",
  service:"Sample cut",branch_name:branch,starts_at:start,ends_at:end,estimated_start:start,
  estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};

test.use({viewport:{width:320,height:790},reducedMotion:"reduce"});

async function setup(page,first){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  let reads=0;
  const child=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),path=new URL(request.url()).pathname,headers=request.headers();
    if(request.method()!=="GET")writes.push(path);
    if(path.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(path===`/api/v1/businesses/${id}/profile`){
      expect(headers["x-winterfell-session"]).toBeUndefined();
      expect(headers.cookie).toBeUndefined();
      return route.fulfill(++reads===1?first:{json:profile});
    }
    child.push(path);
    if(path.endsWith("/branches"))return route.fulfill({json:[{name:branch,timezone:profile.timezone,next_appointment:start}]});
    if(path.endsWith("/catalog"))return route.fulfill({json:[slot]});
    return route.fulfill({status:404,json:{}});
  });
  return {child,writes,reads:()=>reads};
}

for(const [route,invalid,readyHeading] of [
  [`/business/${id}`,null,profile.name],
  [`/business/${id}/branches/${Buffer.from(branch).toString("hex")}`,
    {...profile,timezone:"Invalid/Zone"},branch],
  [`/business/${id}/professionals/${professional}`,
    {...profile,opening_hours:[{weekday:0,opens_at:11,closes_at:"17:00"}]},"Synthetic stylist"],
]){
  test(`invalid successful business response stays on ${readyHeading} route and retries before child reads`,async({page},info)=>{
    const fixture=await setup(page,{json:invalid});
    await page.goto(route);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Could not load this business right now.");
    await expect(page.getByRole("heading",{name:"Business not available"})).toHaveCount(0);
    await expect(page.getByText(profile.description)).toHaveCount(0);
    expect(fixture.child).toEqual([]);
    const retry=page.getByRole("button",{name:"Retry profile"});
    await retry.focus();
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    if(invalid===null)await page.locator("main section").screenshot({
      path:info.outputPath("winterfell-public-profile-retry.png"),animations:"disabled",style:"nextjs-portal{display:none}",
    });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading",{name:readyHeading,exact:true})).toBeVisible();
    await expect(page.getByRole("main")).toBeFocused();
    await expect(page).toHaveURL(new RegExp(route+"$"));
    expect(fixture.reads()).toBe(2);
    await expect.poll(()=>fixture.child.length).toBeGreaterThan(0);
    expect(fixture.writes).toEqual([]);
  });
}

test("a genuine 404 remains unavailable without retry or child reads",async({page})=>{
  const fixture=await setup(page,{status:404,json:{code:"RESOURCE_NOT_FOUND"}});
  await page.goto(`/business/${id}`);
  await expect(page.getByRole("heading",{name:"Business not available"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Retry profile"})).toHaveCount(0);
  expect(fixture.reads()).toBe(1);
  expect(fixture.child).toEqual([]);
  expect(fixture.writes).toEqual([]);
});
