import { expect, test } from "@playwright/test";

const start = "2026-12-13T10:00:00Z";
const end = "2026-12-13T10:30:00Z";
const base = {
  category: "salon", timezone: "UTC", specialty: "Styling",
  starts_at: start, ends_at: end, duration_min: 30, buffer_min: 0,
  allocation: "appointment", available: true, published: true,
  estimated_start: start, estimated_finish: end, upper_finish: end,
};
const businesses = [
  { ...base, id: "studio-a-morning", tenant_id: "studio-a", business: "Sample Maple Studio",
    professional: "Maple stylist", service: "Consultation", service_id: "service-a" },
  { ...base, id: "studio-b-morning", tenant_id: "studio-b", business: "Sample Elm Studio",
    professional: "Elm stylist", service: "Consultation", service_id: "service-b" },
];

test.use({ reducedMotion: "reduce" });
for (const width of [320, 390, 1280]) {
  test(`Escape restores the same business opener and does not transfer a time draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.clock.setFixedTime(new Date("2026-12-13T08:00:00Z"));
    const writes = [];
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== "GET") {
        writes.push(url.pathname);
        return route.fulfill({ status: 405, json: {} });
      }
      if (url.pathname.endsWith("/schedule/catalog")) {
        return route.fulfill({ json: businesses.filter(row =>
          !url.searchParams.has("tenant_id") || row.tenant_id === url.searchParams.get("tenant_id")) });
      }
      if (url.pathname.endsWith("/auth/web/session")) {
        return route.fulfill({ status: 401, json: { code: "NO_SESSION" } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:150%}" });
    const open = name => page.locator("article").filter({
      has: page.getByRole("heading", { name, exact: true }),
    }).getByRole("button", { name: "Explore availability", exact: true });
    const maple = open("Sample Maple Studio");
    const elm = open("Sample Elm Studio");
    const dialog = page.getByRole("dialog", { name: "Book your visit" });
    const close = dialog.getByRole("button", { name: "Close booking" });

    await maple.press("Enter");
    await expect(close).toBeFocused();
    const mapleTime = dialog.getByRole("button", { name: /Maple stylist.*Consultation/ });
    await mapleTime.press("Enter");
    await expect(mapleTime).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(maple).toBeFocused();
    await maple.scrollIntoViewIfNeeded();
    expect(await maple.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return element.contains(hit);
    })).toBe(true);

    await elm.press("Enter");
    await expect(close).toBeFocused();
    await expect(dialog.getByRole("button", { name: /Elm stylist.*Consultation/ })).toHaveAttribute("aria-pressed", "false");
    await expect(mapleTime).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(elm).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}

for(const [width,zoom,same] of [[320,200,false],[390,175,false],[390,175,true]])test(`rapid reopen of ${same?"the same":"another"} card owns availability at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:840});
  await page.clock.install({time:new Date("2026-12-13T08:00:00Z")});
  const writes=[];
  const scoped=[];
  let releaseOld;
  const heldOld=new Promise(resolve=>{releaseOld=resolve;});
  let firstReads=0;
  let oldAborted=false;
  page.on("requestfailed",request=>{
    const url=new URL(request.url());
    if(url.pathname.endsWith("/schedule/catalog")&&url.searchParams.get("tenant_id")==="studio-a")
      oldAborted=request.failure()?.errorText==="net::ERR_ABORTED";
  });
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET"){writes.push(req.method());return route.fulfill({status:405,json:{}});}
    if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(url.pathname.endsWith("/schedule/catalog")){
      const tenant=url.searchParams.get("tenant_id");
      if(tenant)scoped.push(tenant);
      if(tenant==="studio-a"&&++firstReads===2)await heldOld;
      return route.fulfill({json:businesses.filter(row=>!tenant||row.tenant_id===tenant)}).catch(()=>{});
    }
    return route.fulfill({json:[]});
  });
  await page.goto("/book");
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  const open=name=>page.locator("#discover article").filter({has:page.getByRole("heading",{name,exact:true})})
    .getByRole("button",{name:"Explore availability",exact:true});
  const maple=open("Sample Maple Studio"),elm=open("Sample Elm Studio");
  const dialog=page.getByRole("dialog",{name:"Book your visit"});
  const close=dialog.getByRole("button",{name:"Close booking"});
  await maple.press("Enter");
  const mapleTime=dialog.getByRole("button",{name:/Maple stylist.*Consultation/});
  await mapleTime.press("Enter");
  await expect(mapleTime).toHaveAttribute("aria-pressed","true");
  await page.clock.fastForward(15_100);
  await expect.poll(()=>firstReads).toBe(2);

  // Reopen from the native restored opener before the old close notification.
  // No server mutation or artificial change to the dialog's events is needed.
  await page.evaluate(same=>{
    const byBusiness=name=>Array.from(document.querySelectorAll("#discover article"))
      .find(card=>card.querySelector("h3")?.textContent===name)?.querySelector("button");
    const first=byBusiness("Sample Maple Studio"),second=same?first:byBusiness("Sample Elm Studio");
    const sheet=document.querySelector('dialog[aria-label="Book your visit"]');
    window.bookingLifecycle=[];
    sheet.addEventListener("close",()=>window.bookingLifecycle.push(["close",sheet.open]),{once:true});
    first.addEventListener("focus",()=>{
      window.bookingLifecycle.push(["first opener",document.activeElement===first]);
      queueMicrotask(()=>{second.focus();second.click();});
    },{once:true});
  },same);
  try{
    await page.keyboard.press("Escape");
    await expect.poll(()=>page.evaluate(()=>window.bookingLifecycle)).toEqual([["first opener",true],["close",true]]);
    await expect(close).toBeFocused();
    await expect(same?mapleTime:dialog.getByRole("button",{name:/Elm stylist.*Consultation/})).toHaveAttribute("aria-pressed","false");
    await expect.poll(()=>oldAborted).toBe(true);
  }finally{releaseOld();}
  if(!same)await expect(mapleTime).toHaveCount(0);
  await expect(dialog.getByRole("heading",{name:"Your visit, at a glance"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(same?maple:elm).toBeFocused();
  expect(scoped).toEqual(["studio-a","studio-a",same?"studio-a":"studio-b"]);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
