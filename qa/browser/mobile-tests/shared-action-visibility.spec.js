import { expect, test } from "@playwright/test";

for (const [theme, width] of [["dark", 320], ["light", 390]]) {
  test(`Profile distinguishes primary and secondary actions at ${width}px in ${theme} mode`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    const writes = [];
    await page.route("**/api/v1/**", route => {
      if (route.request().method() !== "GET") writes.push(route.request().method());
      return route.fulfill({ json: [] });
    });
    await page.goto("/");
    await page.getByRole("tab", { name: "Profile", exact: true }).press("Enter");
    const primary = page.getByRole("button", { name: "Request code", exact: true });
    const secondary = page.getByRole("button", { name: "Create account", exact: true });
    await expect(primary).toBeDisabled();
    await expect(secondary).toBeEnabled();
    await page.addStyleTag({ content: '[role="button"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}' });
    for (const action of [primary, secondary]) {
      const box = await action.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const read = action => action.evaluate(node => {
      const frame = getComputedStyle(node.parentElement);
      return { fill: frame.backgroundColor, border: frame.borderTopColor, borderWidth: frame.borderTopWidth };
    });
    const primaryStyle = await read(primary);
    const secondaryStyle = await read(secondary);
    expect(primaryStyle.fill).toBe(theme === "dark" ? "rgb(191, 165, 255)" : "rgb(80, 50, 147)");
    expect(secondaryStyle.fill).not.toBe(primaryStyle.fill);
    expect(secondaryStyle.border).not.toBe(secondaryStyle.fill);
    expect(secondaryStyle.borderWidth).toBe("1px");
    await secondary.focus();
    await expect(secondary).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Use existing account", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
