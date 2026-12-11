import {expect,test} from "@playwright/test";

async function overflow(locator){
  return locator.evaluateAll(nodes=>nodes.flatMap(node=>{
    const frame=node.getBoundingClientRect(),range=document.createRange();
    range.selectNodeContents(node);
    const rects=Array.from(range.getClientRects()).filter(rect=>rect.width>0);
    return rects.some(rect=>rect.right>frame.right+1||rect.left<frame.left-1)?[node.textContent.trim().slice(0,64)]:[];
  }));
}

for(const width of [320,390,768,1280]){
  test("calendar dates and explicit proposal review fit large text at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2030-01-07T08:00:00Z"));
    const day="2030-01-07",service="DermatologyAndAdvancedRehabilitationConsultationForOutpatientFollowup";
    const branch="HanamkondaSpecialistOutpatientBuildingWestEntranceReception";
    const tenant="synthetic-studio";
    const common={tenant_id:tenant,professional:"Synthetic specialist",professional_id:"synthetic-pro",
      service,service_id:"synthetic-service",branch_name:branch,duration_min:30,buffer_min:0,
      allocation:"appointment",published:true,timezone:"UTC"};
    const old={...common,id:"original",starts_at:day+"T10:00:00Z",available:false};
    const next={...common,id:"replacement",starts_at:day+"T11:00:00Z",available:true};
    const booking={id:"sample-booking",token_number:94,slot:old,source:"self",status:"confirmed",version:3};
    const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace("/api/v1","");
      if(req.method()!=="GET"){
        writes.push(req.postDataJSON());
        return route.fulfill({status:500,json:{message:"The geometry fixture is read-only."}});
      }
      const data={
        "/auth/web/session":{session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true},
        "/tenants":{items:[{id:tenant,name:"Synthetic studio",role:"receptionist",timezone:"UTC",status:"active"}]},
        "/services":{items:[]},
        "/schedule/professionals":[],
        "/schedule/slots":[old,next],
        "/schedule/reception-bookings":[booking],
        "/schedule/catalog":[next],
      }[path];
      return route.fulfill(data?{json:data}:{status:404,json:{}});
    });
    await page.goto("/operations?tab=calendar");
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    const calendar=page.getByRole("region",{name:"Appointment calendar"});
    const week=calendar.locator('[aria-label="Choose business date"]');
    await expect(week.getByRole("button")).toHaveCount(7);
    const weekOverflow=await overflow(week.getByRole("button"));
    const dayGrid=calendar.getByRole("button",{name:"Day grid"});
    await dayGrid.focus();
    await page.keyboard.press("Enter");
    await expect(dayGrid).toHaveAttribute("aria-pressed","true");
    const source=calendar.getByRole("button",{name:/Select WF-0094/});
    await source.focus();
    await page.keyboard.press("Enter");
    const moveOverflow=await overflow(source);
    const replacement=calendar.getByRole("button",{name:"Review replacement"});
    const interval = replacement.locator('xpath=ancestor::article');
    const reserve = interval.getByRole('button',{name:'Reserve at reception'});
    const controls = await Promise.all([interval.boundingBox(),reserve.boundingBox(),replacement.boundingBox()]);
    const [card,reserveBox,reviewBox]=controls;
    expect(card&&reserveBox&&reviewBox).toBeTruthy();
    expect(Math.abs(reserveBox.x-reviewBox.x)).toBeLessThanOrEqual(1);
    expect(reserveBox.y+reserveBox.height).toBeLessThanOrEqual(reviewBox.y);
    for(const control of [reserveBox,reviewBox]) {
      expect(control.x).toBeGreaterThanOrEqual(card.x+4);
      expect(control.x+control.width).toBeLessThanOrEqual(card.x+card.width-4);
      expect(control.height).toBeGreaterThanOrEqual(44);
    }
    expect(await overflow(interval.getByRole('button'))).toEqual([]);
    if(width===320)await interval.screenshot({path:info.outputPath("calendar-interval-actions.png"),animations:"disabled"});
    await reserve.focus();
    await page.keyboard.press("Tab");
    await expect(replacement).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog=page.getByRole("dialog",{name:"Propose a new time"});
    await expect(dialog).toBeVisible();
    const send=dialog.getByRole("button",{name:"Send proposal to customer"});
    await expect(send).toBeDisabled();
    const review=dialog.getByRole("button",{name:"Review selection"});
    await review.focus();
    await page.keyboard.press("Enter");
    await expect(send).toBeEnabled();
    const sheetOverflow=await dialog.evaluate(node=>node.scrollWidth>node.clientWidth+1);
    expect({weekOverflow,moveOverflow,sheetOverflow}).toEqual({weekOverflow:[],moveOverflow:[],sheetOverflow:false});
    await expect(dialog.getByText(/Only the customer can accept/)).toBeVisible();
    await dialog.getByRole("heading",{name:"Propose a new time"}).evaluate(node=>node.scrollIntoView({block:"start"}));
    await page.screenshot({path:info.outputPath("calendar-review-"+width+".png"),animations:"disabled"});
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(replacement).toBeFocused();
    expect(writes).toEqual([]);
  });
}
