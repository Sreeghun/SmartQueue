import { expect, test } from "@playwright/test";

for (const width of [320, 390]) {
  test("staff waitlist count keeps keyboard retry and rejects invalid rows at " + width, async ({ page }, info) => {
    const tenant = "synthetic-studio";
    const service = "synthetic-service";
    const day = "2030-01-08";
    const row = { id: "synthetic-entry", service_id: service, day, status: "waiting" };
    const replies = [
      { items: [{ ...row, status: "unknown" }] },
      { items: [row, row] },
      { items: [{ ...row, service_id: "wrong-service" }] },
      { items: [{ ...row, day: "2030-01-09" }] },
      { items: [row, { ...row, id: "old-entry", status: "cancelled" }] },
      { items: [] },
    ];
    let reads = 0;
    const writes = [];
    let unblock;
    const firstRequest = new Promise(resolve => { unblock = resolve; });
    await page.setViewportSize({ width, height: 854 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2030-01-07T08:00:00Z"));
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace("/api/v1", "");
      if (request.method() !== "GET") writes.push(path);
      if (path === "/appointment-waitlist/staff") {
        expect(request.method()).toBe("GET");
        expect(request.headers()["x-tenant-id"]).toBe(tenant);
        expect(request.headers()["x-winterfell-session"]).toBe("synthetic-session");
        expect(url.searchParams.get("service_id")).toBe(service);
        expect(url.searchParams.get("day")).toBe(day);
        expect(url.searchParams.get("limit")).toBe("100");
        const next = reads++;
        if (next === 0) await firstRequest;
        return route.fulfill({ json: replies[next] });
      }
      const response = {
        "/auth/web/session": { session_id: "synthetic-session", expires_at: "2099-01-01T00:00:00Z", can_use_operations: true },
        "/tenants": { items: [{ id: tenant, name: "Synthetic studio", role: "owner", timezone: "UTC", status: "active" }] },
        "/services": { items: [{ id: service, name: "Synthetic consultation at Hanamkonda", active: true }] },
      }[path];
      return route.fulfill({ json: response ?? [] });
    });
    await page.goto("/operations?tab=waitlist");
    await page.addStyleTag({ content: "html{font-size:150%!important}" });
    const panel = page.getByRole("region", { name: "Appointment waitlist", exact: true });
    const selector = panel.getByLabel("Waitlist service");
    const date = panel.getByLabel("Waitlist date (UTC)", { exact: true });
    const retry = panel.getByRole("button", { name: "View waitlist" });
    const status = panel.getByRole("status");
    await selector.selectOption(service);
    await date.fill(day);
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(status).toHaveText("Loading waitlist count…");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => reads).toBe(1);
    unblock();
    for (let attempt = 0; attempt < 4; attempt++) {
      await expect(panel.getByRole("alert")).toContainText("Select View waitlist to try again.");
      await expect(status).toBeEmpty();
      await expect(selector).toHaveValue(service);
      await expect(date).toHaveValue(day);
      await expect(retry).toBeFocused();
      if (attempt === 0 && width === 390) await panel.screenshot({ path: info.outputPath("waitlist-count-retry.png") });
      await page.keyboard.press("Enter");
      await expect.poll(() => reads).toBe(attempt + 2);
    }
    await expect(status).toContainText("1 customer waiting");
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(status).toContainText("0 customers waiting");
    await expect(retry).toBeFocused();
    expect(reads).toBe(replies.length);
    expect(writes).toEqual([]);
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await panel.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(width + 1);
  });
}
