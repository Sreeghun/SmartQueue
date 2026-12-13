import { expect, test } from "@playwright/test";

const day = "2030-01-08";
const start = day + "T10:00:00Z";
const finish = day + "T10:30:00Z";
const upper = day + "T10:45:00Z";
const tenant = "458199c2-b526-425c-8b48-9550ff22808a";
const session = {
  session_id: "sample-group-session", user_id: "sample-group-user", expires_at: "2030-01-08T00:00:00Z",
  can_use_operations: false, can_use_queue: false,
};
const dependent = { id: "a7ec89eb-be22-43d4-98de-60aee696340c", name: "Sample Family Member" };
const slotView = [
  ["9d709316-574a-472a-8f24-9fa22514d880", "a6acd81e-3bce-478b-b582-545d58a074a3", "5da7b2ca-be14-40a1-8e24-1385f3b1d43f", "Maple stylist", "Extended consultation"],
  ["bba64e04-86f2-4883-b594-9f68d2ba0e06", "eedd3c23-7858-4ec7-9c8a-d19740550d7c", "4e254051-18e9-4dfe-b59a-f62b1b693b85", "Aster stylist", "Follow-up appointment"],
].map(([id, professional_id, service_id, professional, service]) => ({
  id, professional_id, service_id, professional, service, tenant_id: tenant,
  business: "Sample Group Studio", category: "salon", timezone: "Asia/Kolkata", branch_name: null,
  specialty: "Styling", allocation: "appointment", available: true, published: true,
  starts_at: start, ends_at: upper, estimated_start: start, estimated_finish: finish, upper_finish: upper,
  duration_min: 30, buffer_min: 15,
}));
const expected = {
  items: [{ slot_id: slotView[0].id, dependent_id: null }, { slot_id: slotView[1].id, dependent_id: dependent.id }],
  deadline: day + "T10:40:00.000Z",
  accept_risk: false,
};

for (const [width, zoom] of [[320, 200], [390, 175]]) {
  test(`an incomplete group preview requires read-only retry and fresh consent at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2030-01-07T10:00:00Z"));
    const previews = [], writes = [];
    await page.route("**/api/v1/**", route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/api/v1", "");
      if (path === "/schedule/booking-groups/preview" && request.method() === "POST") {
        previews.push(request.postDataJSON());
        expect(request.headers()["x-winterfell-session"]).toBe(session.session_id);
        expect(request.headers()["idempotency-key"]).toBeUndefined();
        return route.fulfill({ json: {
          slots: previews.length === 1 ? slotView.slice(0, 1) : [...slotView].reverse(),
          deadline: expected.deadline, estimated_finish: finish, upper_finish: upper, risk: "tight",
        } });
      }
      if (request.method() !== "GET") {
        writes.push(path);
        return route.fulfill({ status: 405, json: {} });
      }
      if (path === "/auth/web/session") return route.fulfill({ json: session });
      if (path === "/account/dependents") return route.fulfill({ json: { items: [dependent] } });
      if (path === "/schedule/catalog") return route.fulfill({ json: slotView });
      if (path.startsWith("/appointment-waitlist")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/book");
    await page.evaluate(zoom => document.documentElement.style.setProperty("font-size", zoom + "%", "important"), zoom);
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await page.getByRole("button", { name: "Explore availability" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Book your visit" });
    await dialog.getByRole("button", { name: "Book multiple visits" }).press("Enter");
    const group = dialog.getByRole("region", { name: "Group appointment selection" });
    const add = group.getByRole("button", { name: "Add selected appointment to group" });
    await dialog.getByRole("button", { name: /Maple stylist.*Extended consultation/ }).press("Enter");
    await add.press("Enter");
    await dialog.getByRole("button", { name: /Aster stylist.*Follow-up appointment/ }).press("Enter");
    await dialog.getByRole("combobox", { name: "Who is this appointment for?" }).selectOption(dependent.id);
    await add.press("Enter");
    // 16:10 Kolkata, or 10:40 UTC, lies between the finish and upper estimate.
    await group.getByLabel(/Group finish-by deadline/).fill(day + "T16:10");
    const review = group.getByRole("button", { name: "Review group appointments" });
    const confirm = group.getByRole("button", { name: "Confirm all appointments" });
    const consent = group.getByRole("checkbox", { name: /I accept that this group/ });
    await review.press("Enter");
    await expect(group.getByRole("alert")).toHaveText("Could not verify every group appointment. Review the group again.");
    await expect(confirm).toHaveCount(0);
    await expect(consent).toHaveCount(0);
    await expect(group.getByText(/Extended consultation · Myself/)).toBeVisible();
    await expect(group.getByText(/Follow-up appointment · Sample Family Member/)).toBeVisible();
    await expect(group.getByLabel(/Group finish-by deadline/)).toHaveValue(day + "T16:10");
    expect(previews).toEqual([expected]);

    await review.press("Enter");
    await expect(group.getByText("Estimated group finish", { exact: false })).toBeVisible();
    await expect(consent).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    await consent.press("Space");
    await expect(consent).toBeChecked();
    await expect(confirm).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(confirm).toBeFocused();
    await confirm.scrollIntoViewIfNeeded();
    expect(await confirm.evaluate(button => {
      const r = button.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    expect(previews).toEqual([expected, expected]);
    expect(writes).toEqual([]);
  });
}
