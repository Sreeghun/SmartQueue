import { expect, test } from "@playwright/test";

const now = Date.parse("2030-01-12T10:00:00Z");
const time = (day, minutes = 0) => new Date(now + day * 86_400_000 + minutes * 60_000).toISOString();
const session = { session_id: "synthetic-history-session", user_id: "synthetic-history-person",
  expires_at: time(1), can_use_operations: false, can_use_queue: false };
const rows = Array.from({ length: 8 }, (_, index) => {
  const id = index + 1;
  const start = time(-id);
  const end = time(-id, 30);
  return {
    id: "booking-" + id, token_number: id, source: "self", status: "cancelled",
    version: 1, deadline: null, ahead: null, risk: "none", actual_finish: null,
    slot: { id: "slot-" + id, tenant_id: "sample-business", service_id: "sample-service",
      business: "Synthetic consultation studio", service: "Synthetic consultation and repeat visit " + id,
      professional: "Sample professional", timezone: "Asia/Kolkata", allocation: "appointment",
      starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: end },
  };
});

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`history poll restores focus only when the focused paging control disappears at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.clock.install({ time: new Date(now) });
    let current = rows;
    let historyReads = 0;
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET") writes.push(path);
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/bookings")) {
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        historyReads++;
        return route.fulfill({ json: current });
      }
      if (path.endsWith("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book#my-bookings");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const past = page.locator("#my-bookings details").filter({ hasText: /^Past appointments \(/ });
    const summary = past.locator("summary");
    const more = past.getByRole("button", { name: "Show older appointments", exact: true });
    await expect(summary).toHaveText("Past appointments (8)");
    await summary.press("Enter");
    await page.keyboard.press("Tab");
    await expect(more).toBeFocused();

    current = rows.slice(0, 7);
    await page.clock.fastForward(20_000);
    await expect(summary).toHaveText("Past appointments (7)");
    await expect(more).toBeFocused();

    current = rows.slice(0, 5);
    await page.clock.fastForward(20_000);
    await expect(summary).toHaveText("Past appointments (5)");
    await expect(more).toHaveCount(0);
    await expect(summary).toBeFocused();
    await expect(past).toHaveAttribute("open", "");
    await expect(past.getByRole("heading", { level: 3 })).toHaveCount(5);
    const reads = historyReads;
    await page.keyboard.press("Enter");
    await expect(past).not.toHaveAttribute("open", "");
    await page.keyboard.press("Enter");
    await expect(past).toHaveAttribute("open", "");
    expect(historyReads).toBe(reads);
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
