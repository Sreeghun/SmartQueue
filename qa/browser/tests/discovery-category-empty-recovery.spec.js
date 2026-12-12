import { expect, test } from "@playwright/test";

const day = "2030-01-08";
const start = day + "T08:00:00Z";
const end = day + "T08:30:00Z";
const row = { id: "sample-slot", tenant_id: "sample-tenant", service_id: "sample-service", business: "Sample Maple Studio",
  category: "salon", timezone: "Asia/Kolkata", professional: "Sample stylist", specialty: "Hair",
  service: "Haircut", duration_min: 30, buffer_min: 0, allocation: "appointment", available: true, published: true,
  starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: end };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`empty category recovery keeps the existing appointment search at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.clock.setFixedTime(new Date("2030-01-07T10:00:00Z"));
    const reads = [];
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== "GET") writes.push(url.pathname);
      if (url.pathname.endsWith("/schedule/catalog")) {
        reads.push(Object.fromEntries(url.searchParams));
        return route.fulfill({ json: url.searchParams.get("service") === "Not offered" ? [] : [row] });
      }
      return route.fulfill({ status: 401, json: {} });
    });
    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const search = page.getByRole("textbox", { name: "Search businesses and categories" });
    const service = page.getByRole("textbox", { name: "Search by service" });
    const date = page.getByLabel("Visit date", { exact: true });
    const finish = page.getByLabel("Estimated finish by", { exact: true });
    await search.fill("Maple");
    await service.fill("Haircut");
    await page.getByRole("button", { name: "Find service" }).press("Enter");
    await date.fill(day);
    await finish.fill("15:00");
    await expect.poll(() => reads.at(-1)).toMatchObject({ service: "Haircut", visit_day: day, finish_by: "15:00" });
    const categories = page.getByRole("group", { name: "Business categories" });
    const all = categories.getByRole("button", { name: "All", exact: true });
    const bank = categories.getByRole("button", { name: "bank", exact: true });
    const clear = page.getByRole("button", { name: "Clear category", exact: true });
    const business = page.getByRole("heading", { name: row.business, exact: true });
    await expect(business).toBeVisible();
    const before = reads.length;
    await bank.press("Enter");
    await expect(bank).toHaveAttribute("aria-pressed", "true");
    await expect(business).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "No matching businesses in this category", exact: true })).toBeVisible();
    // Tabs follow the category options, then reach recovery without leaving Discover.
    for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
    await expect(clear).toBeFocused();
    expect(await clear.evaluate(el => {
      const r = el.getBoundingClientRect();
      const container = el.parentElement.getBoundingClientRect();
      return r.height >= 44 && r.left > container.left && r.right < container.right &&
        el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    })).toBe(true);
    await page.keyboard.press("Enter");
    await expect(all).toBeFocused();
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(clear).toHaveCount(0);
    await expect(business).toBeVisible();
    await expect(search).toHaveValue("Maple");
    await expect(service).toHaveValue("Haircut");
    await expect(date).toHaveValue(day);
    await expect(finish).toHaveValue("15:00");
    expect(reads).toHaveLength(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await bank.press("Enter");
    await service.fill("Not offered");
    await page.getByRole("button", { name: "Find service" }).press("Enter");
    await expect(page.getByRole("heading", { name: "No published appointments found" })).toBeVisible();
    await expect(clear).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Book your visit" })).toBeHidden();
    expect(writes).toEqual([]);
  });
}
