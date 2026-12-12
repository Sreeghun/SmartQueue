import { expect, test } from "@playwright/test";

const start = "2026-12-12T10:00:00Z";
const end = "2026-12-12T10:30:00Z";
const base = { tenant_id: "sample-studio", business: "Sample Studio", category: "salon",
  service: "Sample consultation", service_id: "sample-service", timezone: "Asia/Kolkata",
  professional: "Sample stylist", professional_id: "sample-stylist", specialty: "Styling",
  starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: end,
  duration_min: 30, buffer_min: 0, allocation: "appointment", available: true, published: true };
const north = { ...base, id: "north-slot", branch_name: "Sample North Branch" };
const south = { ...base, id: "south-slot", branch_name: "Sample South Branch" };

test.use({ reducedMotion: "reduce" });

for (const width of [320, 390]) {
  test(`repeating an active filter leaves the selected time and deadline at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    let reads = 0;
    const writes = [];
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() !== "GET") writes.push(url.pathname);
      if (url.pathname.endsWith("/auth/web/session")) return route.fulfill({ status: 401, json: {} });
      if (url.pathname.endsWith("/schedule/catalog")) {
        reads++;
        return route.fulfill({ json: url.searchParams.has("day") ? [north, south] : [north] });
      }
      if (url.pathname.endsWith("/profile")) return route.fulfill({ json: { id: base.tenant_id, name: base.business, timezone: base.timezone } });
      return route.fulfill({ json: [] });
    });
    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    await page.getByRole("button", { name: "Explore availability", exact: true }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Book your visit" });
    const locations = dialog.getByRole("group", { name: "Appointment location" });
    const branch = locations.getByRole("button", { name: north.branch_name, exact: true });
    const otherBranch = locations.getByRole("button", { name: south.branch_name, exact: true });
    const service = dialog.getByRole("group", { name: "Appointment service" }).getByRole("button", { name: /^Sample consultation/ });
    const stylist = dialog.getByRole("button", { name: "Sample stylist Styling", exact: true });
    const time = dialog.getByRole("button", { name: /Sample stylist.*Sample consultation.*Sample North Branch/ });
    const mobileReview = dialog.getByRole("button", { name: "Review selected appointment" });
    const review = dialog.getByRole("complementary", { name: "Appointment summary" });
    await branch.press("Enter");
    await service.press("Enter");
    await stylist.press("Enter");
    await time.press("Enter");
    await mobileReview.press("Enter");
    await review.getByRole("button", { name: "+60 min", exact: true }).press("Enter");
    const deadline = review.getByLabel(/Optional finish-by deadline/);
    await expect(deadline).toHaveValue("2026-12-12T16:30");
    await review.getByRole("button", { name: "Back to time choices" }).press("Enter");
    await expect(time).toBeFocused();
    const before = reads;
    for (const chip of [branch, service, stylist]) {
      await chip.press("Enter");
      await expect(chip).toBeFocused();
      for (const current of [branch, service, stylist, time]) await expect(current).toHaveAttribute("aria-pressed", "true");
      await expect(deadline).toHaveValue("2026-12-12T16:30");
    }
    await stylist.scrollIntoViewIfNeeded();
    expect(await stylist.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await otherBranch.press("Enter");
    await expect(otherBranch).toHaveAttribute("aria-pressed", "true");
    await expect(time).toHaveCount(0);
    await expect(deadline).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /Sample stylist.*Sample consultation.*Sample South Branch/ })).toHaveAttribute("aria-pressed", "false");
    expect(reads).toBe(before);
    expect(writes).toEqual([]);
    expect(await dialog.locator(".wf-booking-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
}
