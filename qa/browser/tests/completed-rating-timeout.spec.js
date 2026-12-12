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

for (const [width, stalledRead] of [[320, true], [390, false]]) {
  test(`a stalled completed rating recovers by a read without replay at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date("2026-12-10T10:00:00Z") });
    const writes = [];
    let reads = 0;
    let stars = stalledRead ? 3 : 2;
    let release;
    let completed;
    const pending = new Promise(resolve => { release = resolve; });
    const lateFinished = new Promise(resolve => { completed = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/bookings")) return route.fulfill({ json: [booking] });
      if (path.endsWith("/account/ratings/sample-visit")) {
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        const isRead = req.method() === "GET";
        if (isRead) {
          reads++;
          if (!stalledRead || reads !== 1) return route.fulfill({ json: { stars } });
        } else {
          expect(req.method()).toBe("POST");
          const body = req.postDataJSON();
          writes.push(body);
          stars = body.stars;
        }
        await pending;
        try { await route.fulfill({ json: { stars: isRead ? 1 : stars } }); }
        catch { /* The stalled browser request was aborted. */ }
        finally { completed(); }
        return;
      }
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book#my-bookings");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const history = page.locator("#my-bookings");
    await history.getByText("Past appointments (1)", { exact: true }).press("Enter");
    const card = history.getByRole("article").filter({ hasText: booking.slot.service });
    const chooser = card.getByRole("combobox", { name: "Rate completed visit" });
    const save = card.getByRole("button", { name: "Save rating", exact: true });
    const check = card.getByRole("button", { name: "Check rating again" });
    try {
      if (stalledRead) await expect(card.getByRole("status")).toHaveText("Checking rating…");
      else {
        await chooser.selectOption("4");
        await save.press("Enter");
        await expect(card.getByRole("button", { name: "Saving rating…" })).toBeDisabled();
        await expect.poll(() => writes.length).toBe(1);
      }
      await expect.poll(() => reads).toBe(1);
      await page.clock.fastForward(12_100);
      await expect(card.getByRole("alert")).toHaveText(stalledRead
        ? "Rating check took too long. Check again."
        : "Rating change not confirmed. Check before saving again.");
      await expect(chooser).toHaveCount(0);
      await expect(save).toHaveCount(0);
      if (!stalledRead) await expect(check).toBeFocused();
      await check.scrollIntoViewIfNeeded();
      expect(await check.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await check.press("Enter");
      await expect(chooser).toHaveValue(stalledRead ? "3" : "4");
      await expect(save).toBeDisabled();
      expect(reads).toBe(2);
    } finally { release(); }
    await lateFinished;
    await expect(chooser).toHaveValue(stalledRead ? "3" : "4");
    await expect(card.getByText("Verified rating saved.", { exact: true })).toHaveCount(0);
    expect(writes).toEqual(stalledRead ? [] : [{ stars: 4 }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
