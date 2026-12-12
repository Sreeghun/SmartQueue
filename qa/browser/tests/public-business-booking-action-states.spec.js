import { expect, test } from "@playwright/test";

const id = "31883db4-e390-4d0c-9b74-20bee9a960ff";
const day = "2030-01-08";
const start = day + "T08:00:00Z";
const end = day + "T08:30:00Z";
const profile = { id, name: "Sample Studio", category: "salon", description: "Synthetic business listing",
  locality: "Sample locality", timezone: "Asia/Kolkata", rating: null, rating_count: 0 };
const slot = { id: "sample-slot", tenant_id: id, business: profile.name, category: profile.category,
  professional: "Sample stylist", service: "Sample consultation", service_id: "sample-service",
  specialty: "Styling", timezone: profile.timezone, starts_at: start, ends_at: end, estimated_start: start,
  estimated_finish: end, upper_finish: end, duration_min: 30, buffer_min: 0, allocation: "appointment",
  available: true, published: true };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`business profile only offers a scoped booking action from verified times at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2030-01-07T10:00:00Z"));
    const writes = [];
    const reads = { branches: 0, preview: 0, scoped: 0 };
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() !== "GET") writes.push(url.pathname);
      if (url.pathname.endsWith("/auth/web/session")) return route.fulfill({ status: 401, json: {} });
      if (url.pathname.endsWith("/profile")) return route.fulfill({ json: profile });
      if (url.pathname.endsWith("/branches")) {
        reads.branches++;
        return route.fulfill({ json: [] });
      }
      if (url.pathname.endsWith("/schedule/catalog")) {
        if (url.searchParams.has("day")) {
          expect(url.searchParams.get("tenant_id")).toBe(id);
          expect(url.searchParams.get("day")).toBe(day);
          reads.scoped++;
        } else if (url.searchParams.get("tenant_id") === id) {
          if (++reads.preview === 1) return route.fulfill({ json: [] });
          if (reads.preview === 2) {
            await pending;
            return route.fulfill({ status: 503, json: {} });
          }
        }
        return route.fulfill({ json: [slot] });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto(`/business/${id}`);
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const panel = page.getByRole("region", { name: "Upcoming published times" });
    const generic = panel.getByRole("link", { name: "Browse other appointments" });
    const scoped = panel.getByRole("link", { name: "Go to appointment booking" });
    const check = panel.getByRole("button", { name: "Check published times again" });
    await expect(panel.getByRole("status")).toContainText("No available appointments are currently published.");
    await expect(generic).toHaveAttribute("href", "/book#discover");
    await expect(generic).toHaveClass(/sq-outline/);
    await expect(scoped).toHaveCount(0);
    await check.scrollIntoViewIfNeeded();
    expect(await check.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    try {
      await check.press("Enter");
      await expect(panel.getByRole("status")).toContainText("Checking appointment availability");
      await expect(panel).toBeFocused();
      await expect(generic).toHaveCount(0);
      await expect(scoped).toHaveCount(0);
    } finally { release(); }
    await expect(panel.getByRole("alert")).toContainText("Appointment availability is temporarily unavailable.");
    await expect(generic).toHaveAttribute("href", "/book#discover");
    await expect(scoped).toHaveCount(0);
    await expect(check).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: "Retry availability" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(scoped).toHaveAttribute("href", "/book?" + new URLSearchParams({ business: id, day }) + "#discover");
    await expect(scoped).toHaveClass(/sq-primary/);
    await expect(generic).toHaveCount(0);
    expect(reads).toEqual({ branches: 1, preview: 3, scoped: 0 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await scoped.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Book your visit" });
    await expect(sheet.getByLabel("Jump to date")).toHaveValue(day);
    await expect(sheet.getByRole("button", { name: /Sample stylist.*Sample consultation/ })).toHaveAttribute("aria-pressed", "false");
    expect(reads.scoped).toBeGreaterThan(0);
    expect(writes).toEqual([]);
  });
}
