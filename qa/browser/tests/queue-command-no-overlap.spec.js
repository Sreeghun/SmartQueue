import {expect,test} from "@playwright/test";

async function overflow(locator) {
  return locator.evaluateAll(nodes=>nodes.flatMap(node=>{
    const parent=node.getBoundingClientRect();
    const text=document.createRange();
    const probe = Array.from(node.childNodes).find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());
    if(probe)text.selectNodeContents(probe);
    const actual=[
      ...(probe ? Array.from(text.getClientRects()) : []),
      ...Array.from(node.children).map(child=>child.getBoundingClientRect()),
    ];
    return actual.some(child=>child.right>parent.right+1||child.left<parent.left-1)
      ? [node.textContent.trim().slice(0,85)] : [];
  }));
}

async function fixture(page,width,role){
  const tenant={id:"synthetic-studio",name:"HanamkondaHospitalAndResearchCentreWestWing",role,timezone:"UTC",status:"active"};
  const now=new Date();
  const starts_at=new Date(now.valueOf()-600000).toISOString();
  const estimated_finish=new Date(now.valueOf()+1800000).toISOString();
  const service="DermatologyAndAdvancedRehabilitationConsultation";
  const booking={id:"synthetic-booking",token_number:999987,version:2,status:"checked_in",counter_id:"synthetic-counter",ahead:0,
    slot:{starts_at,estimated_finish,timezone:"UTC",allocation:"walk_in",professional:"SyntheticSpecialistReceptionOverflowCoverage",service}};
  const station={id:"synthetic-counter",name:"HanamkondaOutpatientReceptionWestWingCounterA2026",service,
    session_id:"synthetic-lane",session_status:"open",waiting:1,
    active:{id:booking.id,number:booking.token_number,version:booking.version,status:booking.status,starts_at}};
  const writes=[];
  await page.setViewportSize({width,height:800});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
    if(req.method()!=="GET")writes.push(path);
    if(path==="/auth/web/session")return route.fulfill({json:{
      user_id:"synthetic-user",session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",
      can_use_operations:role==="owner",can_use_queue:true,
    }});
    if(path==="/tenants")return route.fulfill({json:{items:[tenant]}});
    if(path==="/services")return route.fulfill({json:{items:[]}});
    if(path==="/schedule/queue")return route.fulfill({json:[booking]});
    if(path==="/queue/my-counters")return route.fulfill({json:[station]});
    return route.fulfill({json:[]});
  });
  await page.goto("/queue");
  await expect(page.getByLabel("Business",{exact:true})).toHaveValue(tenant.id);
  await page.addStyleTag({content:"html{font-size:150%!important}"});
  return {booking,station,writes};
}

for(const width of [320,390,768,1280]){
  test("queue board fits date filters and active controls at "+width,async({page},info)=>{
    const {booking,writes}=await fixture(page,width,"owner");
    await page.getByLabel("Reservation date").selectOption("date");
    await expect(page.getByLabel("Business date")).toBeVisible();
    const row=page.locator(".wf-queue-row").filter({hasText:String(booking.token_number)});
    await expect(row).toBeVisible();
    const sideNav=page.getByRole("navigation",{name:"Business navigation"});
    if(width>700) {
      // Tablet and desktop use a vertical rail. Mobile's horizontal rail may scroll.
      expect(await overflow(sideNav)).toEqual([]);
      expect(await overflow(sideNav.getByRole("link"))).toEqual([]);
      expect(await overflow(sideNav.locator("a span"))).toEqual([]);
      const current=sideNav.getByRole("link",{name:"Queue command"});
      await current.focus();
      await expect(current).toBeFocused();
      await expect(current).toHaveAttribute("aria-current","page");
    }
    const search=page.getByRole("textbox",{name:"Find token, service or professional"});
    await expect(search).toBeVisible();
    const searchWidth=await search.evaluate(input=>{
      const style=getComputedStyle(input),canvas=document.createElement("canvas");
      const context=canvas.getContext("2d");
      context.font=style.font;
      return input.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-context.measureText(input.placeholder).width;
    });
    expect(searchWidth).toBeGreaterThan(0);
    const filterOverflow=await overflow(page.locator(".wf-queue-filters,.wf-queue-filters label"));
    const actionOverflow=await overflow(row.locator(".wf-queue-actions,.wf-queue-actions button"));
    expect({filterOverflow,actionOverflow}).toEqual({filterOverflow:[],actionOverflow:[]});
    const action=row.getByRole("button",{name:"Mark not present"});
    await action.focus();
    await expect(action).toBeFocused();
    const dialog=page.waitForEvent("dialog").then(async dialog=>{
      expect(dialog.message()).toContain(String(booking.token_number));
      await dialog.dismiss();
    });
    await page.keyboard.press("Enter");
    await dialog;
    await expect(action).toBeFocused();
    expect(writes).toEqual([]);
    const skip=page.getByRole("link",{name:"Skip to main content"});
    const skipState=()=>skip.evaluate(link=>{
      const rect=link.getBoundingClientRect();
      return {focused:link===document.activeElement,top:rect.top,bottom:rect.bottom};
    });
    const closedSkip=await skipState();
    expect(closedSkip.focused).toBe(false);
    expect(closedSkip.bottom).toBeLessThan(0);
    await skip.focus();
    const openSkip=await skipState();
    expect(openSkip.focused).toBe(true);
    await expect.poll(async()=> (await skipState()).top).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Enter");
    await expect(page.locator("#wf-main")).toBeFocused();
    // Capture the user's viewport with filters at top; element screenshots can
    // expand Chromium's viewport and paint fixed offscreen elements differently.
    await page.locator(".wf-floor").evaluate(node=>node.scrollIntoView({block:"start"}));
    await page.screenshot({path:info.outputPath("queue-floor-"+width+".png"),animations:"disabled"});
  });

  test("assigned counter name and controls stay contained at "+width,async({page},info)=>{
    const {station,writes}=await fixture(page,width,"counter_staff");
    const card=page.getByRole("region",{name:station.name,exact:true});
    await expect(card).toBeVisible();
    await expect(page.getByRole("link",{name:"Scheduling studio"})).toHaveCount(0);
    const cardOverflow=await overflow(card.locator("h2,.sq-kicker,.sq-actions,.sq-actions button"));
    expect(cardOverflow).toEqual([]);
    const action=card.getByRole("button",{name:"Cancel call"});
    await action.focus();
    await expect(action).toBeFocused();
    const dialog=page.waitForEvent("dialog").then(async dialog=>{
      expect(dialog.message()).toContain(String(station.active.number));
      await dialog.dismiss();
    });
    await page.keyboard.press("Enter");
    await dialog;
    expect(writes).toEqual([]);
    await card.screenshot({path:info.outputPath("queue-counter-"+width+".png"),animations:"disabled"});
  });
}
