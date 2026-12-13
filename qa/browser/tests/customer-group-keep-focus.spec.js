import {expect, test} from "@playwright/test";

test.use({timezoneId:"America/Los_Angeles",reducedMotion:"reduce"});

for(const [width,zoom,keepOutside] of [[320,200,false],[390,175,false],[390,175,true]]) test(`keep current group appointments leaves focus ${keepOutside?"outside":"on opener"} without moving any visit (${width}px)`,async({page}) => {
  const edit=false;
  await page.setViewportSize({width,height:844});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const provider=(id,service,hour,serviceId)=>({
    id,tenant_id:"sample",service,service_id:serviceId,professional:"Sample specialist",
    business:"Sample Group Studio",category:"salon",timezone:"Asia/Kolkata",allocation:"appointment",published:true,available:true,
    specialty:"Salon",starts_at:day+"T"+hour+":00:00Z",ends_at:day+"T"+hour+":30:00Z",
    estimated_start:day+"T"+hour+":00:00Z",estimated_finish:day+"T"+hour+":30:00Z",
    upper_finish:day+"T"+hour+":40:00Z",duration_min:30,buffer_min:10,
  });
  const old=[provider("a","Haircut","09","hair"),provider("b","Nail care","10","nails")];
  const replacements=[provider("a2","Haircut","13","hair"),provider("b2","Nail care","14","nails")];
  const finish={estimated_finish:replacements[1].estimated_finish,upper_finish:replacements[1].upper_finish,
    deadline:day+(edit?"T14:35:00.000Z":"T14:35:00Z"),risk:"tight"};
  let receipt={...finish,deadline:edit?day+"T12:05:00Z":finish.deadline,id:"example-group",items:old.map((slot,index)=>({
    id:"old-"+index,slot,token_number:index+1,status:"confirmed",source:"self",version:1,deadline:finish.deadline,risk:"tight",
    dependent:index?{id:"sample-dependent",name:"Casey Example"}:null,
  }))};
  const posted=[];
  let previewed;
  const deadlineField=edit?{deadline:finish.deadline}:{};
  const expectedItems=[{booking_id:"old-0",expected_version:1,slot_id:"a2"},{booking_id:"old-1",expected_version:1,slot_id:"b2"}];

  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
    if(path==="/auth/web/session")return route.fulfill({json:{
      session_id:"group-sample-session",user_id:"sample",expires_at:new Date(Date.now()+1_800_000).toISOString(),
      can_use_operations:false,can_use_queue:false,
    }});
    if(path==="/schedule/catalog")return route.fulfill({json:replacements});
    if(path==="/schedule/bookings")return route.fulfill({json:receipt.items});
    if(path==="/schedule/booking-groups")return route.fulfill({json:[receipt]});
    if(path==="/schedule/booking-groups/example-group/reschedule/preview"){
      previewed=req.postDataJSON();
      expect(req.headers()["idempotency-key"]).toBeUndefined();
      expect(previewed).toEqual({items:expectedItems,accept_risk:false,...deadlineField});
      return route.fulfill({json:{...finish,slots:replacements,requires_risk_acceptance:true,members:expectedItems.map(
        ({booking_id,slot_id})=>({booking_id,slot_id,deadline:finish.deadline,risk:"tight"})),
      }});
    }
    if(path==="/schedule/booking-groups/example-group/reschedule"){
      expect(req.headers()["x-winterfell-session"]).toBe("group-sample-session");
      expect(req.postDataJSON()).toEqual({items:expectedItems,accept_risk:true,...deadlineField});
      posted.push(req.headers()["idempotency-key"]);
      if(posted.length===1){
        receipt={...receipt,deadline:finish.deadline,items:receipt.items.map((item,index)=>({
          ...item,id:"new-"+index,slot:replacements[index],token_number:4+index,
        }))};
        return route.abort("connectionreset");
      }
      return route.fulfill({status:201,json:receipt});
    }
    if(path==="/schedule/reschedule-proposals")return route.fulfill({json:[]});
    if(path.startsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({status:404,json:{}});
  });
  await page.goto("/book");
  const group=page.getByRole("region",{name:"Private group receipts"});
  await group.getByRole("button",{name:"View group bookings"}).click();
  await group.getByText(/Sample Group Studio.*WF-0001/).click();
  const opener=group.getByRole("button",{name:"Change all appointment times"});
  await expect(opener).toBeVisible();
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
  await opener.press("Enter");
  await group.getByLabel("New time for appointment 1").selectOption("a2");
  await group.getByLabel("New time for appointment 2").selectOption("b2");
  if(edit){
    await group.getByLabel("Finish-by preference").selectOption("edit");
    const input=group.getByLabel("New group finish-by time (Asia/Kolkata)");
    await input.fill(day+"T19:00");
    await expect(group.getByRole("button",{name:"Review group changes"})).toBeDisabled();
    await input.fill(day+"T20:05");
  }
  await group.getByRole("button",{name:"Review group changes"}).click();
  const review=group.getByRole("region",{name:"Change group appointments"});
  await expect(review.getByRole("heading",{name:"Review replacement appointments"})).toBeVisible();
  expect(previewed).toBeTruthy();
  const confirm=review.getByRole("button",{name:"Confirm all appointment changes"});
  await expect(confirm).toBeDisabled();
  expect(posted).toHaveLength(0);
  const consent=review.getByRole("checkbox",{name:/I accept/});
  await consent.check();
  await expect(confirm).toBeEnabled();
  const keep=review.getByRole("button",{name:"Keep current appointments"});
  await keep.scrollIntoViewIfNeeded();
  expect(await keep.evaluate(node=>{const r=node.getBoundingClientRect();return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));})).toBe(true);
  const search=page.getByRole("textbox",{name:"Search businesses and categories"});
  if(keepOutside){
    await search.focus();
    await keep.evaluate(node=>node.click());  // Activation without an initial browser focus change.
  } else await keep.press("Enter");
  await expect(review).toHaveCount(0);
  await expect(keepOutside?search:opener).toBeFocused({timeout:1600});
  expect(posted).toHaveLength(0);
  for(const id of [1,2]) await expect(group.getByText(`WF-000${id} · confirmed`,{exact:true})).toBeVisible();
  await opener.press("Enter");
  await expect(group.getByLabel("New time for appointment 1")).toHaveValue("");
  await expect(group.getByLabel("New time for appointment 2")).toHaveValue("");
  await expect(consent).toHaveCount(0);
  expect(posted).toHaveLength(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
