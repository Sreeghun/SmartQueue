import { expect, test } from "@playwright/test";

for (const [width, stalls] of [[320, false], [390, false], [320, true], [390, true]]) {
  test("staff waitlist count keeps keyboard retry and rejects " + (stalls ? "late replies at " : "invalid rows at ") + width, async ({ page }, info) => {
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
    let firstFinished = false;
    let unblock;
    const firstRequest = new Promise(resolve => { unblock = resolve; });
    await page.setViewportSize({ width, height: 854 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const now = new Date("2030-01-07T08:00:00Z");
    if (stalls) await page.clock.install({ time: now });
    else await page.clock.setFixedTime(now);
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
        if (next === 0) {
          await firstRequest;
          try { return await route.fulfill({ json: stalls ? { items: [] } : replies[0] }); }
          catch (error) { if (!stalls || !String(error).match(/Target page, context or browser has been closed|Invalid InterceptionId/)) throw error; }
          finally { firstFinished = true; }
        }
        return route.fulfill({ json: replies[next - Number(stalls)] });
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
    if (stalls) {
      await page.clock.fastForward(10_100);
      await expect(panel.getByRole("alert")).toContainText("The waitlist count did not load in time.");
      await expect(status).toBeEmpty();
      await expect(selector).toHaveValue(service);
      await expect(date).toHaveValue(day);
      await expect(retry).toBeFocused();
      expect(reads).toBe(1);
      if (width === 390) await panel.screenshot({ path: info.outputPath("waitlist-count-timeout.png") });
      await page.keyboard.press("Enter");
    } else unblock();
    for (let attempt = 0; attempt < 4; attempt++) {
      await expect(panel.getByRole("alert")).toHaveText("Could not load the waitlist count. Select View waitlist to try again.");
      await expect(status).toBeEmpty();
      await expect(selector).toHaveValue(service);
      await expect(date).toHaveValue(day);
      await expect(retry).toBeFocused();
      if (attempt === 0 && width === 390) await panel.screenshot({ path: info.outputPath("waitlist-count-retry.png") });
      await page.keyboard.press("Enter");
      await expect.poll(() => reads).toBe(attempt + 2 + Number(stalls));
    }
    await expect(status).toContainText("1 customer waiting");
    await expect(panel.getByRole("alert")).toHaveCount(0);
    if (stalls) {
      unblock();
      await expect.poll(() => firstFinished).toBe(true);
      await expect(status).toContainText("1 customer waiting");
      expect(reads).toBe(replies.length);
    }
    await page.keyboard.press("Enter");
    await expect(status).toContainText("0 customers waiting");
    await expect(retry).toBeFocused();
    expect(reads).toBe(replies.length + Number(stalls));
    expect(writes).toEqual([]);
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await panel.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(width + 1);
  });
}

for (const [width, text] of [[320, 200], [390, 175]]) {
  test(`staff can change service and date during a pending count at ${width}px`, async ({ page }) => {
    const tenant = "waitlist-synthetic-studio";
    const session = "waitlist-synthetic-session";
    const original = { id: "first-service", name: "Synthetic consultation and follow-up from the first department", active: true };
    const replacement = { id: "second-service", name: "Synthetic recurring consultation with accessibility accommodations for the second department", active: true };
    const firstDay = "2030-01-08";
    const nextDay = "2030-01-09";
    let release;
    let firstFinished = false;
    const hold = new Promise(resolve => { release = resolve; });
    const requests = [];
    const writes = [];
    await page.setViewportSize({ width, height: 854 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2030-01-07T08:00:00Z"));
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace("/api/v1", "");
      if (request.method() !== "GET") writes.push(path);
      if (path === "/appointment-waitlist/staff") {
        expect(request.headers()["x-tenant-id"]).toBe(tenant);
        expect(request.headers()["x-winterfell-session"]).toBe(session);
        const service = url.searchParams.get("service_id");
        const day = url.searchParams.get("day");
        requests.push([service, day]);
        if (service === original.id) {
          await hold;
          try { await route.fulfill({ status: 503, json: { code: "DATABASE_UNAVAILABLE" } }); }
          catch (error) {
            if (!String(error).match(/Target page, context or browser has been closed|Invalid InterceptionId/)) throw error;
          } finally { firstFinished = true; }
          return;
        }
        return route.fulfill({ json: { items: [{ id: "replacement-count", service_id: service, day, status: "waiting" }] } });
      }
      const response = {
        "/auth/web/session": { session_id: session, expires_at: "2099-01-01T00:00:00Z", can_use_operations: true },
        "/tenants": { items: [{ id: tenant, name: "Synthetic studio", role: "owner", timezone: "UTC", status: "active" }] },
        "/services": { items: [original, replacement] },
      }[path];
      return route.fulfill({ json: response ?? [] });
    });
    await page.goto("/operations?tab=waitlist");
    await page.addStyleTag({ content: `html{font-size:${text}%!important}` });
    const panel = page.getByRole("region", { name: "Appointment waitlist", exact: true });
    const selector = panel.getByLabel("Waitlist service");
    const date = panel.getByLabel("Waitlist date (UTC)", { exact: true });
    const submit = panel.getByRole("button", { name: "View waitlist", exact: true });
    const status = panel.getByRole("status");
    try {
      await selector.selectOption(original.id);
      await date.fill(firstDay);
      await submit.press("Enter");
      await expect(status).toHaveText("Loading waitlist count…");
      await expect(submit).toBeFocused();
      await expect.poll(() => requests).toEqual([[original.id, firstDay]]);
      await expect(submit).toBeDisabled();
      await date.focus();
      await date.fill(nextDay);
      await expect(date).toBeFocused();
      await expect(status).toBeEmpty();
      await selector.selectOption(replacement.id);
      await expect(submit).toBeEnabled();
      expect(requests).toEqual([[original.id, firstDay]]);
      await submit.press("Enter");
      await expect(status).toContainText("1 customer waiting");
      await expect(status).toContainText(replacement.name);
      await expect(status).toContainText(nextDay);
      await expect(submit).toBeFocused();
      release();
      await expect.poll(() => firstFinished).toBe(true);
      await expect(panel.getByRole("alert")).toHaveCount(0);
      await expect(status).toContainText(replacement.name);
      await expect(status).not.toContainText(original.name);
      await expect(date).toHaveValue(nextDay);
      await expect(selector).toHaveValue(replacement.id);
      expect(requests).toEqual([[original.id, firstDay], [replacement.id, nextDay]]);
      expect(writes).toEqual([]);
      const geometry = await panel.evaluate(el => ({
        panelOverflow: el.scrollWidth - el.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - innerWidth,
        panelRight: el.getBoundingClientRect().right,
      }));
      expect(geometry.panelOverflow).toBeLessThanOrEqual(1);
      expect(geometry.pageOverflow).toBeLessThanOrEqual(1);
      expect(geometry.panelRight).toBeLessThanOrEqual(width + 1);
      await submit.click({ trial: true });
      const bounds = await submit.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    } finally {
      release();
    }
  });
}
