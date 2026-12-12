import { expect, test } from "@playwright/test";

const id = "31883db4-e390-4d0c-9b74-20bee9a960ff";
const profile = { id, name: "Sample business", category: "salon", description: "Synthetic profile for saved status testing",
  locality: "Sample district", timezone: "Asia/Kolkata", rating: null, rating_count: 0 };
const session = { session_id: "sample-favorites-session", user_id: "sample-user",
  expires_at: "2030-01-08T10:00:00Z", can_use_operations: false, can_use_queue: false };

test.use({ reducedMotion: "reduce" });

for (const [width, initiallySaved] of [[320, false], [390, true]]) {
  test(`unverified saved business toggle requires a read-only check at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.clock.setFixedTime(new Date("2030-01-07T10:00:00Z"));
    let saved = initiallySaved;
    let reads = 0;
    const writes = [];
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith("/auth/web/session")) return route.fulfill({ json: session });
      if (path.endsWith("/profile")) {
        expect(req.headers()["x-winterfell-session"]).toBeUndefined();
        return route.fulfill({ json: profile });
      }
      if (path.endsWith("/account/favorites")) {
        expect(req.method()).toBe("GET");
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        if (++reads > 1) await pending;
        return route.fulfill({ json: saved ? [profile] : [] });
      }
      if (path.endsWith("/account/favorites/" + id)) {
        expect(req.method()).toBe("POST");
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        const body = req.postDataJSON();
        writes.push(body);
        saved = body.saved;
        return route.fulfill({ json: { saved: initiallySaved ? true : "true" } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto(`/business/${id}`);
    await page.addStyleTag({ content: "html{font-size:175% !important}" });
    const toggle = name => page.getByRole("button", { name, exact: true });
    const view = page.getByRole("link", { name: "View saved businesses" });
    const retry = toggle("Retry saved status");
    try {
      await toggle(initiallySaved ? "Remove saved business" : "Save business").press("Enter");
      await expect(page.getByRole("alert").filter({ hasText: "Unable to confirm the change." })).toBeVisible();
      await expect(retry).toBeFocused();
      await expect(view).toHaveCount(0);
      await expect(page.getByText("Business saved.", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Business removed from your saved list.", { exact: true })).toHaveCount(0);
      expect(reads).toBe(1);
      await retry.scrollIntoViewIfNeeded();
      expect(await retry.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await retry.press("Enter");
      const checking = toggle("Checking saved status…");
      await expect(checking).toBeFocused();
      await expect(checking).toBeDisabled();
      await page.keyboard.press("Enter");
      await expect.poll(() => reads).toBe(2);
    } finally { release(); }

    await expect(toggle(initiallySaved ? "Save business" : "Remove saved business")).toBeFocused();
    if (initiallySaved) await expect(view).toHaveCount(0);
    else await expect(view).toHaveAttribute("href", "/account#saved-businesses");
    await expect(page.getByRole("heading", { name: profile.name, exact: true })).toBeVisible();
    expect(reads).toBe(2);
    expect(writes).toEqual([{ saved: !initiallySaved }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
