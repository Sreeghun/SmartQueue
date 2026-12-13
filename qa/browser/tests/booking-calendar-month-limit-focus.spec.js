import {expect,test} from "@playwright/test";

const business="sample-studio",timezone="America/Los_Angeles";
const localDay="2029-12-31",nextDay="2030-01-01";
const start="2030-01-01T04:00:00Z",finish="2030-01-01T04:30:00Z";
const slot={id:"sample-slot",tenant_id:business,business:"Synthetic Studio",category:"salon",timezone,
  service:"Sample consultation",service_id:"sample-service",professional:"Sample stylist",specialty:"Styling",
  starts_at:start,ends_at:finish,estimated_start:start,estimated_finish:finish,upper_finish:finish,
  duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};

for(const [width,zoom] of [[320,200],[390,175]])test(`month navigation keeps focus at business-local booking limits at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  // The UTC year already changed; the selected business is still on Dec 31.
  await page.clock.setFixedTime(new Date("2030-01-01T01:00:00Z"));
  const reads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET"){writes.push(request.method());return route.fulfill({status:405,json:{}});}
    if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(url.pathname.endsWith("/schedule/catalog")){
      const day=url.searchParams.get("day");
      if(day)reads.push([url.searchParams.get("tenant_id"),day]);
      return route.fulfill({json:!day||day===localDay?[slot]:[]});
    }
    if(url.pathname.endsWith("/profile"))return route.fulfill({json:{id:business,name:slot.business,timezone}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book");
  await page.evaluate(zoom=>document.documentElement.style.setProperty("font-size",zoom+"%","important"),zoom);
  await expect.poll(()=>page.evaluate(()=>Number.parseFloat(getComputedStyle(document.documentElement).fontSize)))
    .toBeGreaterThanOrEqual(16*zoom/100);
  const opener=page.getByRole("button",{name:"Explore availability",exact:true});
  await opener.press("Enter");
  const sheet=page.getByRole("dialog",{name:"Book your visit"});
  const jump=sheet.getByLabel("Jump to date");
  const back=sheet.getByRole("button",{name:"Previous month"});
  const forward=sheet.getByRole("button",{name:"Next month"});
  const available=sheet.getByRole("button",{name:/Sample stylist.*Sample consultation/});
  await expect(available).toHaveAttribute("aria-pressed","false");
  await expect(jump).toHaveValue(localDay);
  await expect(jump).toHaveAttribute("min",localDay);
  await expect(back).toBeDisabled();
  await forward.press("Enter");
  await expect(sheet.getByText("January 2030",{exact:true})).toBeVisible();
  await expect(forward).toBeFocused();
  await expect(jump).toHaveValue(localDay);
  await back.press("Enter");
  await expect(sheet.getByText("December 2029",{exact:true})).toBeVisible();
  await expect(back).toBeDisabled();
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(sheet.getByText("December 2029",{exact:true})).toBeVisible();
  await expect(back).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(forward).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(sheet.getByText("January 2030",{exact:true})).toBeVisible();
  expect(reads).toEqual([[business,localDay]]);

  const choice=sheet.getByRole("button",{name:/Tuesday, 1 January 2030/});
  await choice.scrollIntoViewIfNeeded();
  expect(await choice.evaluate(button=>{
    const r=button.getBoundingClientRect();
    return r.height>=44&&button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })).toBe(true);
  await choice.press("Enter");
  await expect(choice).toBeFocused();
  await expect(choice).toHaveAttribute("aria-pressed","true");
  await expect(jump).toHaveValue(nextDay);
  await expect(sheet.getByText("No appointments are available to book on this date.")).toBeVisible();
  await expect(available).toHaveCount(0);
  expect(reads).toEqual([[business,localDay],[business,nextDay]]);

  const finalDay="2030-12-31";
  await expect(jump).toHaveAttribute("max",finalDay);
  await jump.fill(finalDay);
  await expect(jump).toHaveValue(finalDay);
  await expect(sheet.getByText("December 2030",{exact:true})).toBeVisible();
  await expect.poll(()=>reads).toEqual([[business,localDay],[business,nextDay],[business,finalDay]]);
  await back.press("Enter");
  await expect(sheet.getByText("November 2030",{exact:true})).toBeVisible();
  await forward.press("Enter");
  await expect(sheet.getByText("December 2030",{exact:true})).toBeVisible();
  await expect(forward).toBeDisabled();
  await expect(forward).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(forward).toBeFocused();
  await expect(sheet.getByText("December 2030",{exact:true})).toBeVisible();
  await expect(jump).toHaveValue(finalDay);
  expect(reads).toEqual([[business,localDay],[business,nextDay],[business,finalDay]]);
  expect(await sheet.locator(".wf-booking-body").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await opener.press("Enter");
  await expect(jump).toHaveValue(localDay);
  await expect(sheet.getByText("December 2029",{exact:true})).toBeVisible();
  await expect(available).toHaveAttribute("aria-pressed","false");
  await expect.poll(()=>reads).toEqual([[business,localDay],[business,nextDay],[business,finalDay],[business,localDay]]);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  expect(writes).toEqual([]);
});
