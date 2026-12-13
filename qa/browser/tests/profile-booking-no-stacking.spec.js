import {expect,test} from "@playwright/test";

const business="31883db4-e390-4d0c-9b74-20bee9a960ff";
const name="Synthetic Profile Studio";
const profile={id:business,name,category:"salon",description:"Synthetic profile",locality:"Fixture locality",
  timezone:"Asia/Kolkata",rating:null,rating_count:0};
const start="2030-01-08T10:00:00Z",finish="2030-01-08T10:30:00Z",day="2030-01-08";
const slot={id:"sample-slot",tenant_id:business,business:name,category:"salon",timezone:profile.timezone,
  service_id:"sample-service",service:"Sample consultation",professional:"Sample stylist",specialty:"Styling",
  starts_at:start,ends_at:finish,estimated_start:start,estimated_finish:finish,upper_finish:finish,
  duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};

test("a pending profile handoff never stacks over an appointment change dialog",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2030-01-07T09:00:00Z"));
  let release,settled,first=true;
  const held=new Promise(r=>{release=r;});
  const done=new Promise(r=>{settled=r;});
  const writes=[];
  const existing={id:"existing-booking",status:"confirmed",token_number:17,version:1,source:"self",deadline:null,risk:"none",
    slot:{...slot,id:"existing-slot",available:false}};
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET"){writes.push(req.method());return route.fulfill({status:405,json:{}});}
    if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({json:{session_id:"existing-session",user_id:"existing-customer",
      expires_at:"2030-01-10T00:00:00Z",can_use_operations:false,can_use_queue:false}});
    if(url.pathname.endsWith("/schedule/bookings"))return route.fulfill({json:[existing]});
    if(url.pathname.endsWith("/profile"))return route.fulfill({json:profile});
    if(url.pathname.endsWith("/schedule/catalog")){
      if(url.searchParams.has("day")&&first){
        first=false;
        expect(url.searchParams.get("tenant_id")).toBe(business);
        expect(url.searchParams.get("day")).toBe(day);
        await held;
        try{await route.fulfill({json:[slot]});}catch{/* Changed view may abort. */}
        finally{settled();}
        return;
      }
      return route.fulfill({json:[slot]});
    }
    return route.fulfill({json:{items:[]}});
  });
  try{
    await page.goto("/business/"+business);
    await page.getByRole("link",{name:"Go to appointment booking",exact:true}).press("Enter");
    await expect(page.getByText("Checking fresh profile availability…")).toBeVisible();
    const history=page.locator("#my-bookings");
    await expect(history.getByText("WF-0017",{exact:true})).toBeVisible();
    await history.getByRole("button",{name:"Change appointment time",exact:true}).press("Enter");
    const change=page.getByRole("dialog",{name:"Change appointment time"});
    await expect(change).toBeVisible();
    release();
    await done;
    await expect(page.getByText("Checking fresh profile availability…")).toHaveCount(0);
    await expect(change).toBeVisible();
    await expect(page.getByRole("dialog",{name:"Book your visit"})).toBeHidden();
    expect(writes).toEqual([]);
  }finally{release();await page.unrouteAll({behavior:"wait"});}
});
