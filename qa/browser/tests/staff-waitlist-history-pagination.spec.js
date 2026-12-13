import { expect, test } from "@playwright/test";

for (const [width, stalls] of [[320, false], [390, false], [320, true], [390, true], [1280, true]]) {
  test("staff offer history restores keyboard context after " + (stalls ? "a stalled read" : "a failed read") + " at " + width, async ({ page }, info) => {
    const tenant = "synthetic-studio";
    const session = "synthetic-session";
    const reads = [];
    const writes = [];
    let releaseSlow;
    const slow = new Promise(resolve => { releaseSlow = resolve; });
    let slowFinished = false;
    const row = (number) => ({
      offer_id: "synthetic-offer-" + number,
      service: "Synthetic consultation",
      branch_name: null,
      starts_at: "2030-01-08T12:00:00Z",
      expires_at: "2030-01-07T12:00:00Z",
      status: number === 1 ? "declined" : "expired",
    });
    await page.setViewportSize({ width, height: 854 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (stalls) await page.clock.install();
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace("/api/v1", "");
      if (request.method() !== "GET") writes.push(path);
      if (path === "/appointment-waitlist/staff/offers/history") {
        expect(request.headers()["x-tenant-id"]).toBe(tenant);
        expect(request.headers()["x-winterfell-session"]).toBe(session);
        expect(url.searchParams.get("limit")).toBe("20");
        const offset = Number(url.searchParams.get("offset"));
        reads.push(offset);
        if (reads.length === 2) {
          if (!stalls) return route.fulfill({ status: 503, json: {} });
          await slow;
          try { await route.fulfill({ json: { items: [row(1)], has_more: false } }); }
          catch (error) { if (!String(error).includes("Target page, context or browser has been closed") && !String(error).includes("Invalid InterceptionId")) throw error; }
          finally { slowFinished = true; }
          return;
        }
        return route.fulfill({ json: { items: [row(offset === 0 ? 1 : 2)], has_more: offset === 0 } });
      }
      const response = {
        "/auth/web/session": { session_id: session, expires_at: "2099-01-01T00:00:00Z", can_use_operations: true },
        "/tenants": { items: [{ id: tenant, name: "Synthetic studio", role: "owner", timezone: "UTC", status: "active" }] },
        "/services": { items: [] },
      }[path];
      return route.fulfill({ json: response ?? [] });
    });
    await page.goto("/operations?tab=waitlist");
    await page.addStyleTag({ content: "html{font-size:150%!important}" });
    await page.getByRole("button", { name: "View offer history" }).press("Enter");
    const panel = page.getByRole("region", { name: "Closed waitlist offers" });
    await expect(panel.getByText("Synthetic consultation · Declined")).toBeVisible();
    await panel.getByRole("button", { name: "More offers" }).press("Enter");
    const heading = panel.getByRole("heading", { name: "Offer history · page 2" });
    await expect(heading).toBeFocused();
    await expect.poll(() => reads).toEqual([0, 20]);
    if (stalls) {
      await page.clock.fastForward(10_100);
      await expect(panel.getByRole("alert")).toBeVisible();
      expect(reads).toEqual([0, 20]);
    }
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect(panel.getByText("Synthetic consultation · Declined")).toHaveCount(0);
    if (stalls && width === 390) await panel.screenshot({ path: info.outputPath("offer-history-retry.png") });
    await page.keyboard.press("Tab");
    const refresh = panel.getByRole("button", { name: "Refresh offer history" });
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel.getByText("Synthetic consultation · Expired")).toBeVisible();
    await expect(refresh).toBeFocused();
    if (stalls) {
      // The abandoned reply must not displace the successfully rechecked page.
      releaseSlow();
      await expect.poll(() => slowFinished).toBe(true);
      await expect(panel.getByRole("heading", { name: "Offer history · page 2" })).toBeVisible();
      await expect(panel.getByText("Synthetic consultation · Expired")).toBeVisible();
      await expect(panel.getByText("Synthetic consultation · Declined")).toHaveCount(0);
      await expect(refresh).toBeFocused();
      expect(reads).toEqual([0, 20, 20]);
    }
    if (width === 390) await panel.screenshot({ path: info.outputPath("offer-history-page-two.png") });
    await panel.getByRole("button", { name: "Previous offers" }).press("Enter");
    await expect(panel.getByRole("heading", { name: "Offer history · page 1" })).toBeFocused();
    await expect(panel.getByText("Synthetic consultation · Declined")).toBeVisible();
    expect(reads).toEqual([0, 20, 20, 0]);
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
