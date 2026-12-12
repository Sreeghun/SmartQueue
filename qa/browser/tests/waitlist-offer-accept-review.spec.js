import { expect, test } from "@playwright/test";

const session = { session_id: "sample-offer-session", user_id: "sample-user",
  expires_at: "2030-01-08T16:00:00Z", can_use_operations: false, can_use_queue: false };
const offer = { id: "sample-offer", slot_id: "sample-slot", service_id: "sample-service",
  business: "Sample Studio", service: "Sample consultation", branch_name: "Sample branch",
  starts_at: "2030-01-08T12:00:00Z", expires_at: "2030-01-08T10:20:00Z",
  timezone: "Asia/Kolkata", status: "offered", version: 1 };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390, 768, 1280]) {
  test(`closing or leaving an offer review never keeps acceptance armed at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2030-01-08T10:00:00Z"));
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET") {
        writes.push([req.method(), path]);
        return route.fulfill({ status: 405, json: {} });
      }
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/appointment-waitlist/offers")) return route.fulfill({ json: { items: [offer] } });
      if (path.endsWith("/appointment-waitlist") || path.endsWith("/appointment-waitlist/options"))
        return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });
    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const panel = page.getByRole("region", { name: "Waitlist offers" });
    await panel.getByRole("button", { name: "See appointment offers" }).press("Enter");
    const summary = panel.locator("summary");
    const card = panel.getByRole("article").filter({ hasText: offer.business });
    const review = card.getByRole("button", { name: "Review offer", exact: true });
    const back = card.getByRole("button", { name: "Go back", exact: true });
    const confirm = card.getByRole("button", { name: "Confirm and book" });
    await review.press("Enter");
    await expect(back).toBeFocused();
    await expect(confirm).toBeVisible();
    await back.scrollIntoViewIfNeeded();
    expect(await back.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await page.keyboard.press("Enter");
    await expect(review).toBeFocused();
    await expect(confirm).toHaveCount(0);
    await review.press("Enter");
    await expect(back).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(review).toBeFocused();
    await expect(confirm).toHaveCount(0);

    await review.press("Enter");
    await expect(back).toBeFocused();
    await summary.press("Enter");
    await expect(summary.locator("..")).not.toHaveAttribute("open", "");
    await summary.press("Enter");
    await expect(summary).toBeFocused();
    await expect(review).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(card.getByText("Available to accept", { exact: true })).toBeVisible();
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
