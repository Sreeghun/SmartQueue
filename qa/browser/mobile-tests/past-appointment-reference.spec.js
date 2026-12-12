import {expect,test} from "@playwright/test";

const session={access_token:"synthetic-history-session",user_id:"synthetic-customer",expires_at:"2026-12-12T10:00:00Z"};
function booking(day){
  const start="2026-12-"+String(day).padStart(2,"0")+"T10:00:00Z";
  const end=start.replace("10:00","10:30");
  return {id:"history-"+day,token_number:day===2?1:day,status:day===2?"completed":"cancelled",version:1,source:"self",risk:"none",deadline:null,ahead:null,
    slot:{id:"slot-"+day,tenant_id:"sample-studio",service_id:"sample-service",business:day===2?"Second Synthetic Studio":"Synthetic Studio",
      service:"Sample past visit "+day,professional:"Sample stylist",timezone:"UTC",allocation:"appointment",
      category:"salon",specialty:"Styling",available:true,published:true,duration_min:30,buffer_min:0,starts_at:start,
      ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end}};
}


test.use({reducedMotion:"reduce"});

for(const width of [320,390])test("past references find all matching loaded appointments at "+width+"px",async({page},info)=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-11T10:00:00Z"));
  const privateRequests=[];
  let fail=false;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/bookings")){
      privateRequests.push([req.method(),path]);
      if(fail)return route.fulfill({status:503,json:{detail:"History unavailable"}});
      return route.fulfill({json:[...Array.from({length:8},(_,i)=>booking(i+1)),{...booking(12),token_number:1,status:"confirmed",slot:{...booking(12).slot,service:"Upcoming appointment"}}]});
    }
    if(req.method()!=="GET")privateRequests.push([req.method(),path]);
    return route.fulfill({json:path.includes("/schedule/")||path.endsWith("/account/favorites")?[]:{items:[]}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("history@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token"}).click();
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const disclosure=page.getByRole("button",{name:/Show past appointments/});
  const cards=page.getByRole("heading",{name:/Sample past visit/});
  await disclosure.click();
  await expect(cards).toHaveCount(5);
  const initialRequests=privateRequests.slice();
  const field=page.getByRole("textbox",{name:"Past appointment reference"});
  await field.fill("wf-0001");
  await expect(cards).toHaveText(["Sample past visit 2","Sample past visit 1"]);
  await expect(page.getByRole("heading",{name:"Upcoming appointment",exact:true})).toBeVisible();
  await expect(page.getByText("Showing 2 of 2 matching past appointments.")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const completed=page.getByRole("button",{name:"Completed filter",exact:true});
  const all=page.getByRole("button",{name:"All statuses filter",exact:true});
  await completed.focus();
  await page.keyboard.press("Enter");
  await expect(completed).toBeFocused();
  await expect(completed).toHaveAttribute("aria-pressed","true");
  await expect(all).toHaveAttribute("aria-pressed","false");
  await expect(cards).toHaveText(["Sample past visit 2"]);
  await expect(field).toHaveValue("wf-0001");
  await expect(page.getByRole("heading",{name:"Upcoming appointment",exact:true})).toBeVisible();
  for(const button of await page.getByRole("button",{name:/ filter$/}).all()){
    const bounds=await button.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+1);
  }
  if(width===390){
    await completed.evaluate(node=>node.scrollIntoView({block:"center"}));
    await page.screenshot({path:info.outputPath("Winterfell-Mobile-Past-Status.png"),animations:"disabled"});
  }
  const searchAll=page.getByRole("button",{name:"Search all statuses",exact:true});
  const filteredOut=page.getByText("This reference matches a past appointment outside the selected status.",{exact:true});
  await field.fill("WF-0003");
  await expect(cards).toHaveCount(0);
  await expect(filteredOut).toHaveAttribute("aria-live","polite");
  await searchAll.focus();
  const bounds=await searchAll.boundingBox();
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+1);
  expect(await searchAll.evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x+width/2,y+height/2));
  })).toBe(true);
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("WF-0003");
  await expect(all).toHaveAttribute("aria-pressed","true");
  await expect(cards).toHaveText(["Sample past visit 3"]);
  await expect(searchAll).toHaveCount(0);
  expect(privateRequests).toEqual(initialRequests);
  await completed.press("Enter");
  await field.fill("999");
  await expect(page.getByText("No past appointments match the selected filters.")).toBeVisible();
  await expect(searchAll).toHaveCount(0);
  expect(privateRequests).toEqual(initialRequests);
  await all.click();
  await field.fill("12abc");
  await expect(page.getByText("Enter a reference like WF-0042 or just its number.")).toBeVisible();
  await field.fill("999");
  await expect(page.getByText("No past appointments match this reference.")).toBeVisible();
  expect(privateRequests).toEqual(initialRequests);
  fail=true;
  await page.getByRole("button",{name:"Refresh appointments",exact:true}).click();
  await expect(page.getByText("No match in the last loaded history. Refresh to check again.")).toBeVisible();
  await field.fill("3");
  await completed.press("Enter");
  await expect(filteredOut).toHaveCount(0);
  await expect(page.getByText("This reference matches a past appointment in the last loaded history, outside the selected status.")).toBeVisible();
  await searchAll.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("3");
  await expect(cards).toHaveText(["Sample past visit 3"]);
  await expect(searchAll).toHaveCount(0);
  await expect(page.getByText("Could not refresh appointments. Last loaded visits are read-only.")).toBeVisible();
  await page.getByRole("button",{name:"Clear reference search",exact:true}).click();
  await expect(field).toBeFocused();
  await expect(cards).toHaveCount(5);
  await field.fill("1");
  await expect(cards).toHaveCount(2);
  await page.getByRole("button",{name:"Cancelled filter",exact:true}).click();
  await expect(cards).toHaveText(["Sample past visit 1"]);
  await page.getByRole("button",{name:/Hide past appointments/}).click();
  await disclosure.click();
  await expect(field).toHaveValue("");
  await expect(all).toHaveAttribute("aria-pressed","true");
  await expect(cards).toHaveCount(5);
  expect(privateRequests).toEqual([...initialRequests,["GET","/api/v1/schedule/bookings"]]);
});
