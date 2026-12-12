import { expect, test } from "@playwright/test";

const start = "2026-12-13T10:00:00Z";
const end = "2026-12-13T10:30:00Z";
const base = {
  category: "salon", timezone: "UTC", specialty: "Styling",
  starts_at: start, ends_at: end, duration_min: 30, buffer_min: 0,
  allocation: "appointment", available: true, published: true,
  estimated_start: start, estimated_finish: end, upper_finish: end,
};
const businesses = [
  { ...base, id: "studio-a-morning", tenant_id: "studio-a", business: "Sample Maple Studio",
    professional: "Maple stylist", service: "Consultation", service_id: "service-a" },
  { ...base, id: "studio-b-morning", tenant_id: "studio-b", business: "Sample Elm Studio",
    professional: "Elm stylist", service: "Consultation", service_id: "service-b" },
];

test.use({ reducedMotion: "reduce" });
for (const width of [320, 390, 1280]) {
  test(`Escape restores the same business opener and does not transfer a time draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.clock.setFixedTime(new Date("2026-12-13T08:00:00Z"));
    const writes = [];
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== "GET") {
        writes.push(url.pathname);
        return route.fulfill({ status: 405, json: {} });
      }
      if (url.pathname.endsWith("/schedule/catalog")) {
        return route.fulfill({ json: businesses.filter(row =>
          !url.searchParams.has("tenant_id") || row.tenant_id === url.searchParams.get("tenant_id")) });
      }
      if (url.pathname.endsWith("/auth/web/session")) {
        return route.fulfill({ status: 401, json: { code: "NO_SESSION" } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:150%}" });
    const open = name => page.locator("article").filter({
      has: page.getByRole("heading", { name, exact: true }),
    }).getByRole("button", { name: "Explore availability", exact: true });
    const maple = open("Sample Maple Studio");
    const elm = open("Sample Elm Studio");
    const dialog = page.getByRole("dialog", { name: "Book your visit" });
    const close = dialog.getByRole("button", { name: "Close booking" });

    await maple.press("Enter");
    await expect(close).toBeFocused();
    const mapleTime = dialog.getByRole("button", { name: /Maple stylist.*Consultation/ });
    await mapleTime.press("Enter");
    await expect(mapleTime).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(maple).toBeFocused();
    expect(await maple.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return element.contains(hit);
    })).toBe(true);

    await elm.press("Enter");
    await expect(close).toBeFocused();
    await expect(dialog.getByRole("button", { name: /Elm stylist.*Consultation/ })).toHaveAttribute("aria-pressed", "false");
    await expect(mapleTime).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(elm).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
