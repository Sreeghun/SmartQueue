import {expect,test} from "@playwright/test";

const starts=["2030-11-03T08:30:00Z","2030-11-03T09:30:00Z"];
const ends=["2030-11-03T09:00:00Z","2030-11-03T10:00:00Z"];
const offsets=["UTC-07:00","UTC-08:00"];
const timezone="America/Los_Angeles";
const slots=starts.map((start,i)=>({id:"sample-slot-"+i,tenant_id:"sample-studio",business:"Sample Studio",
  category:"salon",timezone,professional:"Sample stylist",specialty:"Consultation",
  service:"Sample consultation",service_id:"sample-service",starts_at:start,ends_at:ends[i],
  estimated_start:start,estimated_finish:ends[i],upper_finish:ends[i],duration_min:30,buffer_min:0,
  allocation:"appointment",available:true,published:true}));
const session={session_id:"clock-fixture-session",user_id:"fixture-customer",expires_at:"2099-01-01T00:00:00Z",
  can_use_operations:false,can_use_queue:false};

for(const [width,scale,chosen] of [[320,200,0],[390,175,1]])test(`repeated business clock times have distinct booking choices at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2030-11-03T07:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){
      writes.push([req.method(),path]);
      return route.fulfill({status:405,json:{}});
    }
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:slots});
    if(path.endsWith("/profile"))return route.fulfill({json:{id:"sample-studio",name:"Sample Studio",timezone}});
    if(path.includes("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book");
  await page.addStyleTag({content:`html{font-size:${scale}% !important;}`});
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const sheet=page.getByRole("dialog",{name:"Book your visit"});
  const options=sheet.getByRole("button",{name:/1:30.*Sample stylist.*Sample consultation/i});
  await expect(options).toHaveCount(2);
  const choice=i=>sheet.getByRole("button",{name:new RegExp(`1:30.*${offsets[i]}.*Sample stylist.*Sample consultation`,"i")});
  await expect(choice(0)).toBeVisible();
  await expect(choice(1)).toBeVisible();
  await choice(chosen).press("Enter");
  await sheet.getByRole("button",{name:"Review selected appointment"}).press("Enter");
  const review=sheet.getByRole("complementary",{name:"Appointment summary"});
  const time=review.locator("time").first();
  await expect(time).toHaveAttribute("datetime",starts[chosen]);
  await expect(time).toContainText(offsets[chosen]);
  await expect(review.locator("time").nth(1)).toContainText("UTC-08:00");
  await expect(review.getByText("Review · Not booked yet")).toBeVisible();
  expect(await sheet.locator(".wf-booking-body").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(writes).toEqual([]);
});
