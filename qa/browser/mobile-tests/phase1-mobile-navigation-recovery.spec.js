import { expect, test } from "@playwright/test";

for (const width of [320, 390]) {
  test(`Explore returns keyboard focus after clearing only the budget at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 790 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const catalogReads = [], mutations = [];
    await page.route("**/api/v1/**", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== "GET") mutations.push(url.pathname);
      if (url.pathname.endsWith("/schedule/catalog")) {
        catalogReads.push(Object.fromEntries(url.searchParams));
      }
      return route.fulfill({ json: [] });
    });
    await page.goto("/");
    const tab = page.getByRole("tab", { name: "Explore", exact: true });
    await tab.press("Enter");
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await page.addStyleTag({
      content: '[role="button"] > [dir]{font-size:24px!important;line-height:1.35!important}',
    });
    const budget = page.getByRole("textbox", { name: "Maximum service price (₹)", exact: true });
    const area = page.getByRole("textbox", { name: "Search by area or city", exact: true });
    const query = page.getByRole("textbox", { name: "Search", exact: true });
    await query.fill("Fixture");
    await area.fill("North");
    await page.getByRole("button", { name: "Find area", exact: true }).press("Enter");
    await budget.fill("400.25");
    await page.getByRole("button", { name: "Apply budget", exact: true }).press("Enter");
    await expect.poll(() => catalogReads.at(-1)).toMatchObject({ locality: "North", max_price_minor: "40025" });

    const clear = page.getByRole("button", { name: "Clear budget filter", exact: true });
    await clear.focus();
    await expect(clear).toBeInViewport();
    const bounds = await clear.boundingBox();
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    expect(await clear.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    await page.keyboard.press("Enter");
    await expect(budget).toBeFocused();
    await expect(budget).toBeInViewport();
    await expect(budget).toHaveValue("");
    await expect(clear).toHaveCount(0);
    await expect(area).toHaveValue("North");
    await expect(query).toHaveValue("Fixture");
    await expect.poll(() => catalogReads.at(-1)).not.toHaveProperty("max_price_minor");
    expect(catalogReads.at(-1).locality).toBe("North");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(mutations).toEqual([]);
  });
}
