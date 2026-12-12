import { expect, test } from "@playwright/test";

const id = "31883db4-e390-4d0c-9b74-20bee9a960ff";
const name = "Synthetic Branch for Consultations and Follow-up Visits";
const day = "2030-01-07";
const start = day + "T13:00:00Z";
const profile = { id, name: "Sample Studio", category: "salon", description: "Demo", locality: "",
  timezone: "UTC", rating: null, rating_count: 0 };
const branch = { name, timezone: "UTC", next_appointment: start };
const slot = { id: "synthetic-slot", tenant_id: id, branch_name: name, service: "Consultation and follow-up",
  professional: "Sample professional", timezone: "UTC", starts_at: start, allocation: "appointment",
  published: true, available: true };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`repeated published-date failures retain a visible, named keyboard target at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 810 });
    await page.clock.setFixedTime(new Date(day + "T12:00:00Z"));
    const reads = { profile: 0, branch: 0, catalog: 0, published: 0 };
    const writes = [];
    let release;
    const deferred = new Promise(resolve => { release = resolve; });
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
        reads.branch++;
        return route.fulfill({ json: [branch] });
      }
      if (url.pathname.endsWith("/schedule/catalog")) {
        if (!url.searchParams.has("day")) {
          reads.catalog++;
          return route.fulfill({ json: [] });
        }
        expect(url.searchParams.get("day")).toBe(day);
        expect(url.searchParams.get("tenant_id")).toBe(id);
        if (++reads.published === 2) await deferred;
        return reads.published < 3 ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: [slot] });
      }
      return route.fulfill({ status: 404, json: {} });
    });

    await page.goto(`/business/${id}/branches/${Buffer.from(name).toString("hex")}`);
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const preview = page.getByRole("region", { name: "Published date preview" });
    const retry = preview.getByRole("button", { name: "Retry published date" });
    await expect(retry).toBeVisible();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await retry.press("Enter");
    await expect(preview).toBeFocused();
    await expect(preview).toHaveCSS("outline-style", "solid");
    await expect(preview).toHaveCSS("outline-width", "2px");
    await expect(preview.getByText("Checking the branch’s published date…")).toBeVisible();
    await expect(retry).toHaveCount(0);
    release();
    await expect(retry).toBeVisible();
    await expect(preview).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(retry).toBeFocused();
    expect(await retry.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return rect.width >= 44 && rect.height >= 44 && button.contains(hit);
    })).toBe(true);
    await page.keyboard.press("Enter");
    await expect(preview.getByText(slot.service, { exact: true })).toBeVisible();
    await expect(preview).toBeFocused();
    await expect(retry).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(reads).toEqual({ profile: 1, branch: 1, catalog: 1, published: 3 });
    expect(writes).toEqual([]);
  });
}
