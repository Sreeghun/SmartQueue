import { expect, test } from "@playwright/test";

const start = "2026-12-14T12:00:00Z";
const end = "2026-12-14T12:35:00Z";
const session = { session_id: "sample-group-session", user_id: "sample-customer",
  expires_at: "2026-12-15T10:00:00Z", can_use_operations: false, can_use_queue: false };
const receipt = { id: "sample-group", deadline: null, risk: "none", estimated_finish: end, upper_finish: end,
  items: [1, 2].map(i => ({ id: "booking-" + i, token_number: i, version: 1, status: "confirmed",
    slot: { id: "slot-" + i, tenant_id: "sample-studio", service_id: "service-" + i, business: "Sample Studio",
      service: "Consultation and follow-up " + i, professional: "Sample professional", timezone: "UTC", starts_at: start } })) };

test.use({ reducedMotion: "reduce" });

for (const [width, zoom] of [[320,200],[390,175]]) {
  test(`group cancellation receipt leaves a second group and its keyboard context intact at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.clock.setFixedTime(new Date("2026-12-11T10:00:00Z"));
    let groupReads = 0;
    const other={...receipt,id:"other-group",items:receipt.items.map((item,i)=>({...item,id:"other-booking-"+i,token_number:i+3,slot:{...item.slot,id:"other-slot-"+i}}))};
    let current = receipt;
    const writes = [];
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/booking-groups")) {
        expect(req.method()).toBe("GET");
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        if (++groupReads > 1) await held;
        return route.fulfill({ json: [current,other] });
      }
      if (req.method() !== "GET") {
        writes.push([req.method(), path, req.postDataJSON()]);
        current = { ...receipt, items: receipt.items.map(item => ({ ...item, status: "cancelled", version: 2 })) };
        return route.fulfill({ status: 503, json: {} });
      }
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book#my-bookings");

    const panel = page.getByRole("region", { name: "Private group receipts" });
    await panel.getByRole("button", { name: "View group bookings" }).press("Enter");
    const first=panel.locator("details").filter({has:page.getByText(/Sample Studio · 2 appointments · WF-0001/)}).first();
    const second=panel.locator("details").filter({has:page.getByText(/Sample Studio · 2 appointments · WF-0003/)}).first();
    await first.locator("summary").press("Enter");
    await second.locator("summary").press("Enter");
    await expect(second.getByText("WF-0003 · confirmed",{exact:true})).toBeVisible();
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
    const begin = first.getByRole("button", { name: "Cancel entire group" });
    const confirm = first.getByRole("button", { name: "Confirm group cancellation" });
    const check = first.getByRole("button", { name: "Check group receipt" });
    const success = panel.getByText("All appointments in this group were cancelled.");
    await begin.press("Enter");
    await confirm.press("Enter");
    try {
      await expect(panel.getByRole("alert")).toContainText("couldn’t confirm the group cancellation");
      await expect(confirm).toBeDisabled();
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");
      expect(groupReads).toBe(1);
      expect(writes).toHaveLength(1);
      await check.scrollIntoViewIfNeeded();
      expect(await check.evaluate(button => {
        const r = button.getBoundingClientRect();
        return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
          button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await check.press("Enter");
      await expect(panel.getByRole("status")).toHaveText("Loading group bookings…");
      await expect(panel.getByRole("button", { name: "Checking group bookings" })).toBeFocused();
      await expect(success).toHaveCount(0);
      await expect(confirm).toHaveCount(0);
      await expect.poll(() => groupReads).toBe(2);
      const search=page.getByRole("textbox",{name:"Search businesses and categories"});
      await search.focus();
      await expect(search).toBeFocused();
    } finally { release(); }

    await expect(success).toBeVisible();
    await expect(page.getByRole("textbox",{name:"Search businesses and categories"})).toBeFocused();
    for(const token of [3,4])await expect(second.getByText(`WF-000${token} · confirmed`,{exact:true})).toBeVisible();
    await expect(second.getByRole("button",{name:"Cancel entire group"})).toBeEnabled();
    for (const token of [1, 2]) await expect(panel.getByText(`WF-000${token} · cancelled`, { exact: true })).toBeVisible();
    await expect(begin).toHaveCount(0);
    expect(groupReads).toBe(2);
    expect(writes).toEqual([["POST", "/api/v1/schedule/booking-groups/sample-group/cancel", {
      members: [{ booking_id: "booking-1", expected_version: 1 }, { booking_id: "booking-2", expected_version: 1 }],
    }]]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
