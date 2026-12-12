import { expect, test } from "@playwright/test";

const id = "31883db4-e390-4d0c-9b74-20bee9a960ff";
const name = "Sample Central Branch for Appointments and Follow-up";
const day = "2030-01-07";
const start = day + "T13:00:00Z";
const profile = { id, name: "Sample Studio", category: "salon", description: "Sample public business",
  locality: "", timezone: "UTC", rating: null, rating_count: 0 };
const branch = { name, timezone: "UTC", next_appointment: start };
const slot = { id: "sample-slot", tenant_id: id, service: "Sample consultation", professional: "Sample professional",
  branch_name: name, timezone: "UTC", starts_at: start, allocation: "appointment", available: true, published: true };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`verified empty branch has a scoped recheck distinct from outage at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 830 });
    await page.clock.setFixedTime(new Date(day + "T12:00:00Z"));
    const reads = { profile: 0, branch: 0, appointments: 0 };
    const writes = [];
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() !== "GET") writes.push(url.pathname);
      if (url.pathname.endsWith("/auth/web/session")) return route.fulfill({ status: 401, json: {} });
      if (url.pathname.endsWith("/profile")) {
        reads.profile++;
        return route.fulfill({ json: profile });
      }
      if (url.pathname.endsWith("/branches")) {
        expect(url.searchParams.get("name")).toBe(name);
        if (++reads.branch === 1) return route.fulfill({ json: [] });
        if (reads.branch === 2) {
          await pending;
          return route.fulfill({ status: 503, json: {} });
        }
        return route.fulfill({ json: [branch] });
      }
      if (url.pathname.endsWith("/schedule/catalog")) {
        reads.appointments++;
        expect(url.searchParams.get("tenant_id")).toBe(id);
        return route.fulfill({ json: [slot] });
      }
      return route.fulfill({ status: 404, json: {} });
    });

    await page.goto(`/business/${id}/branches/${Buffer.from(name).toString("hex")}`);
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const empty = page.getByRole("region", { name: "Branch not currently listed", exact: true });
    const pendingOrFailed = page.getByRole("region", { name: "Branch profile", exact: true });
    const recheck = empty.getByRole("button", { name: "Check this branch again" });
    const fallback = empty.getByRole("link", { name: "Browse other appointments" });
    const book = page.getByRole("link", { name: "Go to appointment booking" });
    await expect(empty.getByRole("status")).toContainText("No eligible published appointments");
    await expect(fallback).toHaveAttribute("href", "/book#discover");
    await expect(book).toHaveCount(0);
    await expect(empty.getByRole("alert")).toHaveCount(0);
    await recheck.scrollIntoViewIfNeeded();
    expect(await recheck.evaluate(button => {
      const r = button.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    try {
      await recheck.press("Enter");
      await expect(pendingOrFailed.getByRole("status")).toHaveText("Checking branch availability.");
      await expect(pendingOrFailed).toBeFocused();
      await expect(fallback).toHaveCount(0);
      await expect(book).toHaveCount(0);
    } finally { release(); }

    await expect(pendingOrFailed.getByRole("alert")).toContainText("Could not load branch availability");
    await expect(empty).toHaveCount(0);
    await expect(book).toHaveCount(0);
    expect(reads).toEqual({ profile: 1, branch: 2, appointments: 0 });
    await page.keyboard.press("Tab");
    await expect(pendingOrFailed.getByRole("button", { name: "Retry branch" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name, exact: true })).toBeFocused();
    await expect(book).toHaveAttribute("href", "/book?" + new URLSearchParams({ business: id, day, branch: name }) + "#discover");
    expect(reads).toEqual({ profile: 1, branch: 3, appointments: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
