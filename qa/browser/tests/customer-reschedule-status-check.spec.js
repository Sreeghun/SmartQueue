import { expect, test } from "@playwright/test";

const day = "2026-12-12";
const time = (hour, minute = "00") => day + "T" + hour + ":" + minute + ":00Z";
const base = { tenant_id: "sample-studio", service_id: "sample-service", business: "Sample Studio",
  category: "salon", service: "Sample consultation", professional: "Sample professional", specialty: "Styling",
  timezone: "Asia/Kolkata", allocation: "appointment", available: true, published: true, duration_min: 30, buffer_min: 0 };
const oldSlot = { ...base, id: "old-slot", starts_at: time("10"), ends_at: time("10","30"),
  estimated_start: time("10"), estimated_finish: time("10","30"), upper_finish: time("10","30") };
const next = { ...base, id: "new-slot", starts_at: time("11"), ends_at: time("11","30"),
  estimated_start: time("11"), estimated_finish: time("11","30"), upper_finish: time("11","30") };
const original = { id: "old-booking", token_number: 1, slot: oldSlot, status: "confirmed", source: "self",
  deadline: null, risk: "none", version: 1, ahead: null };
const replacement = { ...original, id: "new-booking", token_number: 2, slot: next };
const session = { session_id: "sample-reschedule-session", user_id: "sample-user",
  expires_at: "2026-12-13T10:00:00Z", can_use_operations: false, can_use_queue: false };

test.use({ reducedMotion: "reduce" });

for (const [width, committed] of [[320, true], [390, false]]) {
  test(`an uncertain move offers a read-only bookings check at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    const attempts = [];
    let historyReads = 0;
    let catalogReads = 0;
    let release;
    const pendingHistory = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/catalog")) {
        catalogReads++;
        return route.fulfill({ json: [next] });
      }
      if (path.endsWith("/schedule/bookings")) {
        expect(req.method()).toBe("GET");
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        if (++historyReads === 1) return route.fulfill({ json: [original] });
        await pendingHistory;
        return route.fulfill({ json: [committed ? replacement : original] });
      }
      if (req.method() !== "GET") {
        attempts.push({ method: req.method(), path, body: req.postDataJSON(), key: req.headers()["idempotency-key"] });
        return route.fulfill({ status: 503, json: {} });
      }
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book#my-bookings");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const history = page.locator("#my-bookings");
    const move = history.getByRole("button", { name: "Change appointment time", exact: true });
    const originalToken = history.getByText("WF-0001", { exact: true });
    const newToken = history.getByText("WF-0002", { exact: true });
    await move.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Change appointment time" });
    await sheet.getByLabel("New appointment time").selectOption(next.id);
    await sheet.getByRole("button", { name: "Confirm new time" }).press("Enter");
    await expect(sheet.getByRole("alert")).toContainText("The change is not confirmed.");
    await expect(sheet.getByText(/Last verified booking WF-0001/)).toBeVisible();
    await expect(sheet.getByText(/Your request may already have changed this appointment/)).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Check same change" })).toBeFocused();
    const read = sheet.getByRole("button", { name: "Close and check My bookings", exact: true });
    await read.scrollIntoViewIfNeeded();
    expect(await read.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth &&
        el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    const baselineCatalog = catalogReads;
    try {
      await read.press("Enter");
      await expect(sheet).toBeHidden();
      await expect(history.getByRole("heading", { name: "My bookings", exact: true })).toBeFocused();
      await expect(history.getByText("Refreshing your appointments…")).toBeVisible();
      await expect(originalToken).toBeVisible();
      await expect(newToken).toHaveCount(0);
      await expect(move).toHaveCount(0);
      await expect.poll(() => historyReads).toBe(2);
      expect(attempts).toHaveLength(1);
    } finally { release(); }

    await expect(committed ? newToken : originalToken).toBeVisible();
    await expect(committed ? originalToken : newToken).toHaveCount(0);
    await expect(move).toBeVisible();
    expect(historyReads).toBe(2);
    expect(catalogReads).toBe(baselineCatalog);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ method: "POST", path: "/api/v1/schedule/bookings/old-booking/reschedule",
      body: { slot_id: "new-slot", expected_version: 1, deadline: null, accept_risk: false } });
    expect(attempts[0].key).toBeTruthy();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
