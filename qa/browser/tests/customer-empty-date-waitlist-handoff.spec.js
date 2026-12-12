import { expect, test } from "@playwright/test";

const date = "2026-12-12";
const emptyDate = "2026-12-13";
const start = date + "T10:00:00Z";
const end = date + "T10:30:00Z";
const slot = { id: "sample-slot", tenant_id: "sample-studio", business: "Sample Studio", category: "salon",
  professional: "Sample stylist", specialty: "Styling", service: "Sample consultation", service_id: "sample-service",
  timezone: "Asia/Kolkata", starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end,
  upper_finish: end, duration_min: 30, buffer_min: 0, allocation: "appointment", available: true, published: true };
const session = { session_id: "sample-waitlist-session", user_id: "sample-customer",
  expires_at: "2026-12-14T10:00:00Z", can_use_operations: false, can_use_queue: false };

test.use({ reducedMotion: "reduce" });
for (const width of [320, 390]) {
  test(`verified empty date offers a deliberate waitlist handoff at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    const reads = [];
    const writes = [];
    let emptyAvailable = false;
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() !== "GET") {
        writes.push(url.pathname);
        return route.fulfill({ status: 405, json: {} });
      }
      reads.push(url.pathname);
      if (url.pathname.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (url.pathname.endsWith("/appointment-waitlist/options")) return route.fulfill({ json: { items: [{
        service_id: slot.service_id, business: slot.business, service: slot.service, timezone: slot.timezone,
      }] } });
      if (url.pathname.endsWith("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      if (url.pathname.endsWith("/schedule/catalog") && url.searchParams.get("day") === emptyDate) {
        return emptyAvailable ? route.fulfill({ json: [] }) : route.fulfill({ status: 503, json: {} });
      }
      if (url.pathname.endsWith("/schedule/catalog")) return route.fulfill({ json: [slot] });
      if (url.pathname.includes("/account/favorites/")) return route.fulfill({ json: { saved: false } });
      if (url.pathname.endsWith("/profile")) return route.fulfill({ json: { id: slot.tenant_id, name: slot.business, timezone: slot.timezone } });
      if (url.pathname.endsWith("/schedule/bookings")) return route.fulfill({ json: [] });
      return route.fulfill({ json: { items: [] } });
    });

    await page.goto("/book");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const waitlist = page.getByRole("region", { name: "Appointment waitlist", exact: true });
    const picker = waitlist.getByLabel("Waitlist service");
    const open = page.getByRole("button", { name: "Explore availability", exact: true });
    await expect(picker).toBeVisible();
    await open.press("Enter");
    const sheet = page.getByRole("dialog", { name: "Book your visit" });
    const handoff = sheet.getByRole("button", { name: "See appointment waitlist" });
    await expect(sheet.getByRole("button", { name: /Sample stylist.*Sample consultation/ })).toBeVisible();
    await sheet.getByRole("button", { name: /Sunday, 13 December 2026/ }).press("Enter");
    const refresh = sheet.getByRole("group", { name: "Availability refresh" });
    await expect(refresh.getByRole("alert")).toContainText("503");
    await expect(handoff).toHaveCount(0);
    emptyAvailable = true;
    await refresh.getByRole("button", { name: "Check this date again" }).click();
    await expect(sheet.getByRole("status").filter({ hasText: "No appointments are available to book on this date." })).toBeVisible();
    await expect(sheet.getByText(/choose a service and date in the waitlist.*Nothing is reserved/)).toBeVisible();
    await handoff.scrollIntoViewIfNeeded();
    expect(await handoff.evaluate(button => {
      const r = button.getBoundingClientRect();
      return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
        button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    const before = reads.length;
    await handoff.press("Enter");
    await expect(sheet).toBeHidden();
    const heading = waitlist.getByRole("heading", { name: "Appointment waitlist", exact: true });
    await expect(heading).toBeFocused();
    expect(await heading.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await page.keyboard.press("Tab");
    await expect(picker).toBeFocused();
    await expect(picker).toHaveValue("");
    await expect(waitlist.getByLabel("Preferred date")).toHaveValue("");
    await expect(waitlist.getByRole("button", { name: "Join waitlist" })).toBeDisabled();
    expect(reads).toHaveLength(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
