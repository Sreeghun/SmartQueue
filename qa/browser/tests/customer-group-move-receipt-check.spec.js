import { expect, test } from "@playwright/test";

const day = "2026-12-12";
const time = (hour, minute = "00") => day + "T" + hour + ":" + minute + ":00Z";
const slot = (id, service, hour) => ({
  id, tenant_id: "sample-studio", service: service === "hair" ? "Haircut" : "Nail care", service_id: service,
  business: "Sample Studio", category: "salon", professional: "Sample specialist", specialty: "Styling",
  timezone: "Asia/Kolkata", allocation: "appointment", available: true, published: true, duration_min: 30, buffer_min: 0,
  starts_at: time(hour), ends_at: time(hour,"30"), estimated_start: time(hour), estimated_finish: time(hour,"30"),
  upper_finish: time(hour,"30"),
});
const previous = [slot("old-1","hair","09"), slot("old-2","nail","10")];
const choices = [slot("new-1","hair","13"), slot("new-2","nail","14")];
const estimate = { estimated_finish: choices[1].estimated_finish, upper_finish: choices[1].upper_finish, deadline: null, risk: "none" };
const original = { id: "sample-group", ...estimate, items: previous.map((entry, i) => ({
  id: "before-" + i, slot: entry, token_number: i + 1, status: "confirmed", version: 1,
  source: "self", deadline: null, risk: "none", dependent: i ? { id: "sample-dependent", name: "Sample guest" } : null,
})) };
const moved = { ...original, items: original.items.map((entry, i) => ({
  ...entry, id: "after-" + i, token_number: i + 3, slot: choices[i],
})) };
const members = original.items.map((entry, i) => ({
  booking_id: entry.id, slot_id: choices[i].id, deadline: null, risk: "none",
}));

test.use({ reducedMotion: "reduce" });

for (const [width, retry] of [[320, true], [390, false]]) {
  test(`unverified group move receipt keeps deliberate recovery at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    const previews = [];
    const commits = [];
    let outcome = original;
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: {
        session_id: "sample-group-session", user_id: "sample-user",
        expires_at: "2026-12-13T10:00:00Z", can_use_operations: false, can_use_queue: false,
      } });
      if (path.endsWith("/schedule/catalog")) return route.fulfill({ json: choices });
      if (path.endsWith("/schedule/bookings")) return route.fulfill({ json: outcome.items });
      if (path.endsWith("/schedule/booking-groups")) return route.fulfill({ json: [outcome] });
      if (path.endsWith("/sample-group/reschedule/preview")) {
        previews.push(req.postDataJSON());
        return route.fulfill({ json: { ...estimate, slots: choices, members, requires_risk_acceptance: false } });
      }
      if (path.endsWith("/sample-group/reschedule")) {
        expect(req.method()).toBe("POST");
        const first = commits.length === 0;
        commits.push({ body: req.postDataJSON(), key: req.headers()["idempotency-key"] });
        outcome = moved;
        // A truncated or out-of-date receipt is not a confirmation of the new group.
        return route.fulfill({ status: 201, json: first ? retry ? { ...moved, items: moved.items.slice(0, 1) } : original : moved });
      }
      if (path.includes("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book#my-bookings");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const groups = page.getByRole("region", { name: "Private group receipts" });
    await groups.getByRole("button", { name: "View group bookings" }).press("Enter");
    await groups.getByText(/Sample Studio.*WF-0001/).press("Enter");
    await groups.getByRole("button", { name: "Change all appointment times" }).press("Enter");
    const review = groups.getByRole("region", { name: "Change group appointments" });
    const first = review.getByLabel("New time for appointment 1");
    const second = review.getByLabel("New time for appointment 2");
    await first.selectOption("new-1");
    await second.selectOption("new-2");
    await review.getByRole("button", { name: "Review group changes" }).press("Enter");
    await review.getByRole("button", { name: "Confirm all appointment changes" }).press("Enter");

    await expect(review.getByRole("alert")).toContainText("The group change is not confirmed.");
    await expect(review.getByText(/request may already have changed/)).toBeVisible();
    await expect(first).toBeDisabled();
    await expect(first).toHaveValue("new-1");
    await expect(second).toBeDisabled();
    await expect(second).toHaveValue("new-2");
    await expect(groups.getByText(/Sample Studio.*WF-0003/)).toHaveCount(0);
    expect(commits).toHaveLength(1);
    expect(commits[0].key).toBeTruthy();
    expect(commits[0].body).toEqual(previews[0]);
    const action = review.getByRole("button", { name: retry ? "Check same group change" : "Close and check group receipt" });
    await action.scrollIntoViewIfNeeded();
    expect(await action.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await action.press("Enter");
    await expect(review).toHaveCount(0);
    await expect(groups.getByText(/Sample Studio.*WF-0003/)).toBeVisible();
    expect(commits).toEqual(retry ? [commits[0], commits[0]] : [commits[0]]);
    expect(previews).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
