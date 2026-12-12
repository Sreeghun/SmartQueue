import { expect, test } from "@playwright/test";

const start = "2026-12-12T10:00:00Z";
const end = "2026-12-12T10:30:00Z";
const session = { session_id: "sample-attendee-session", user_id: "sample-user",
  expires_at: "2026-12-13T10:00:00Z", can_use_operations: false, can_use_queue: false };
const profile = { id: "sample-dependent", name: "Sample household member" };
const slot = { id: "sample-slot", tenant_id: "sample-studio", business: "Sample Studio", category: "salon",
  service: "Sample consultation", service_id: "sample-service", professional: "Sample stylist", specialty: "Styling",
  timezone: "Asia/Kolkata", starts_at: start, ends_at: end, estimated_start: start,
  estimated_finish: end, upper_finish: end, duration_min: 30, buffer_min: 0, allocation: "appointment",
  available: true, published: true };

test.use({ reducedMotion: "reduce" });

for (const [width, stalled] of [[320, false], [390, true]]) {
  test(`unavailable attendee profiles leave booking usable and retryable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date("2026-12-10T10:00:00Z") });
    const writes = [];
    let reads = 0;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET") writes.push(path);
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/catalog")) return route.fulfill({ json: [slot] });
      if (path.endsWith("/account/dependents")) {
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        const read = ++reads;
        if (read === 1 && !stalled) return route.fulfill({ json: { items: [profile, null] } });
        await held;
        try { return await route.fulfill({ json: { items: stalled && read === 2 ? [] : [profile] } }); }
        catch { /* The browser aborts the first request when it times out. */ }
        return;
      }
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    await page.getByRole("button", { name: "Explore availability", exact: true }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Book your visit" });
    const chosen = dialog.getByRole("button", { name: /Sample stylist.*Sample consultation/ });
    await chosen.press("Enter");
    await dialog.getByRole("button", { name: "Review selected appointment" }).press("Enter");
    const review = dialog.getByRole("complementary", { name: "Appointment summary" });
    const attendee = review.getByRole("combobox", { name: "Who is this appointment for?" });
    const retry = review.getByRole("button", { name: "Retry profiles" });
    try {
      await expect.poll(() => reads).toBe(1);
      if (stalled) await page.clock.fastForward(10_100);
      await expect(attendee).toHaveAccessibleDescription(stalled ? "The saved profile check took too long." : "Saved profiles could not be loaded.");
      await expect(attendee).toHaveValue("");
      await expect(attendee.getByRole("option", { name: profile.name })).toHaveCount(0);
      await expect(review.getByRole("button", { name: "Confirm appointment" })).toBeEnabled();
      await retry.scrollIntoViewIfNeeded();
      expect(await retry.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await retry.press("Enter");
      await expect(retry).toBeFocused();
      await expect(retry).toBeDisabled();
      await page.keyboard.press("Enter");
      await expect.poll(() => reads).toBe(2);
    } finally { release(); }
    if (stalled) {
      await expect(attendee).toHaveAccessibleDescription("No saved dependent profiles. You can book for yourself.");
      await expect(attendee.getByRole("option", { name: profile.name })).toHaveCount(0);
    } else {
      await expect(attendee.getByRole("option", { name: profile.name })).toHaveCount(1);
      await expect(attendee).toHaveValue("");
      await attendee.selectOption(profile.id);
      await expect(attendee).toHaveValue(profile.id);
    }
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    expect(await dialog.locator(".wf-booking-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
  });
}
