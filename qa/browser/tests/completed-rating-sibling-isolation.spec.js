import { expect, test } from "@playwright/test";

const start = "2026-12-09T10:00:00Z";
const end = "2026-12-09T10:30:00Z";
const session = { session_id: "sample-rating-session", user_id: "sample-customer",
  expires_at: "2026-12-11T10:00:00Z", can_use_operations: false, can_use_queue: false };
const booking = { id: "sample-visit", token_number: 1, status: "completed", source: "self",
  version: 1, risk: "none", deadline: null, ahead: null,
  slot: { id: "sample-slot", tenant_id: "sample-studio", business: "Sample Studio",
    service: "Sample completed appointment", professional: "Sample professional", service_id: "sample-service",
    timezone: "UTC", allocation: "appointment", starts_at: start, ends_at: end, estimated_start: start,
    estimated_finish: end, upper_finish: end } };

test.use({ reducedMotion: "reduce" });

for (const [width, zoom] of [[320,200],[390,175]]) {
  test(`rating check on one completed visit leaves adjacent same-service rating and focus alone at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date("2026-12-10T10:00:00Z") });
    const writes = [];
    let otherReads=0;
    const otherBooking={...booking,id:"other-visit",token_number:2,slot:{...booking.slot,id:"other-slot"}};
    let reads = 0;
    let stars = 2;
    let release;
    let completed;
    const pending = new Promise(resolve => { release = resolve; });
    const lateFinished = new Promise(resolve => { completed = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/bookings")) return route.fulfill({ json: [booking,otherBooking] });
      if (path.endsWith("/account/ratings/other-visit")) {
        expect(req.method()).toBe("GET"); otherReads++; return route.fulfill({json:{stars:5}});
      }
      if (path.endsWith("/account/ratings/sample-visit")) {
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        const isRead = req.method() === "GET";
        if (isRead) {
          reads++;
          return route.fulfill({ json: { stars } });
        } else {
          expect(req.method()).toBe("POST");
          const body = req.postDataJSON();
          writes.push(body);
          stars = body.stars;
        }
        await pending;
        try { await route.fulfill({ json: { stars } }); }
        catch { /* The stalled browser request was aborted. */ }
        finally { completed(); }
        return;
      }
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book#my-bookings");

    const history = page.locator("#my-bookings");
    await history.getByText("Past appointments (2)", { exact: true }).press("Enter");
    const card=history.getByRole("article").filter({has:page.getByText("WF-0001",{exact:true})});
    const otherCard=history.getByRole("article").filter({has:page.getByText("WF-0002",{exact:true})});
    const otherChoice=otherCard.getByRole("combobox",{name:"Rate completed visit"});
    await expect(otherChoice).toHaveValue("5");
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
    const chooser = card.getByRole("combobox", { name: "Rate completed visit" });
    const save = card.getByRole("button", { name: "Save rating", exact: true });
    const check = card.getByRole("button", { name: "Check rating again" });
    try {
      await chooser.selectOption("4");
      await save.press("Enter");
      await expect(card.getByRole("button", { name: "Saving rating…" })).toBeDisabled();
      await expect.poll(() => writes.length).toBe(1);
      await otherChoice.selectOption("3");
      await otherChoice.focus();
      await expect(otherChoice).toBeFocused();
      await expect.poll(() => reads).toBe(1);
      await page.clock.fastForward(12_100);
      await expect(card.getByRole("alert")).toHaveText("Rating change not confirmed. Check before saving again.");
      await expect(chooser).toHaveCount(0);
      await expect(save).toHaveCount(0);
      await expect(otherChoice).toBeFocused();
      await expect(otherChoice).toHaveValue("3");
      await check.scrollIntoViewIfNeeded();
      expect(await check.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await check.press("Enter");
      await expect(chooser).toHaveValue("4");
      await expect(save).toBeDisabled();
      expect(reads).toBe(2);
    } finally { release(); }
    await lateFinished;
    await expect(chooser).toHaveValue("4");
    await expect(card.getByText("Verified rating saved.", { exact: true })).toHaveCount(0);
    expect(writes).toEqual([{ stars: 4 }]);
    await expect(otherChoice).toHaveValue("3");
    await expect(otherCard.getByRole("button",{name:"Save rating",exact:true})).toBeEnabled();
    expect(otherReads).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
