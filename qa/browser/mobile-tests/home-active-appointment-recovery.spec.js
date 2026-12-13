import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const booking={id:"sample-visit",token_number:34,status:"confirmed",version:1,source:"self",risk:"none",deadline:null,ahead:null,
  slot:{id:"sample-visit-slot",tenant_id:"synthetic-clinic",business:"Private Sample Clinic",service:"Synthetic private visit",
    professional:"Sample practitioner",service_id:"sample-service",timezone:"Asia/Kolkata",allocation:"appointment",
    starts_at:start,ends_at:end,estimated_start:start,estimated_finish:null,upper_finish:null,
    category:"salon",specialty:"Styling",duration_min:30,buffer_min:0,available:true,published:true}};
const later={...booking,id:"later-visit",token_number:35,slot:{...booking.slot,id:"later-slot",
  service:"Later synthetic visit",starts_at:"2026-12-12T15:00:00Z",ends_at:"2026-12-12T15:30:00Z",
  estimated_start:"2026-12-12T15:00:00Z"}};
const longBusiness="DistinctiveClinic".repeat(8),longProfessional="ProfessionalName".repeat(8),longBranch="SpecialistBranch".repeat(7);
const longLocation={...booking.slot,business:longBusiness,professional:longProfessional,branch_name:longBranch};
const waitingVisit={...booking,id:"waiting-visit",token_number:36,status:"checked_in",slot:{...booking.slot,id:"waiting-slot",
  service:"Other checked-in visit"}};
const listing={...booking.slot,id:"public-availability",tenant_id:"synthetic-public",business:"Independent Demo Studio",
  estimated_finish:end,upper_finish:end};
const session={access_token:"sample-appointment-session",user_id:"fixture-user",expires_at:"2026-12-14T09:00:00Z"};
test.use({reducedMotion:"reduce",hasTouch:true});

for(const width of [320,390]){
  test(`${width}px Home shows verified visit progress and hides it during read-only recovery`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.clock.install({time:new Date("2026-12-12T09:59:30Z")});
    let phase="initial",reads=0,finish;
    const waiting=new Promise(resolve=>{finish=resolve;});
    const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
      if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
      if(req.method()!=="GET")writes.push(path);
      if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[listing]});
      if(path.endsWith("/schedule/bookings")){
        expect(req.headers().authorization).toBe("Bearer "+session.access_token);
        reads++;
        if(phase==="failed")return route.fulfill({status:503,json:{}});
        if(phase==="held")await waiting;
        const status=phase==="held"?"checked_in":phase==="serving"?"serving":"confirmed";
        const version=phase==="held"?2:phase==="serving"?3:1;
        return route.fulfill({json:[later,...(phase==="serving"?[waitingVisit]:[]),{...booking,status,version,slot:longLocation}]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile",exact:true}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("home-test@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"Home",exact:true}).click();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    await expect(page.getByRole("heading",{name:"Active appointment",exact:true})).toBeVisible();
    const reference=page.getByText("WF-0034",{exact:true});
    const status=label=>page.getByText("Status: "+label,{exact:true});
    const scheduled=page.getByText(/^Scheduled time: /);
    await expect(reference).toBeVisible();
    for(const label of [longBusiness+" · "+longProfessional,longBranch]){
      const text=page.getByText(label,{exact:true});
      await expect(text).toBeVisible();
      expect(await text.evaluate(node=>{
        const range=document.createRange();
        range.selectNodeContents(node);
        const bounds=node.getBoundingClientRect();
        const lines=[...range.getClientRects()];
        return lines.length>1&&lines.every(line=>line.left>=bounds.left-1&&line.right<=bounds.right+1);
      }),"full location label reflows inside the appointment card").toBe(true);
    }

    await expect(page.getByText("WF-0035",{exact:true})).toHaveCount(0);
    await expect(status("Confirmed")).toHaveAttribute("aria-live","polite");
    await expect(scheduled).toBeVisible();
    await expect(page.getByText("Estimated finish unavailable",{exact:true})).toBeVisible();
    await expect(page.getByText(/1970/)).toHaveCount(0);

    await page.getByRole("button",{name:"View booking",exact:true}).focus();
    phase="failed";
    await page.clock.fastForward(21_000);
    const failure=page.getByText("Could not confirm your active appointment. Check again for the latest status.",{exact:true});
    await expect(failure).toBeVisible();
    await expect(reference).toHaveCount(0);
    await expect(status("Confirmed")).toHaveCount(0);
    await expect(scheduled).toHaveCount(0);
    await expect(page.getByText("Synthetic private visit",{exact:true})).toHaveCount(0);
    await expect(page.getByRole("button",{name:"View booking",exact:true})).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Explore appointments for Independent Demo Studio",exact:true})).toBeVisible();
    const retry=page.getByRole("button",{name:"Check active appointment",exact:true});
    await expect(retry).toBeFocused();
    await retry.evaluate(node=>node.scrollIntoView({block:"center"}));
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-home-active-appointment-recovery.png"),animations:"disabled"});

    phase="held";
    const previousReads=reads;
    try{
      if(width===320){await retry.focus();await page.keyboard.press("Enter");}
      else await retry.tap();
      await expect(retry).toHaveAttribute("aria-busy","true");
      await expect(reference).toHaveCount(0);
      if(width===320){
        await expect(retry).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect.poll(()=>reads).toBe(previousReads+1);
      expect(writes).toEqual([]);
    }finally{finish();}
    await expect(reference).toBeVisible();
    await expect(failure).toHaveCount(0);
    await expect(page.getByText("Estimated finish unavailable",{exact:true})).toBeVisible();
    if(width===320)await expect(retry).toBeFocused();

    const checkedIn=status("Checked in");
    await expect(checkedIn).toBeVisible();
    await expect(status("Confirmed")).toHaveCount(0);
    phase="serving";
    await page.clock.fastForward(21_000);
    const serving=status("In service");
    await expect(serving).toBeVisible();
    await expect(reference).toBeVisible();
    await expect(page.getByText("WF-0036",{exact:true})).toHaveCount(0);
    await expect(checkedIn).toHaveCount(0);
    await expect(scheduled).toBeVisible();
    await serving.evaluate(node=>node.scrollIntoView({block:"center"}));
    const [box,tabs]=await Promise.all([serving.boundingBox(),page.getByRole("tablist").boundingBox()]);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    expect(box.y+box.height).toBeLessThanOrEqual(tabs.y+1);
    await page.getByRole("button",{name:"View booking",exact:true}).press("Enter");
    await expect(page.getByRole("tab",{name:"My Token",exact:true})).toHaveAttribute("aria-selected","true");
    const exactVisit=page.getByRole("heading",{name:"Synthetic private visit",exact:true});
    const differentVisit=page.getByRole("heading",{name:"Other checked-in visit",exact:true});
    await expect(differentVisit).toBeVisible();
    await expect(exactVisit).toBeFocused();
    const visitBox=await exactVisit.boundingBox();
    expect(visitBox.x).toBeGreaterThanOrEqual(0);
    expect(visitBox.x+visitBox.width).toBeLessThanOrEqual(width+1);
    expect(visitBox.y+visitBox.height).toBeLessThanOrEqual((await page.getByRole("tablist").boundingBox()).y+1);
    await page.getByRole("tab",{name:"Home",exact:true}).click();
    await page.getByRole("button",{name:"View booking",exact:true}).press("Enter");
    await expect(exactVisit).toBeFocused();
    await page.getByRole("tab",{name:"Home",exact:true}).click();
    const publicBrowse=page.getByRole("button",{name:"Explore appointments",exact:true});
    await publicBrowse.focus();
    phase="failed";
    await page.clock.fastForward(21_000);
    await expect(failure).toBeVisible();
    await expect(publicBrowse).toBeFocused();
    expect(writes).toEqual([]);
  });
}

for(const width of [320,390])test(`${width}px verified visit completion does not drop Home booking focus or show stale details`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-12T10:10:00Z")});
  let completed=false,reads=0;
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[listing]});
    if(path.endsWith("/schedule/bookings")){
      reads++;
      return route.fulfill({json:[{...booking,status:completed?"completed":"serving",version:completed?3:2}]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("home-test@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Home",exact:true}).press("Enter");
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const view=page.getByRole("button",{name:"View booking",exact:true});
  await view.focus();
  await expect(view).toBeFocused();
  await expect(page.getByText("Status: In service",{exact:true})).toBeVisible();
  completed=true;
  const previous=reads;
  await page.clock.fastForward(21_000);
  const summary=page.getByText("No active appointment right now.",{exact:true});
  await expect(view).toHaveCount(0);
  await expect(summary).toBeFocused();
  await expect(summary).toBeInViewport();
  await expect(page.getByText("WF-0034",{exact:true})).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(summary).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Explore appointments for Independent Demo Studio",exact:true})).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  expect(reads).toBe(previous+1);
  expect(writes).toEqual([]);
});
