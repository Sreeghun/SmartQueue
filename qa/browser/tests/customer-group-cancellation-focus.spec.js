import {expect,test} from "@playwright/test";

const start="2030-01-08T12:00:00Z",finish="2030-01-08T12:35:00Z";
const label="LongSyntheticConsultation".repeat(4);
const person="LongSyntheticParticipant".repeat(4);
const branch="LongSyntheticBranch".repeat(5);
const session={session_id:"group-review-session",user_id:"fixture-customer",expires_at:"2099-01-01T00:00:00Z",
  can_use_operations:false,can_use_queue:false};
const receipt={id:"sample-group",deadline:null,risk:"none",estimated_finish:finish,upper_finish:finish,
  items:[1,2].map(i=>({id:"booking-"+i,token_number:i,version:1,status:"confirmed",
    dependent:i===2?{id:"dependent",name:person}:undefined,
    slot:{id:"slot-"+i,tenant_id:"sample-studio",service_id:"service-"+i,business:"Sample Studio",
      service:label,branch_name:branch,professional:"Sample professional",timezone:"UTC",starts_at:start}}))};

for(const [width,zoom] of [[320,200],[390,175]])test(`group cancellation review keeps a safe keyboard default at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2030-01-07T09:00:00Z"));
  const writes=[];
  let reads=0;
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){writes.push([req.method(),path]);return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/booking-groups")){
      expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
      reads++;
      return route.fulfill({json:[receipt]});
    }
    if(path.includes("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book#my-bookings");
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  const panel=page.getByRole("region",{name:"Private group receipts"});
  await panel.getByRole("button",{name:"View group bookings"}).press("Enter");
  await panel.getByText(/Sample Studio · 2 appointments/).press("Enter");
  const open=panel.getByRole("button",{name:"Cancel entire group"});
  await open.press("Enter");
  const review=panel.getByRole("group",{name:"Cancel all 2 appointments?"});
  const keep=review.getByRole("button",{name:"Keep appointments"});
  const confirm=review.getByRole("button",{name:"Confirm group cancellation"});
  await expect(keep).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  for(const button of [keep,confirm]){
    await button.scrollIntoViewIfNeeded();
    expect(await button.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      return rect.height>=44&&rect.left>=0&&rect.right<=innerWidth+1&&
        el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
    })).toBe(true);
  }
  const group=panel.locator("details");
  expect(await group.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(keep).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(review).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(panel.getByText("WF-0001 · confirmed",{exact:true})).toBeVisible();
  await expect(panel.getByText("WF-0002 · confirmed",{exact:true})).toBeVisible();
  expect(reads).toBe(1);
  expect(writes).toEqual([]);
});
