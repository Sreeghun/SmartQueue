import {expect,test} from "@playwright/test";

test.use({reducedMotion:"reduce",viewport:{width:390,height:844}});
test("waiting room clears stale or revoked calls and displays only public fields",async({page})=>{
  test.setTimeout(65000);
  const key="a".repeat(43);
  const token={token_number:42,counter:"Counter 1",state:"Called",customer_name:"Private name"};
  let state="live";
  await page.route("**/api/v1/waiting-room",async route=>{
    const req=route.request();
    expect(req.headers().authorization).toBe(`Display ${key}`);
    expect(req.headers().cookie).toBeUndefined();
    if(state==="offline")return route.fulfill({status:503,json:{}});
    if(state==="revoked")return route.fulfill({status:403,json:{}});
    return route.fulfill({json:{tokens:state==="empty"?[]:state==="malformed"?[{...token,counter:"Hidden staff label"}]:[token]}});
  });
  await page.goto(`/waiting-room#${key}`);
  await expect(page.getByText("WF-0042",{exact:true})).toBeVisible();
  await expect(page.getByText("Private name")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("Live queue display");
  if(process.env.WINTERFELL_WAITING_ROOM_SCREENSHOT)await page.getByRole("main").screenshot({path:process.env.WINTERFELL_WAITING_ROOM_SCREENSHOT,animations:"disabled"});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  state="offline";
  await expect(page.getByRole("status")).toContainText("Connection interrupted",{timeout:12000});
  await expect(page.getByText("WF-0042",{exact:true})).toHaveCount(0);
  const malformed=page.waitForResponse(res=>res.url().endsWith("/api/v1/waiting-room")&&res.status()===200);
  state="malformed";
  await malformed;
  await expect(page.getByRole("status")).toContainText("Connection interrupted");
  await expect(page.getByText("Hidden staff label")).toHaveCount(0);
  state="empty";
  await expect(page.getByRole("status")).toHaveText("No tokens called yet.",{timeout:12000});
  state="live";
  await expect(page.getByText("WF-0042",{exact:true})).toBeVisible({timeout:12000});
  state="revoked";
  await expect(page.getByRole("status")).toContainText("This display link is unavailable",{timeout:12000});
  await expect(page.getByText("WF-0042",{exact:true})).toHaveCount(0);
});
