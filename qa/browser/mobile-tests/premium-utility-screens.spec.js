import { expect, test } from "@playwright/test";

test("premium mobile utilities remain reachable and readable in reduced motion", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.route("**/api/v1/**", route => route.fulfill({ json: [] }));
  await page.goto("/");
  const screens = [
    { tab: "My Token", title: "Your appointments", detail: "Find your visit details, check in, or manage a booking." },
    { tab: "Notifications", title: "Updates", detail: "Find time changes, waitlist offers, and alerts about upcoming visits." },
    { tab: "Profile", title: "Your account", detail: "Manage your sign-in, devices, and people you book for." },
  ];
  for (const { tab, title, detail } of screens) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const heading = page.getByRole("heading", { name: title, exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS("font-family", /Georgia/);
    await expect(page.getByText(detail, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (tab === "My Token") await page.screenshot({path:info.outputPath("winterfell-app-appointments.png"),animations:"disabled"});
  }
});
