import { expect, test } from "@playwright/test";

const day = "2030-01-08";
const start = day + "T08:00:00Z";
const end = day + "T08:30:00Z";
const session = { session_id: "synthetic-discovery-session", user_id: "synthetic-user",
  expires_at: day + "T18:00:00Z", can_use_operations: false, can_use_queue: false };
const slot = { id: "sample-slot", tenant_id: "sample-studio", service_id: "haircut", business: "Sample Studio",
  category: "salon", timezone: "Asia/Kolkata", professional: "Sample stylist", specialty: "Styling", service: "Haircut",
  starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: end,
  duration_min: 30, buffer_min: 0, allocation: "appointment", available: true, published: true };

test.use({ reducedMotion: "reduce" });
for (const width of [320, 390]) {
  test(`retry unavailable discovery from the result without changing search or history at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.clock.setFixedTime(new Date("2030-01-07T09:00:00Z"));
    const scoped = [];
    const writes = [];
    let historyReads = 0;
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() !== "GET") writes.push(url.pathname);
      if (url.pathname.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (url.pathname.endsWith("/schedule/bookings")) {
        historyReads++;
        return route.fulfill({ json: [] });
      }
      if (url.pathname.endsWith("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      if (url.pathname.endsWith("/schedule/catalog")) {
        if (url.searchParams.get("finish_by") === "15:10") {
          return route.fulfill({ status: 503, json: { code: "CATALOG_FINISH_LIMIT", message: "Bound exceeded." } });
        }
        if (url.searchParams.get("finish_by") === "15:00") {
          expect(req.headers()["x-winterfell-session"]).toBeUndefined();
          scoped.push(url.search);
          if (scoped.length === 1) return route.fulfill({ status: 503, json: {} });
          await pending;
        }
        return route.fulfill({ json: [slot] });
      }
      return route.fulfill({ json: { items: [] } });
    });
    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    await expect(page.locator("#my-bookings").getByText("No appointments booked yet.")).toBeVisible();
    const service = page.getByRole("textbox", { name: "Search by service" });
    const area = page.getByRole("textbox", { name: "Search by locality" });
    const date = page.getByLabel("Visit date", { exact: true });
    const finish = page.getByLabel("Estimated finish by", { exact: true });
    await service.fill("Haircut");
    await page.getByRole("button", { name: "Find service" }).press("Enter");
    await area.fill("Hanamkonda");
    await page.getByRole("button", { name: "Find locality" }).press("Enter");
    await date.fill(day);
    await finish.fill("15:00");
    const results = page.getByRole("group", { name: "Appointment search results" });
    const retry = results.getByRole("button", { name: "Retry appointment search" });
    await expect(results.getByRole("alert")).toContainText("Locality results could not be refreshed.");
    await expect(page.getByRole("heading", { name: "No published appointments found" })).toHaveCount(0);
    await retry.scrollIntoViewIfNeeded();
    expect(await retry.evaluate(button => {
      const r = button.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    const before = historyReads;
    try {
      await retry.press("Enter");
      await expect(results.getByRole("status")).toHaveText("Checking the same appointment search…");
      await expect(retry).toBeFocused();
      await expect(retry).toBeDisabled();
      await page.keyboard.press("Enter");
      await expect.poll(() => scoped.length).toBe(2);
      expect(scoped[0]).toBe(scoped[1]);
    } finally { release(); }
    await expect(page.getByRole("heading", { name: slot.business, exact: true })).toBeVisible();
    await expect(retry).toHaveCount(0);
    await expect(results).toBeFocused();
    await expect(service).toHaveValue("Haircut");
    await expect(area).toHaveValue("Hanamkonda");
    await expect(date).toHaveValue(day);
    await expect(finish).toHaveValue("15:00");
    expect(historyReads).toBe(before);
    await finish.fill("15:10");
    await expect(results.getByRole("alert")).toContainText("Narrow by service or locality");
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Book your visit" })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
