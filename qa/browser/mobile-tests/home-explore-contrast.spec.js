import { expect, test } from "@playwright/test";

function luminance(color) {
  const channels = color.match(/[\d.]+/g).slice(0, 3).map(value => +value / 255);
  const [r, g, b] = channels.map(value => value <= 0.04045
    ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

for (const [theme, width] of [["dark", 320], ["light", 390]]) {
  test(`Home Explore button stands out in ${theme} mode at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    const writes = [];
    await page.route("**/api/v1/**", route => {
      if (route.request().method() !== "GET") writes.push(route.request().method());
      return route.fulfill({ json: [] });
    });
    await page.goto("/");
    const button = page.getByRole("button", { name: "Explore appointments", exact: true });
    const label = button.getByText("Explore appointments", { exact: true });
    await page.addStyleTag({ content: '[role="button"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}' });
    await expect(label).toHaveCSS("font-size", "26px");
    await expect(button).toBeVisible();
    const readColors = () => button.evaluate(node => ({
      fill: getComputedStyle(node.parentElement).backgroundColor,
      surface: getComputedStyle(node.parentElement.parentElement).backgroundColor,
      label: getComputedStyle(node.querySelector('[dir="auto"]')).color,
    }));
    const expectedSurface = theme === "dark" ? "rgb(34, 25, 51)" : "rgb(243, 236, 250)";
    const assertColors = colors => {
      expect(colors.surface).toBe(expectedSurface);
      expect(contrast(colors.fill, colors.surface)).toBeGreaterThanOrEqual(3);
      expect(contrast(colors.fill, colors.label)).toBeGreaterThanOrEqual(4.5);
    };
    const idle = await readColors();
    assertColors(idle);
    expect(idle.fill).toBe(theme === "dark" ? "rgb(191, 165, 255)" : "rgb(80, 50, 147)");
    const box = await button.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await button.focus();
    await expect(button).toBeFocused();
    await expect(button).toBeInViewport();
    const focusedBox = await button.boundingBox();
    await page.mouse.move(focusedBox.x + focusedBox.width / 2, focusedBox.y + focusedBox.height / 2);
    await page.mouse.down();
    try {
      await expect.poll(async () => (await readColors()).fill).not.toBe(idle.fill);
      assertColors(await readColors());
    } finally {
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
    await button.press("Enter");
    await expect(page.getByRole("tab", { name: "Explore", exact: true })).toHaveAttribute("aria-selected", "true");
    expect(writes).toEqual([]);
  });
}
