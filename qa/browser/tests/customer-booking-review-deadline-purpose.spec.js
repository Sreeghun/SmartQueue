import { expect, test } from "@playwright/test";

const start = "2026-12-12T10:00:00Z";
const end = "2026-12-12T10:40:00Z";
const upper = "2026-12-12T10:55:00Z";
const session = { session_id: "sample-review-session", user_id: "sample-member",
  expires_at: "2026-12-13T10:00:00Z", can_use_operations: false, can_use_queue: false };
const slot = { id: "sample-slot", tenant_id: "sample-studio", business: "Sample Studio",
  category: "salon", timezone: "Asia/Kolkata", professional: "Sample stylist", specialty: "Styling", specialty: "Styling",
  service: "Consultation and follow-up appointment", service_id: "sample-service",
  starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: upper,
  duration_min: 40, buffer_min: 15, allocation: "appointment", available: true, published: true };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`review separates the chosen start, estimate and optional deadline at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET") {
        writes.push(path);
        return route.fulfill({ status: 405, json: {} });
      }
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/schedule/catalog")) return route.fulfill({ json: [slot] });
      if (path.endsWith("/profile")) return route.fulfill({ json: { id: slot.tenant_id, name: slot.business, timezone: slot.timezone } });
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      if (path.endsWith("/schedule/bookings") || path.endsWith("/dependents")) return route.fulfill({ json: [] });
      if (path.includes("/account/favorites/")) return route.fulfill({ json: { saved: false } });
      return route.fulfill({ json: { items: [] } });
    });
    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    await page.getByRole("button", { name: "Explore availability", exact: true }).press("Enter");
    const sheet = page.getByRole("dialog", { name: "Book your visit" });
    const selected = sheet.getByRole("button", { name: /Sample stylist.*Consultation and follow-up/ });
    await selected.press("Enter");
    await sheet.getByRole("button", { name: "Review selected appointment" }).press("Enter");

    const review = sheet.getByRole("complementary", { name: "Appointment summary" });
    await expect(review.getByText("Review · Not booked yet")).toBeVisible();
    await expect(review.getByText("Booked start", { exact: true })).toHaveCount(0);
    await expect(review.getByText("Selected appointment start", { exact: true })).toBeVisible();
    await expect(review.getByText("Estimated finish", { exact: true })).toBeVisible();
    await expect(review.getByText(/Times shown in Asia\/Kolkata.*not guaranteed/)).toBeVisible();
    const times = review.locator("time");
    await expect(times.nth(0)).toHaveAttribute("datetime", start);
    await expect(times.nth(1)).toHaveAttribute("datetime", end);
    const deadline = review.getByLabel("Optional finish-by deadline (Asia/Kolkata)");
    await expect(deadline).toHaveAccessibleDescription(/does not change the selected start.*Shortcuts add time/);
    const controls = review.getByRole("group", { name: "Deadline shortcuts from selected start" });
    const short = controls.getByRole("button", { name: "+30 min", exact: true });
    await short.scrollIntoViewIfNeeded();
    expect(await short.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await short.press("Enter");
    await expect(deadline).toHaveValue("2026-12-12T16:00");
    const consent = review.getByRole("checkbox", { name: "I accept the risk that this visit may finish after my deadline." });
    const confirm = review.getByRole("button", { name: "Confirm appointment", exact: true });
    await expect(confirm).toBeDisabled();
    await consent.press("Space");
    await expect(consent).toBeChecked();
    await expect(confirm).toBeEnabled();
    await controls.getByRole("button", { name: "+60 min", exact: true }).press("Enter");
    await expect(deadline).toHaveValue("2026-12-12T16:30");
    await expect(consent).toHaveCount(0);
    await short.press("Enter");
    await expect(consent).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    await expect(times.nth(0)).toHaveAttribute("datetime", start);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    expect(await sheet.locator(".wf-booking-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
  });
}
