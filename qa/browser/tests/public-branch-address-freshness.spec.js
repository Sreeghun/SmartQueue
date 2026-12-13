import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff",name="North and Central Synthetic Consultation and Community Care Branch";
const address="42 Synthetic Avenue, Example Service and Consultation Complex, Example Street beside the Public Transit Stop, Synthetic District, Illustrative City";
const profile={id,name:"Sample Studio for Customer Access",category:"salon",description:"Synthetic public facts",locality:"Example neighborhood",
  timezone:"Asia/Kolkata",rating:null,rating_count:0};
const start="2026-12-10T19:30:00Z",end="2026-12-10T20:00:00Z",day="2026-12-11";
const branch={name,timezone:profile.timezone,next_appointment:start,public_address:address};
const slot={id:"slot",tenant_id:id,business:profile.name,category:profile.category,timezone:profile.timezone,branch_name:name,
  professional:"Sample professional",service:"Long consultation and preventative treatment discussion",specialty:"Styling",available:true,published:true,
  allocation:"appointment",duration_min:30,buffer_min:0,starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};

test.use({reducedMotion:"reduce"});
for(const [width,zoom] of [[320,200],[390,175]])test(`branch address removed at freshness refresh without losing scoped booking (${width}px)`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.clock.install({time:new Date("2026-12-10T16:00:00Z")});
  const writes=[];let branchReads=0;
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(path.endsWith("/profile"))return route.fulfill({json:profile});
    if(path.endsWith("/branches")){
      branchReads++;
      return route.fulfill({json:[branchReads===1?branch:{...branch,public_address:null}]});
    }
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
    return route.fulfill({status:404,json:{}});
  });
  await page.addInitScript(()=>{window.mapOpens=[];window.open=(...args)=>{window.mapOpens.push(args);return null;};});
  await page.goto("/business/"+id+"/branches/"+Buffer.from(name).toString("hex"));
  const heading=page.getByRole("heading",{name,exact:true});
  await expect(heading).toBeVisible();
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
  const directions=page.getByRole("button",{name:"Search in Google Maps",exact:true});
  const booking=page.getByRole("link",{name:"Go to appointment booking",exact:true});
  await expect(page.getByText(address,{exact:true})).toBeVisible();
  await directions.focus();
  await expect(directions).toBeFocused();
  await page.clock.fastForward(61_000);
  await expect(page.getByText("Branch availability preview expired.")).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();
  await expect(directions).toHaveCount(0);
  await expect(page.getByText(address,{exact:true})).toHaveCount(0);
  const refresh=page.getByRole("button",{name:"Refresh branch"});
  await refresh.press("Enter");
  await expect(heading).toBeVisible();
  await expect(page.getByText(/No street address or directions have been verified/)).toBeVisible();
  await expect(page.getByText(address,{exact:true})).toHaveCount(0);
  await expect(directions).toHaveCount(0);
  await expect(booking).toHaveAttribute("href","/book?"+new URLSearchParams({business:id,day,branch:name})+"#discover");
  expect(branchReads).toBe(2);
  expect(await page.evaluate(()=>window.mapOpens)).toEqual([]);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
