import {test,expect} from "@playwright/test";

const reference="T".repeat(43);
const path="/api/v1/ticket-status";
const ticket={token_number:77,business_date:"2026-12-10",status:"waiting"};
const online=page=>page.evaluate(()=>window.dispatchEvent(new Event("online")));
const retryHindi="फिर से जाँचें";
const retryTelugu="మళ్లీ తనిఖీ చేయండి";

async function setup(page,respond){
  const calls=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),headers=await req.allHeaders();
    expect(url.pathname).toBe(path);
    expect(url.search).toBe("");
    expect(req.method()).toBe("GET");
    expect(headers.authorization).toBe("Ticket "+reference);
    for(const key of ["cookie","referer","x-winterfell-session","x-tenant-id"])
      expect(headers[key]).toBeUndefined();
    calls.push(req);
    await route.fulfill(await respond(calls.length));
  });
  return calls;
}

test("320px Hindi recovery hides stale content, keeps focus safe and never retries a closed link",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const calls=await setup(page,n=>n===1?{status:503,json:{}}:held);
  await page.goto("/ticket-status?lang=hi#"+reference);
  const retry=page.getByRole("button",{name:retryHindi});
  await expect(retry).toBeVisible();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await retry.focus();
  await page.locator("main").screenshot({path:info.outputPath("winterfell-ticket-offline-retry.png"),animations:"disabled",
    style:"nextjs-portal{display:none}"});
  try {
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading",{name:"टिकट की स्थिति"})).toBeFocused();
    await expect(page.getByText("आपका टिकट जाँचा जा रहा है।")).toBeVisible();
    await expect(page.getByText("WF-0077",{exact:true})).toHaveCount(0);
    await online(page);
    await expect.poll(()=>calls.length).toBe(2);
  }finally{release({status:410,json:{}});}
  await expect(page.getByText("यह टिकट लिंक उपलब्ध नहीं है। मदद के लिए रिसेप्शन से पूछें।")).toBeVisible();
  await expect(retry).toHaveCount(0);
  await online(page);
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  expect(calls).toHaveLength(2);
  expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);
});

test("390px online event recovers the Telugu view without moving language focus",async({page})=>{
  await page.setViewportSize({width:390,height:790});
  const calls=await setup(page,n=>n===1?{status:503,json:{}}:{json:ticket});
  await page.clock.install();
  await page.goto("/ticket-status?lang=te#"+reference);
  const retry=page.getByRole("button",{name:retryTelugu});
  await expect(retry).toBeVisible();
  // Freeze time so this read cannot come from the ordinary five-second timer.
  await page.clock.pauseAt(new Date(Date.now()+500));
  const language=page.getByRole("button",{name:"తెలుగు"});
  await language.focus();
  await online(page);
  await expect(page.getByText("WF-0077",{exact:true})).toBeVisible();
  await expect(language).toBeFocused();
  expect(calls).toHaveLength(2);
});

for(const width of [320,390])test(`keyboard retry keeps its focus target in view on a short ${width}px screen`,async({page},info)=>{
  await page.setViewportSize({width,height:240});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.install();
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const calls=await setup(page,n=>n===1?{status:503,json:{}}:held);
  await page.goto("/ticket-status?lang=hi#"+reference);
  await page.addStyleTag({content:"html{font-size:250% !important}"});
  const retry=page.getByRole("button",{name:retryHindi});
  const title=page.getByRole("heading",{name:"टिकट की स्थिति"});
  await expect(retry).toBeVisible();
  await retry.focus();
  await expect(retry).toBeInViewport();
  await expect(title).not.toBeInViewport();
  try {
    await page.keyboard.press("Enter");
    await expect.poll(()=>calls.length).toBe(2);
    await expect(title).toBeFocused();
    await expect.poll(()=>title.evaluate(node=>{
      const bounds=node.getBoundingClientRect();
      // At 250% the title can be taller than a short viewport. Its start and
      // focus ring still need to be visible, with the remaining text scrollable.
      const fits=bounds.height<=innerHeight-16;
      return bounds.top>=7 && (fits ? bounds.bottom<=innerHeight-7 :
        bounds.top<=9 && bounds.bottom<=document.documentElement.scrollHeight-scrollY);
    })).toBe(true);
    await expect(title).toHaveCSS("outline-style","solid");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===320)await page.screenshot({path:info.outputPath("winterfell-ticket-keyboard-retry.png"),animations:"disabled",
      style:"nextjs-portal{display:none}"});
  } finally {
    release({json:ticket});
  }
  await expect(page.getByText("WF-0077",{exact:true})).toBeVisible();
  await expect(title).toBeFocused();
  expect(calls).toHaveLength(2);
});
