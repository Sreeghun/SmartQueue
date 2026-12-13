import {expect,test} from "@playwright/test";

const tenant={id:"stale-review-studio",name:"Synthetic Workspace",role:"receptionist",timezone:"Asia/Kolkata",status:"active"};
const session={session_id:"stale-review-operator",user_id:"operator",expires_at:"2099-01-01T00:00:00Z",
  can_use_operations:true,can_use_queue:false};
const service="Specialist follow-up consultation at the community appointment studio";
const booking={id:"reviewed-booking",token_number:41,status:"checked_in",source:"reception",deadline:null,risk:"none",version:1,
  slot:{tenant_id:tenant.id,timezone:tenant.timezone,professional:"Synthetic specialist",service,
    starts_at:"2030-01-08T08:00:00Z",estimated_finish:"2030-01-08T08:30:00Z"}};
const other={...booking,id:"other-booking",token_number:42,slot:{...booking.slot,service:"Adjacent booked visit"}};

for(const [width,zoom] of [[320,200],[390,175]])test(`staff can see the exact reviewed reservation after a status change at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2030-01-07T09:00:00Z"));
  let reads=0,refreshRequested=false,release;
  const delayed=new Promise(resolve=>{release=resolve;});
  const lookups=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace("/api/v1","");
    if(req.method()!=="GET"){writes.push([req.method(),path]);return route.fulfill({status:405,json:{}});}
    if(path==="/auth/web/session")return route.fulfill({json:session});
    if(path==="/tenants")return route.fulfill({json:{items:[tenant]}});
    if(path==="/services")return route.fulfill({json:{items:[]}});
    if(path==="/schedule/reception-bookings"){
      expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
      expect(req.headers()["x-tenant-id"]).toBe(tenant.id);
      if(url.searchParams.has("token_number")){lookups.push(url.searchParams.get("token_number"));return route.fulfill({json:[]});}
      if(!refreshRequested)return route.fulfill({json:[booking,other]});
      reads++;
      await delayed;
      return route.fulfill({json:[{...booking,status:"serving",version:2},other]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto("/operations?tab=reservations");
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  const panel=page.locator("#ops-bookings");
  const filter=panel.getByLabel("Show loaded reservations");
  const reviewed=panel.locator("#reservation-reviewed-booking");
  const neighbor=panel.locator("#reservation-other-booking");
  await filter.selectOption("checked_in");
  await reviewed.getByRole("button",{name:"cancel",exact:true}).press("Enter");
  const dialog=page.getByRole("dialog",{name:"Cancel reservation"});
  const confirm=dialog.getByRole("button",{name:"Confirm cancellation"});
  const reveal=dialog.getByRole("button",{name:"See updated reservation"});
  const keep=dialog.getByRole("button",{name:"Keep reservation"});
  const refresh=dialog.getByRole("button",{name:"Refresh reservation board"});
  const reachable=async control=>{
    await control.scrollIntoViewIfNeeded();
    return control.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0&&r.right<=innerWidth+1&&
        el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
  };
  await expect(keep).toBeFocused();
  for(const control of [keep,refresh,confirm])expect(await reachable(control)).toBe(true);
  await expect(confirm).toBeEnabled();
  refreshRequested=true;
  try{
    await refresh.press("Enter");
    await expect.poll(()=>reads).toBe(1);
    await expect(confirm).toBeDisabled();
    await expect(reveal).toHaveCount(0);
  }finally{release();}
  await expect(dialog.getByRole("alert")).toContainText("This reservation changed.");
  await expect(confirm).toBeDisabled();
  await expect(reveal).toBeVisible();
  expect(await reachable(reveal)).toBe(true);
  expect((await reveal.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await reveal.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole("heading",{name:"Booking result"})).toBeFocused();
  await expect(panel.getByRole("searchbox",{name:"Booking reference"})).toHaveValue("WF-0041");
  await expect(reviewed.getByText(/reception · serving/)).toBeVisible();
  await expect(reviewed.getByRole("button",{name:"complete",exact:true})).toBeEnabled();
  await expect(reviewed.getByRole("button",{name:"cancel",exact:true})).toHaveCount(0);
  await expect(neighbor).toHaveCount(0);
  await panel.getByRole("button",{name:"Clear lookup"}).press("Enter");
  await expect(panel.getByRole("searchbox",{name:"Booking reference"})).toBeFocused();
  await expect(filter).toHaveValue("checked_in");
  await expect(reviewed).toHaveCount(0);
  await expect(neighbor).toBeVisible();
  expect(reads).toBe(1);
  expect(lookups).toEqual([]);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
