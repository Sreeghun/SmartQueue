import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`keyboard can reopen the current setup step from its list at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 810 });
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      if (req.method() !== "GET") writes.push(new URL(req.url()).pathname);
      return route.fulfill({ status: 401, json: {} });
    });
    await page.goto("/business");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const guide = page.getByRole("region", { name: "Business onboarding checklist" });
    const steps = guide.getByRole("navigation", { name: "Business onboarding steps" });
    const details = steps.getByRole("button", { name: "Business details", exact: true });
    const payment = steps.getByRole("button", { name: "Payment setup", exact: true });
    const back = guide.getByRole("button", { name: "Back to step list" });
    const prepare = guide.locator("summary", { hasText: "What to prepare" });
    await expect(details).toHaveAttribute("aria-current", "step");
    await details.press("Enter");
    await expect(guide.getByRole("heading", { name: "Business details", exact: true })).toBeFocused();

    await payment.press("Enter");
    const heading = guide.getByRole("heading", { name: "Payment setup", exact: true });
    await expect(heading).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(prepare).toBeFocused();
    await page.keyboard.press("Enter");
    const guidance = guide.getByText(/does not connect a payment provider/);
    await expect(guidance).toBeVisible();
    await back.press("Enter");
    await expect(payment).toBeFocused();
    await expect(payment).toHaveAttribute("aria-current", "step");
    await page.keyboard.press("Space");
    await expect(heading).toBeFocused();
    await expect(heading).toHaveAccessibleDescription("Step 5 of 6 · Preview only");
    expect(await heading.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth &&
        element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    })).toBe(true);
    await expect(guidance).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("button", { name: "Checkout unavailable" })).toBeDisabled();
    expect(writes).toEqual([]);
  });
}
