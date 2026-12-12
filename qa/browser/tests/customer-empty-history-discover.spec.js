import { expect, test } from "@playwright/test";

const start = "2026-12-08T10:00:00Z";
const end = "2026-12-08T10:30:00Z";
const past = { id: "sample-past-visit", token_number: 1, status: "completed", source: "self",
  version: 1, risk: "none", deadline: null, ahead: null,
  slot: { id: "sample-slot", tenant_id: "sample-studio", business: "Sample Studio", service: "Sample completed visit",
    professional: "Sample professional", service_id: "sample-service", timezone: "UTC", allocation: "appointment",
    starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: end } };
const session = { session_id: "sample-history-session", user_id: "sample-user",
  expires_at: "2026-12-13T10:00:00Z", can_use_operations: false, can_use_queue: false };

test.use({ reducedMotion: "reduce" });

for (const [width, pastOnly] of [[320, false], [390, true]]) {
  test(`verified empty or past-only bookings offers direct browsing without changing filters at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    const writes = [];
    const reads = { history: 0, catalog: 0 };
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET") writes.push(path);
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/bookings")) {
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        if (++reads.history === 1 && !pastOnly) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: pastOnly ? [past] : [] });
      }
      if (path.endsWith("/schedule/catalog")) reads.catalog++;
      if (path.includes("/account/ratings/")) return route.fulfill({ json: { stars: null } });
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book#my-bookings");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const history = page.locator("#my-bookings");
    const discover = page.locator("#discover");
    const browse = history.getByRole("button", { name: "Browse appointments", exact: true });
    const business = discover.getByRole("textbox", { name: "Search businesses and categories" });
    const date = discover.getByLabel("Visit date", { exact: true });
    await business.fill("Maple");
    await date.fill("2026-12-14");
    await expect(discover.getByRole("heading", { name: "No published appointments found" })).toBeVisible();
    if (!pastOnly) {
      await expect(history.getByRole("alert")).toContainText("Could not load your appointments");
      await expect(browse).toHaveCount(0);
      await history.getByRole("button", { name: "Refresh", exact: true }).press("Enter");
      await expect(history.getByText("No appointments booked yet.", { exact: true })).toBeVisible();
    } else {
      await expect(history.getByText("No active or upcoming appointments.", { exact: true })).toBeVisible();
      await history.getByText("Past appointments (1)", { exact: true }).press("Enter");
      await expect(history.getByRole("heading", { name: past.slot.service, exact: true })).toBeVisible();
    }
    await browse.scrollIntoViewIfNeeded();
    expect(await browse.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    const before = { ...reads };
    await browse.press("Enter");
    const title = discover.getByRole("heading", { name: "Find your next appointment" });
    await expect(title).toBeFocused();
    expect(await title.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await expect(business).toHaveValue("Maple");
    await expect(date).toHaveValue("2026-12-14");
    if (pastOnly) await expect(history.getByRole("heading", { name: past.slot.service, exact: true })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Book your visit" })).toBeHidden();
    expect(reads).toEqual(before);
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
