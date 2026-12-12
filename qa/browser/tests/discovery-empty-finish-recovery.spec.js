import { expect, test } from "@playwright/test";

const day = "2030-01-08";
const start = day + "T08:00:00Z";
const end = day + "T08:30:00Z";
const slot = { id: "sample-slot", tenant_id: "sample-studio", service_id: "sample-service", business: "Sample Studio",
  category: "salon", service: "Haircut", professional: "Sample stylist", specialty: "Styling", timezone: "Asia/Kolkata",
  starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: end,
  allocation: "appointment", available: true, published: true, duration_min: 30, buffer_min: 0,
  price_minor: 50000, price_currency: "INR" };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`a verified empty finish search can keep the same date and other filters at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2030-01-07T10:00:00Z"));
    const queries = [];
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() !== "GET") writes.push(url.pathname);
      if (url.pathname.endsWith("/schedule/catalog")) {
        queries.push(Object.fromEntries(url.searchParams));
        if (url.searchParams.get("finish_by") === "13:30") return route.fulfill({ json: [] });
        if (url.searchParams.get("finish_by") === "13:15") return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: [slot] });
      }
      return route.fulfill({ status: 401, json: {} });
    });
    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const discover = page.locator("#discover");
    const name = discover.getByRole("textbox", { name: "Search businesses and categories" });
    const service = discover.getByRole("textbox", { name: "Search by service" });
    const area = discover.getByRole("textbox", { name: "Search by locality" });
    const budget = discover.getByRole("textbox", { name: "Maximum service price (₹)" });
    const date = discover.getByLabel("Visit date", { exact: true });
    const finish = discover.getByLabel("Estimated finish by", { exact: true });
    await name.fill("Sample");
    await service.fill("Haircut");
    await discover.getByRole("button", { name: "Find service" }).press("Enter");
    await area.fill("Sample area");
    await discover.getByRole("button", { name: "Find locality" }).press("Enter");
    await budget.fill("600");
    await discover.getByRole("button", { name: "Apply budget" }).press("Enter");
    await date.fill(day);
    await finish.fill("13:30");
    const find = discover.getByRole("heading", { name: slot.business, exact: true });
    const recovery = discover.getByRole("button", { name: "Search this date without finish-by", exact: true });
    await expect(discover.getByRole("heading", { name: "No published appointments found", exact: true })).toBeVisible();
    await expect(recovery).toBeVisible();
    const before = queries.at(-1);
    expect(before).toMatchObject({ service: "Haircut", locality: "Sample area", max_price_minor: "60000", visit_day: day, finish_by: "13:30" });
    await recovery.scrollIntoViewIfNeeded();
    expect(await recovery.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth &&
        el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    const count = queries.length;
    await recovery.press("Enter");
    await expect(finish).toBeFocused();
    await expect(finish).toHaveValue("");
    await expect(find).toBeVisible();
    await expect(recovery).toHaveCount(0);
    await expect(name).toHaveValue("Sample");
    await expect(service).toHaveValue("Haircut");
    await expect(area).toHaveValue("Sample area");
    await expect(budget).toHaveValue("600");
    await expect(date).toHaveValue(day);
    expect(queries).toHaveLength(count + 1);
    const expected = { ...before };
    delete expected.finish_by;
    expect(queries.at(-1)).toEqual(expected);

    await finish.fill("13:15");
    await expect(discover.getByRole("alert")).toBeVisible();
    await expect(discover.getByRole("button", { name: "Retry appointment search" })).toBeVisible();
    await expect(recovery).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Book your visit" })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
