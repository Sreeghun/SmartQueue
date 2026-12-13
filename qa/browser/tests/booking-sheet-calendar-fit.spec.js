import {expect,test} from "@playwright/test";

const start="2030-12-20T10:00:00Z",finish="2030-12-20T10:30:00Z";
const slot={id:"sample-slot",tenant_id:"sample-studio",business:"Sample Studio",category:"salon",timezone:"Asia/Kolkata",
  service:"Sample consultation",service_id:"sample-service",professional:"Sample stylist",specialty:"Styling",
  starts_at:start,ends_at:finish,estimated_start:start,estimated_finish:finish,upper_finish:finish,
  duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};

for(const [width,zoom] of [[320,200],[390,175]])test(`booking calendar day labels stay inside their hit targets at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2030-12-10T09:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){writes.push(req.method());return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
    if(path.endsWith("/profile"))return route.fulfill({json:{id:slot.tenant_id,name:slot.business,timezone:slot.timezone}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book");
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  const opener=page.getByRole("button",{name:"Explore availability",exact:true});
  await opener.press("Enter");
  const sheet=page.getByRole("dialog",{name:"Book your visit"});
  const body=sheet.locator(".wf-booking-body");
  const grid=sheet.locator(".wf-month-grid");
  const selected=grid.getByRole("button",{name:/20 December 2030/});
  const next=grid.getByRole("button",{name:/21 December 2030/});
  await expect(selected).toHaveAttribute("aria-pressed","true");
  await selected.scrollIntoViewIfNeeded();
  const overflow=await grid.evaluate(el=>({
    bodyWidth:el.closest(".wf-booking-body").clientWidth,
    bodyScroll:el.closest(".wf-booking-body").scrollWidth,
    gridWidth:el.clientWidth,
    gridScroll:el.scrollWidth,
    overflowing: [...el.querySelectorAll("button")].map(button=>{
      const range=document.createRange();
      range.selectNodeContents(button);
      const label=range.getBoundingClientRect(),rect=button.getBoundingClientRect();
      return label.left>=rect.left+.5&&label.right<=rect.right-.5&&rect.height>=44
        ? null : [button.textContent.trim(),Math.round(rect.width),Math.round(label.width),Math.round(rect.height)];
    }).filter(Boolean),
  }));
  expect(overflow.overflowing,JSON.stringify(overflow)).toEqual([]);
  expect(overflow.gridScroll).toBeLessThanOrEqual(overflow.gridWidth);
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyWidth);
  await next.focus();
  await expect(next).toBeFocused();
  expect(await next.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2));
  })).toBe(true);
  await page.keyboard.press("Enter");
  await expect(next).toHaveAttribute("aria-pressed","true");
  await expect(next).toBeFocused();
  await expect(sheet.getByLabel("Jump to date")).toHaveValue("2030-12-21");
  await expect(body.getByRole("button",{name:/Sample stylist.*Sample consultation/})).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  expect(writes).toEqual([]);
});
