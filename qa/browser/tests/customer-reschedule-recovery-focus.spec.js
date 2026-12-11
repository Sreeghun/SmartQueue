import {expect,test} from "@playwright/test";

const day="2026-12-12",tenant="synthetic-studio",service="Preventive Consultation and Extended Follow-up Review";
const base={tenant_id:tenant,service_id:"fixture-service",business:"Synthetic Customer Recovery Studio",category:"salon",
  timezone:"Asia/Kolkata",professional:"Synthetic appointment professional with a long label",
  branch_name:"North and Central Synthetic Recovery Branch",specialty:"Styling",allocation:"appointment",available:true,published:true,
  duration_min:30,buffer_min:0,service};
const from={...base,id:"original-slot",starts_at:day+"T10:00:00Z",ends_at:day+"T10:30:00Z",
  estimated_start:day+"T10:00:00Z",estimated_finish:day+"T10:30:00Z",upper_finish:day+"T10:30:00Z"};
const to={...from,id:"replacement-slot",starts_at:day+"T11:00:00Z",ends_at:day+"T11:30:00Z",estimated_start:day+"T11:00:00Z",
  estimated_finish:day+"T11:30:00Z",upper_finish:day+"T11:30:00Z"};
const booking={id:"original-booking",token_number:51,status:"confirmed",version:1,source:"self",deadline:null,risk:"none",ahead:null,slot:from};
const session={session_id:"synthetic-reschedule-session",user_id:"fixture-customer",expires_at:"2026-12-11T10:00:00Z",
  can_use_operations:false,can_use_queue:false};
async function setup(page,zoom,respond,simulateClock=false){
  if(simulateClock)await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const reads=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:[booking]});
    if(path.endsWith("/schedule/catalog")){
      const actualDay=url.searchParams.get("day");
      if(!actualDay)return route.fulfill({json:[to]});
      expect(actualDay).toBe(day);
      expect(url.searchParams.get("tenant_id")).toBe(tenant);
      reads.push(actualDay);
      const response=await respond(reads.length);
      await route.fulfill(response).catch(error=>{if(!simulateClock)throw error;});
      return;
    }
    if(path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book#my-bookings");
  const opener=page.getByRole("button",{name:"Change appointment time",exact:true});
  await expect(opener).toBeVisible();
  await page.addStyleTag({content:`html{font-size:${zoom}%}`});
  const backgroundWidth=await page.evaluate(()=>document.documentElement.scrollWidth);
  const heading=page.locator("#booking-hero-title");
  await expect(heading).toBeVisible();
  expect(await heading.evaluate(node=>{
    const intro=node.parentElement.getBoundingClientRect(), hero=node.closest(".wf-editorial-hero").getBoundingClientRect();
    const range=document.createRange();range.selectNodeContents(node);
    return [...range.getClientRects()].filter(rect=>rect.width>0).every(rect=>
      rect.left>=Math.max(intro.left,hero.left)-1&&rect.right<=Math.min(intro.right,hero.right)+1);
  })).toBe(true);
  await opener.focus();await page.keyboard.press("Enter");
  const dialog=page.getByRole("dialog",{name:"Change appointment time"});
  await expect(dialog).toBeVisible();
  return {reads,writes,opener,dialog,backgroundWidth};
}
function hitControl(locator){
  return locator.evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&!!hit&&el.contains(hit);
  });
}

test.use({reducedMotion:"reduce"});

for(const [width,height,zoom] of [[320,710,200],[390,844,175],[768,740,200],[1280,900,150]]){
  test(`${width}px rescheduling retry stays focused and exit stays clickable without changing the booking`,async({page},info)=>{
    await page.setViewportSize({width,height});
    let release,retrying=false;const hold=new Promise(resolve=>{release=resolve;});
    const {dialog,opener,reads,writes,backgroundWidth}=await setup(page,zoom,()=>retrying?hold:{status:503,json:{}});
    const retry=dialog.getByRole("button",{name:"Retry availability",exact:true});
    await expect(retry).toBeVisible();
    await retry.focus();
    const initialReads=reads.length;retrying=true;
    try{
      await page.keyboard.press("Enter");
      await expect(retry).toBeFocused();
      await expect(retry).toHaveAttribute("aria-disabled","true");
      await page.keyboard.press("Enter");
      await expect.poll(()=>reads.length).toBe(initialReads+1);
    }finally{release({json:[to]});}
    const date=dialog.getByLabel("New appointment date",{exact:true});
    const choices=dialog.getByRole("combobox",{name:"New appointment time",exact:true});
    await expect(date).toHaveValue(day);
    await expect(choices).toHaveValue("");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(date).toBeFocused();
    await expect(retry).toHaveCount(0);
    await choices.selectOption(to.id);
    const fields=dialog.getByRole("group",{name:"Optional finish-by deadline"});
    const deadlineDate=fields.getByLabel("Finish-by date",{exact:true});
    const deadlineTime=fields.getByLabel("Finish-by time",{exact:true});
    const confirm=dialog.getByRole("button",{name:"Confirm new time",exact:true});
    await deadlineDate.scrollIntoViewIfNeeded();
    expect(await hitControl(deadlineDate)).toBe(true);
    await deadlineDate.fill(day);
    await expect(fields.getByRole("status")).toContainText("Enter both a date and a time");
    await expect(confirm).toBeDisabled();
    await deadlineTime.scrollIntoViewIfNeeded();
    expect(await hitControl(deadlineTime)).toBe(true);
    await deadlineTime.fill("17:20");
    await expect(confirm).toBeEnabled();
    await expect(deadlineDate).toHaveValue(day);
    await expect(deadlineTime).toHaveValue("17:20");
    const dateBox=await deadlineDate.boundingBox(),timeBox=await deadlineTime.boundingBox();
    expect(dateBox.y+dateBox.height).toBeLessThan(timeBox.y);
    if(width===320){
      const dateTimeRows=deadlineDate.locator("../..");
      await dateTimeRows.scrollIntoViewIfNeeded();
      await dateTimeRows.screenshot({path:info.outputPath("winterfell-finish-by-200.png"),animations:"disabled"});
    }
    expect(writes).toEqual([]);
    await fields.getByRole("button",{name:"Clear finish-by time"}).click();
    await expect(deadlineDate).toBeFocused();
    await expect(deadlineDate).toHaveValue("");
    await expect(deadlineTime).toHaveValue("");
    await confirm.evaluate(node=>node.scrollIntoView({block:"center"}));
    const close=dialog.getByRole("button",{name:"Close rescheduling",exact:true});
    expect(await hitControl(confirm)).toBe(true);
    expect(await hitControl(close)).toBe(true);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    expect(await dialog.locator("section").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    expect(backgroundWidth).toBeLessThanOrEqual(width);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===320)await page.screenshot({path:info.outputPath("winterfell-reschedule-close-200.png"),animations:"disabled",style:"nextjs-portal{display:none}"});
    await close.click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.getByText("WF-0051",{exact:true})).toBeVisible();
    expect(writes).toEqual([]);
  });
}

for(const [width,height,zoom] of [[320,710,200],[390,844,175]]){
  test(`${width}px a stalled reschedule lookup keeps the date and waits for a deliberate safe retry`,async({page},info)=>{
    await page.setViewportSize({width,height});
    let release;
    const stalled=new Promise(resolve=>{release=resolve;});
    const returned={...to,id:"fresh-replacement-slot"};
    const {dialog,opener,reads,writes}=await setup(page,zoom,count=>count===1?stalled:{json:[returned]},true);
    try{
      await expect.poll(()=>reads.length).toBe(1);
      await expect(dialog.getByRole("status")).toContainText("Loading available times");
      await page.clock.fastForward(11_000);
      const notice=dialog.getByRole("alert");
      const date=dialog.getByLabel("New appointment date",{exact:true});
      const retry=dialog.getByRole("button",{name:"Retry availability",exact:true});
      const confirm=dialog.getByRole("button",{name:"Confirm new time",exact:true});
      await expect(notice).toHaveText("Availability lookup timed out. Your date is still selected. Retry availability.");
      await expect(date).toHaveValue(day);
      await expect(confirm).toBeDisabled();
      expect(reads).toEqual([day]);
      await date.focus();
      // Chromium exposes the individual segments of native date fields.
      for(let i=0;i<6&&!(await retry.evaluate(node=>node===document.activeElement));i++)await page.keyboard.press("Tab");
      await expect(retry).toBeFocused();
      await retry.scrollIntoViewIfNeeded();
      expect(await hitControl(retry)).toBe(true);
      if(width===390)await notice.screenshot({path:info.outputPath("winterfell-reschedule-availability-timeout.png"),animations:"disabled"});
      await page.keyboard.press("Enter");
      const choices=dialog.getByRole("combobox",{name:"New appointment time",exact:true});
      await expect(choices).toHaveValue("");
      await expect(retry).toBeFocused();
      await expect.poll(()=>reads.length).toBe(2);
      release({json:[to]});
      await expect(choices.locator("option")).toHaveCount(2);
      await expect(choices.locator("option").last()).toHaveAttribute("value",returned.id);
      await expect(confirm).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      await expect(page.getByText("WF-0051",{exact:true})).toBeVisible();
      expect(writes).toEqual([]);
    }finally{release({json:[to]});}
  });
}
