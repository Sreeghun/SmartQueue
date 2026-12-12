import { expect, test } from "@playwright/test";

const starts = "2026-12-14T12:00:00Z";
const booking = { id: "sample-booking", status: "confirmed", source: "self", token_number: 7, version: 1,
  deadline: null, risk: "none", ahead: null,
  slot: { id: "sample-slot", tenant_id: "sample-tenant", service_id: "sample-service", business: "Sample Studio",
    service: "Sample consultation and follow-up", professional: "Sample professional", timezone: "Asia/Kolkata",
    allocation: "appointment", starts_at: starts, estimated_finish: "2026-12-14T12:30:00Z",
    upper_finish: "2026-12-14T12:35:00Z" } };
const session = { session_id: "sample-cancel-session", user_id: "sample-user",
  expires_at: "2026-12-15T10:00:00Z", can_use_operations: false, can_use_queue: false };

test.use({ reducedMotion: "reduce" });

for (const [width, cancelled] of [[320, true], [390, false]]) {
  for (const mode of ["unavailable", "timeout"]) test(`checking a ${mode} cancellation reply makes one status read and no new write at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date("2026-12-11T10:00:00Z") });
    const writes = [];
    let current = booking;
    let historyReads = 0;
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    let releaseWrite;
    const heldWrite = new Promise(resolve => { releaseWrite = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/bookings")) {
        expect(req.method()).toBe("GET");
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        if (++historyReads > 1) await pending;
        return route.fulfill({ json: [current] });
      }
      if (req.method() !== "GET") {
        writes.push([req.method(), path, req.postDataJSON()]);
        if (cancelled) current = { ...booking, status: "cancelled", version: 2 };
        if (mode === "timeout") {
          await heldWrite;
          return route.fulfill({ json: {...booking,status:"cancelled",version:2} }).catch(() => {});
        }
        return route.fulfill({ status: 503, json: {} });
      }
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });
    await page.goto("/book#my-bookings");
    await page.addStyleTag({ content: `html{font-size:${width===320&&mode==="timeout"?200:175}% !important}` });
    const history = page.locator("#my-bookings");
    const heading = history.getByRole("heading", { name: "My bookings", exact: true });
    const card = history.getByRole("article").filter({ hasText: booking.slot.service });
    const review = card.getByRole("region", { name: "Review cancellation" });
    const confirm = review.getByRole("button", { name: "Confirm cancellation" });
    const check = review.getByRole("button", { name: "Check appointment status" });
    await card.getByRole("button", { name: "Cancel booking", exact: true }).press("Enter");
    await confirm.press("Enter");
    if (mode === "timeout") {
      await expect.poll(() => writes.length).toBe(1);
      await expect(confirm).toHaveAttribute("aria-busy","true");
      await expect(check).toHaveCount(0);
      await page.clock.fastForward(12_100);
    }
    await expect(review.getByRole("alert")).toContainText("Could not verify the cancellation");
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeFocused();
    if (mode === "timeout") {
      await page.keyboard.press("Tab");
      await expect(check).toBeFocused();
      releaseWrite();
    }
    await expect(card.getByText("Confirmed", { exact: true })).toBeVisible();
    await page.clock.fastForward(500);
    await check.scrollIntoViewIfNeeded();
    expect(await check.evaluate(button => {
      const r = button.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    try {
      await check.press("Enter");
      await expect(heading).toBeFocused();
      await expect(history.getByText("Refreshing your appointments…")).toBeVisible();
      await expect.poll(() => historyReads).toBe(2);
      await expect(confirm).toBeDisabled();
      await expect(history.getByText(/is listed as cancelled/)).toHaveCount(0);
    } finally { release(); }
    if (cancelled) {
      await expect(history.getByText("Appointment WF-0007 is listed as cancelled. See Past appointments.")).toBeVisible();
      await expect(review).toHaveCount(0);
      await history.getByText("Past appointments (1)", { exact: true }).press("Enter");
      await expect(card.getByText("Cancelled", { exact: true })).toBeVisible();
    } else {
      await expect(history.getByText("Appointment WF-0007 status: Confirmed. No new cancellation request was sent.")).toBeVisible();
      await expect(review.getByRole("alert")).toHaveCount(0);
      await expect(check).toHaveCount(0);
      await expect(confirm).toBeEnabled();
    }
    expect(historyReads).toBe(2);
    expect(writes).toEqual([["PATCH", "/api/v1/schedule/bookings/sample-booking", { action: "cancel", expected_version: 1 }]]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
