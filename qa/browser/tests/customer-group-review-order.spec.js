import { expect, test } from "@playwright/test";

const day = "2026-12-12";
const time = (hour, minute = "00") => day + "T" + hour + ":" + minute + ":00Z";
const buildSlot = (id, service, hour, serviceId) => ({
  id, tenant_id: "sample-studio", business: "Sample Studio", category: "salon",
  service, service_id: serviceId, professional: "Sample specialist", specialty: "Styling",
  timezone: "Asia/Kolkata", allocation: "appointment", published: true, available: true,
  starts_at: time(hour), ends_at: time(hour,"30"), estimated_start: time(hour),
  estimated_finish: time(hour,"30"), upper_finish: time(hour,"40"), duration_min: 30, buffer_min: 10,
});
const original = [buildSlot("old-1","Haircut","09","hair"), buildSlot("old-2","Nail care","10","nails")];
const replacement = [buildSlot("new-1","Haircut","13","hair"), buildSlot("new-2","Nail care","14","nails")];
const deadline = time("14","35");
const estimate = { deadline, estimated_finish: replacement[1].estimated_finish, upper_finish: replacement[1].upper_finish, risk: "tight" };
const receipt = { ...estimate, id: "sample-group", items: original.map((slot, i) => ({
  id: "booking-" + (i + 1), slot, token_number: i + 1, status: "confirmed", source: "self", version: 1,
  deadline, risk: "tight", dependent: i === 1 ? { id: "dependent", name: "Sample guest" } : null,
})) };
const members = [
  { booking_id: "booking-1", slot_id: "new-1", deadline: null, risk: "none" },
  { booking_id: "booking-2", slot_id: "new-2", deadline, risk: "tight" },
];

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`group move shows the right person's appointment even for a reordered quote at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    const previews = [];
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: {
        session_id: "sample-group-session", user_id: "sample-user",
        expires_at: "2026-12-13T10:00:00Z", can_use_operations: false, can_use_queue: false,
      } });
      if (path.endsWith("/sample-group/reschedule/preview")) {
        expect(req.method()).toBe("POST");
        expect(req.headers()["idempotency-key"]).toBeUndefined();
        previews.push(req.postDataJSON());
        return route.fulfill({ json: { ...estimate, slots: [...replacement].reverse(),
          members: previews.length === 1 ? members.slice(1) : [...members].reverse(), requires_risk_acceptance: true } });
      }
      if (req.method() !== "GET") writes.push(path);
      if (path.endsWith("/schedule/bookings")) return route.fulfill({ json: receipt.items });
      if (path.endsWith("/schedule/booking-groups")) return route.fulfill({ json: [receipt] });
      if (path.endsWith("/schedule/catalog")) return route.fulfill({ json: replacement });
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });
    await page.goto("/book#my-bookings");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const panel = page.getByRole("region", { name: "Private group receipts" });
    await panel.getByRole("button", { name: "View group bookings" }).press("Enter");
    await panel.getByText(/Sample Studio.*WF-0001/).press("Enter");
    await panel.getByRole("button", { name: "Change all appointment times" }).press("Enter");
    const move = panel.getByRole("region", { name: "Change group appointments" });
    const review = move.getByRole("region", { name: "Review group reschedule" });
    const first = move.getByLabel("New time for appointment 1");
    const second = move.getByLabel("New time for appointment 2");
    await first.selectOption("new-1");
    await second.selectOption("new-2");
    const show = move.getByRole("button", { name: "Review group changes" });
    await show.press("Enter");
    await expect(move.getByRole("alert")).toContainText("Could not verify each replacement");
    await expect(review).toHaveCount(0);
    await expect(first).toHaveValue("new-1");
    await expect(second).toHaveValue("new-2");
    await show.press("Enter");
    const rows = review.getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Myself · Haircut");
    await expect(rows.nth(0)).not.toContainText("Deadline risk");
    await expect(rows.nth(1)).toContainText("Sample guest · Nail care");
    await expect(rows.nth(1)).toContainText("Deadline risk: tight");
    const confirm = review.getByRole("button", { name: "Confirm all appointment changes" });
    await expect(confirm).toBeDisabled();
    await review.getByRole("checkbox", { name: /I accept/ }).press("Space");
    await expect(confirm).toBeEnabled();
    await confirm.scrollIntoViewIfNeeded();
    expect(await confirm.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    expect(previews).toEqual(Array.from({ length: 2 }, () => ({ accept_risk: false,
      items: [{ booking_id: "booking-1", expected_version: 1, slot_id: "new-1" },
        { booking_id: "booking-2", expected_version: 1, slot_id: "new-2" }] })));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
