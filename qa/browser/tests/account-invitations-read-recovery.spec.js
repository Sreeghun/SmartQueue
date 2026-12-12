import { expect, test } from "@playwright/test";

const invitation = { id: "617b66ee-406f-47d1-8efc-4f3350ae8860", tenant_id: "31883db4-e390-4d0c-9b74-20bee9a960ff",
  business: "Sample business invitation", role: "receptionist", expires_at: "2030-01-08T09:00:00Z", status: "pending" };
const session = { session_id: "synthetic-invitation-session", user_id: "sample-user",
  expires_at: "2030-01-08T11:00:00Z", can_use_operations: false, can_use_queue: false };

test.use({ reducedMotion: "reduce" });

for (const [width, stalled] of [[320, false], [390, true]]) {
  test(`Account recovers invitation reads without exposing stale entries at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date("2030-01-07T10:00:00Z") });
    let reads = 0;
    const writes = [];
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET") writes.push(path);
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/account/invitations")) {
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        const current = ++reads;
        if (current === 1 && !stalled) return route.fulfill({ json: [invitation, null] });
        await pending;
        try { return await route.fulfill({ json: current === 2 && stalled ? [] : [invitation] }); }
        catch { /* The first stalled request was aborted intentionally. */ }
        return;
      }
      if (path.endsWith("/tenants")) return route.fulfill({ json: { items: [], next_cursor: null } });
      if (path.endsWith("/account/dependents")) return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: [] });
    });

    await page.goto("/account");
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const list = page.getByRole("region", { name: "Business invitations" });
    const check = list.getByRole("button", { name: "Refresh invitations" });
    const accept = list.getByRole("button", { name: "Accept", exact: true });
    const empty = list.getByText("No pending invitations for this verified identity.");
    try {
      await expect.poll(() => reads).toBe(1);
      if (stalled) {
        await expect(list.getByRole("status")).toContainText("Checking business invitations");
        await page.clock.fastForward(10_100);
      }
      await expect(list.getByRole("alert")).toContainText(stalled ? "invitation check took too long" : "invitations could not be loaded");
      await expect(list.getByText(invitation.business)).toHaveCount(0);
      await expect(accept).toHaveCount(0);
      await expect(empty).toHaveCount(0);
      await check.scrollIntoViewIfNeeded();
      expect(await check.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await check.press("Enter");
      await expect(check).toBeFocused();
      await expect(check).toBeDisabled();
      await expect(accept).toHaveCount(0);
      await page.keyboard.press("Enter");
      await expect.poll(() => reads).toBe(2);
    } finally { release(); }
    if (stalled) {
      await expect(empty).toBeVisible();
      await expect(accept).toHaveCount(0);
    } else {
      await expect(list.getByText(invitation.business)).toBeVisible();
      await expect(accept).toBeEnabled();
    }
    await expect(check).toBeFocused();
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
