import { expect, test } from "@playwright/test";

const reference = "v".repeat(43);
const before = { tokens: [{ token_number: 48, state: "Called", counter: "Counter 12" }] };
const after = { tokens: [{ token_number: 103, state: "Called again", counter: "Counter 16" }] };

test.use({ reducedMotion: "reduce" });

for (const [width, textSize] of [[320, 200], [390, 175], [768, 150]]) {
  test(`waiting-room clears calls while hidden and waits for a fresh read on return at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 830 });
    await page.clock.install({ time: new Date("2030-01-07T10:00:00Z") });
    await page.addInitScript(() => {
      let hidden = false;
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      window.setFixtureWaitingRoomHidden = hiddenValue => {
        hidden = hiddenValue;
        document.dispatchEvent(new Event("visibilitychange"));
      };
    });
    let reads = 0;
    let releaseOld;
    let releaseNew;
    const staleRead = new Promise(resolve => { releaseOld = resolve; });
    const newRead = new Promise(resolve => { releaseNew = resolve; });
    await page.route("**/api/v1/waiting-room", async route => {
      const req = route.request();
      expect(req.method()).toBe("GET");
      expect(req.headers().authorization).toBe("Display " + reference);
      expect(req.headers().cookie).toBeUndefined();
      const request = ++reads;
      if (request === 2) await staleRead;
      if (request === 3) await newRead;
      try { return await route.fulfill({ json: request < 3 ? before : after }); }
      catch { /* A late browser request can already have been aborted. */ }
    });

    try {
      await page.goto("/waiting-room#" + reference);
      await page.addStyleTag({ content: `html{font-size:${textSize}% !important}` });
      const calls = page.getByRole("region", { name: "Current calls" });
      const old = calls.getByText("WF-0048", { exact: true });
      const next = calls.getByText("WF-0103", { exact: true });
      const announcement = page.locator(".wf-display-announcements").getByText(/WF-0048: Called/);
      await expect(old).toBeVisible();
      await expect(announcement).toHaveCount(1);
      await page.clock.fastForward(5_100);
      await expect.poll(() => reads).toBe(2);

      await page.evaluate(() => window.setFixtureWaitingRoomHidden(true));
      await expect(old).toHaveCount(0);
      await expect(announcement).toHaveCount(0);
      await page.clock.fastForward(15_000);
      expect(reads).toBe(2);
      await page.evaluate(() => window.setFixtureWaitingRoomHidden(false));
      await expect.poll(() => reads).toBe(3);
      await expect(page.getByRole("status")).toHaveText("Connecting to the queue…");
      releaseOld();
      await expect(old).toHaveCount(0);
      await expect(next).toHaveCount(0);
      releaseNew();
      await expect(next).toBeVisible();
      await expect(calls.getByText("Counter 16", { exact: true })).toBeVisible();
      await expect(old).toHaveCount(0);
      expect(await calls.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    } finally {
      releaseOld();
      releaseNew();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}
