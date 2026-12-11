import { expect, test } from "@playwright/test";

test.skip(process.env.SMARTQUEUE_MFA_UI_FIXTURES !== "1", "Requires the explicit test-only MFA web flag");
test.use({ trace: "off", screenshot: "off", video: "off" });

const fixtureKey = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const session = {
  session_id: "mfa-browser-fixture-session", user_id: "mfa-fixture-account",
  expires_at: "2099-01-01T00:00:00Z", can_use_operations: true, can_use_queue: true,
};
const tenant = { id: "mfa-fixture-studio", name: "MFA fixture studio", role: "owner", timezone: "UTC", status: "active" };
const other = { ...tenant, id: "mfa-other-studio", name: "Second fixture studio" };

const backupFixture = Array.from({ length: 8 }, (_, index) => ("BA00-".repeat(7) + "100" + index));

async function fixtures(page, role = "owner", backup = false) {
  const writes = [];
  let selectedPurpose = "enroll", enrolled = false, verified = false, revoked = false, recoveryProven = false;
  await page.route("**/api/v1/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname.replace("/api/v1", "");
    if (req.method() === "OPTIONS") return route.fulfill({
      status: 204, headers: {
        "Access-Control-Allow-Origin": req.headers().origin || "*",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Accept, Content-Type, X-Winterfell-Web, X-Winterfell-Session, X-Tenant-ID",
      },
    });
    const reply = (json, status = 200) => route.fulfill({
      status, json, headers: {
        "Cache-Control": "no-store",
        ...(req.headers().origin ? {
          "Access-Control-Allow-Origin": req.headers().origin, "Access-Control-Allow-Credentials": "true",
        } : {}),
      },
    });
    if (path === "/auth/web/session") return revoked ? reply({}, 401) : reply(session);
    if (path === "/tenants") return reply({ items: [{ ...tenant, role }, { ...other, role }] });
    if (path === "/services") return reply({ items: [] });
    if (path.startsWith("/staff/") || path.startsWith("/schedule/")) return reply([]);
    if (!path.startsWith("/privileged-mfa/")) return reply({}, 404);
    expect(req.headers()["x-winterfell-web"]).toBe("1");
    expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
    expect(req.headers()["x-tenant-id"]).toBe(tenant.id);
    expect(req.headers().authorization).toBeUndefined();
    expect(req.method()).toBe("POST");
    const data = req.postDataJSON();
    writes.push(path.split("/").at(-1));
    const future = new Date(Date.now() + 120000).toISOString();
    if (path.endsWith("/challenges")) {
      selectedPurpose = data.purpose; verified = false;
      if (selectedPurpose === "enroll" && enrolled) return reply({}, 409);
      return reply({ challenge_id: "synthetic-challenge", expires_at: future }, 202);
    }
    expect(data.challenge_id).toBe("synthetic-challenge");
    if (path.endsWith("/identity")) {
      if (verified || data.code !== "178582") return reply({}, 401);
      verified = true;
      return reply(selectedPurpose === "enroll"
        ? { setup_key: fixtureKey, algorithm: "SHA1", digits: "6", period: "30", verified_until: future }
        : { verified_until: future });
    }
    if (path.endsWith("/recover-proof")) {
      if (!verified || selectedPurpose !== "reverify" || data.code !== backupFixture[0]) return reply({}, 401);
      recoveryProven = true;
      return reply({ status: "replacement_authorized" });
    }
    if (path.endsWith("/replacement-setup")) {
      if (!recoveryProven || Object.keys(data).length !== 1) return reply({}, 401);
      return reply({ setup_key: fixtureKey, algorithm: "SHA1", digits: "6", period: "30", expires_at: future });
    }
    if (path.endsWith("/replacement-confirm")) {
      if (!recoveryProven || data.code !== "392165") return reply({}, 401);
      revoked = true;
      return reply({ status: "replaced", sign_in_required: true });
    }
    if (!verified || data.code !== "392165") return reply({}, 401);
    enrolled = true;
    return reply({ status: "enrolled", ...(backup ? { backup_codes: backupFixture } : {}) });
  });
  return writes;
}

async function setupKey(page) {
  const panel = page.getByRole("region", { name: "Owner account protection" });
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  await panel.getByRole("button", { name: "Start authenticator setup" }).click();
  await panel.getByLabel("Synthetic identity code").fill("178582");
  await panel.getByRole("button", { name: "Confirm identity" }).click();
  await expect(panel.getByText(fixtureKey)).toBeVisible();
  return panel;
}

test("owner can enroll only after proving identity; the setup key clears on confirmation", async ({ page }) => {
  const writes = await fixtures(page);
  await page.goto("/operations?tab=staff-access");
  const panel = await setupKey(page);
  await panel.getByLabel("Authenticator code").fill("000000");
  await panel.getByRole("button", { name: "Confirm authenticator" }).click();
  await expect(panel.getByRole("alert")).toContainText("not accepted");
  await expect(panel.getByLabel("Authenticator code")).toHaveValue("");
  await panel.getByLabel("Authenticator code").fill("392165");
  await panel.getByRole("button", { name: "Confirm authenticator" }).click();
  await expect(panel.getByRole("status")).toContainText("Authenticator enrolled");
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  expect(stored).not.toContain(fixtureKey);
  expect(writes).toEqual(["challenges", "identity", "confirm", "confirm"]);
});

test("key cannot remain on close, business switch or workspace tab exit", async ({ page }) => {
  await fixtures(page);
  await page.goto("/operations?tab=staff-access");
  let panel = await setupKey(page);
  await panel.getByRole("button", { name: "Close private setup" }).click();
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  panel = await setupKey(page);
  await page.getByLabel("Active business").selectOption(other.id);
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  await page.getByLabel("Active business").selectOption(tenant.id);
  panel = await setupKey(page);
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole("link", { name: "Staff access", exact: true }).click();
  await expect(page.getByRole("region", { name: "Owner account protection" }).getByText(fixtureKey)).toHaveCount(0);
});

test("standalone identity proof returns no setup key, and managers cannot mount the panel", async ({ page }) => {
  await fixtures(page);
  await page.goto("/operations?tab=staff-access");
  const panel = page.getByRole("region", { name: "Owner account protection" });
  await panel.getByRole("button", { name: "Verify identity again" }).click();
  await panel.getByLabel("Synthetic identity code").fill("178582");
  await panel.getByRole("button", { name: "Confirm identity" }).click();
  await expect(panel.getByRole("status")).toContainText("Identity verified for this business and session");
  await expect(panel.getByRole("group", { name: "One-time setup key" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  const writes = await fixtures(page, "manager");
  await page.goto("/operations?tab=staff-access");
  await expect(page.getByLabel("Active business")).toHaveValue(tenant.id);
  await expect(page.getByRole("region", { name: "Owner account protection" })).toHaveCount(0);
  expect(writes).toEqual([]);
});


test("browser visibility loss clears private setup rather than restoring it", async ({ page }) => {
  await fixtures(page);
  await page.goto("/operations?tab=staff-access");
  const panel = await setupKey(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Start authenticator setup" })).toBeEnabled();
});


test("backup codes only appear after successful enrollment and clear when the tab hides", async ({ page }) => {
  const writes = await fixtures(page, "owner", true);
  await page.goto("/operations?tab=staff-access");
  const panel = await setupKey(page);
  const codes = panel.getByRole("group", { name: "One-time test backup codes" });
  await expect(codes).toHaveCount(0);
  await panel.getByLabel("Authenticator code").fill("392165");
  await panel.getByRole("button", { name: "Confirm authenticator" }).click();
  await expect(codes.getByRole("listitem")).toHaveCount(8);
  await expect(codes.getByText(backupFixture[0], { exact: true })).toBeVisible();
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  expect(stored).not.toContain(backupFixture[0]);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
  await expect(codes).toHaveCount(0);
  expect(writes).toEqual(["challenges", "identity", "confirm"]);
});


test("test recovery requires identity, backup code and new authenticator, then signs out", async ({ page }) => {
  const writes = await fixtures(page);
  await page.goto("/operations?tab=staff-access");
  const panel = page.getByRole("region", { name: "Owner account protection" });
  await panel.getByRole("button", { name: "Recover test authenticator" }).click();
  await panel.getByLabel("Synthetic identity code").fill("178582");
  await panel.getByRole("button", { name: "Confirm identity" }).click();
  await expect(panel.getByText(fixtureKey)).toHaveCount(0);
  await panel.getByLabel("Unused backup code").fill(backupFixture[0]);
  await panel.getByRole("button", { name: "Verify backup code" }).click();
  const reveal = panel.getByRole("button", { name: "Show replacement setup key" });
  await expect(reveal).toBeVisible();
  expect(writes).toEqual(["challenges", "identity", "recover-proof"]);
  await reveal.click();
  await expect(panel.getByText(fixtureKey)).toBeVisible();
  await panel.getByLabel("New authenticator code").fill("000000");
  await panel.getByRole("button", { name: "Confirm replacement and sign out" }).click();
  await expect(panel.getByRole("alert")).toContainText("not accepted");
  await panel.getByLabel("New authenticator code").fill("392165");
  await panel.getByRole("button", { name: "Confirm replacement and sign out" }).click();
  await expect(page.getByText("Test authenticator replaced. Sign in again to continue.")).toBeVisible();
  await expect(panel).toHaveCount(0);
  expect(writes).toEqual(["challenges", "identity", "recover-proof", "replacement-setup", "replacement-confirm", "replacement-confirm"]);
});

for (const width of [320,390]) test(`private test recovery restores keyboard context at ${width}px`, async ({page}) => {
  const writes = await fixtures(page);
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/operations?tab=staff-access");
  await page.addStyleTag({content:"html{font-size:150%}"});
  const panel = page.getByRole("region",{name:"Owner account protection"});
  const start=panel.getByRole("button",{name:"Recover test authenticator"});
  await start.focus(); await page.keyboard.press("Enter");
  const identity=panel.getByLabel("Synthetic identity code");
  await expect(identity).toBeFocused();
  await identity.fill("178582"); await page.keyboard.press("Enter");
  const backup=panel.getByLabel("Unused backup code");
  await expect(backup).toBeFocused();
  await backup.fill(backupFixture[0]); await page.keyboard.press("Enter");
  const show=panel.getByRole("button",{name:"Show replacement setup key"});
  await expect(show).toBeFocused();
  const close=panel.getByRole("button",{name:"Close private setup"});
  await page.keyboard.press("Tab"); await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(start).toBeFocused();
  await expect(panel.getByRole("group",{name:"One-time setup key"})).toHaveCount(0);
  expect(writes).toEqual(["challenges","identity","recover-proof"]);
  const box=await start.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  if(width===390) await panel.screenshot({path:"/tmp/wf-staff-1007-owner-recovery.png",animations:"disabled"});
});

test("existing test authenticator directs the owner to available test recovery", async ({page}) => {
  const writes=await fixtures(page, "owner", true);
  await page.goto("/operations?tab=staff-access");
  const panel=await setupKey(page);
  await panel.getByLabel("Authenticator code").fill("392165");
  await panel.getByRole("button",{name:"Confirm authenticator"}).click();
  await expect(panel.getByRole("group",{name:"One-time test backup codes"})).toContainText("only for this test recovery flow");
  await panel.getByRole("button",{name:"Hide backup codes"}).click();
  await panel.getByRole("button",{name:"Done"}).click();
  await panel.getByRole("button",{name:"Start authenticator setup"}).click();
  await expect(panel.getByRole("alert")).toContainText("start test recovery with an unused backup code");
  await expect(panel.getByRole("button",{name:"Recover test authenticator"})).toBeEnabled();
  expect(writes).toEqual(["challenges","identity","confirm","challenges"]);
});
