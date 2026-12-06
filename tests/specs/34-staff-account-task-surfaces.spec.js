// @ts-check
/**
 * Account management is a coach/admin workbench on iPad—not a tiny desktop
 * popup.  Exercise the production openers and actual account payload shape.
 */
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse } = require("./helpers");

const STAFF_ACCOUNTS = [
  { id: "player-one", role: "player", status: "active", email: "player.one@example.test", displayName: "Player One", permissions: [] },
  { id: "coach-one", role: "coach", status: "active", email: "coach.one@example.test", displayName: "Coach One", permissions: ["tab:dashboard", "tab:playbook", "feature:questions"] },
  { id: "coach-two", role: "coach", status: "active", email: "coach.two@example.test", displayName: "Coach Two", permissions: ["tab:dashboard", "tab:playbook", "feature:edit_workspace"] },
];

async function seedAccountApi(page) {
  await page.route(/\/auth\/players(?:\/[^/?]+)?(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          permissions: ["tab:dashboard", "tab:playbook", "feature:questions", "feature:print"],
        }),
      });
      return;
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, players: STAFF_ACCOUNTS }) });
  });
}

async function openFromFocusedTrigger(page, kind) {
  await page.evaluate((surface) => {
    document.getElementById("__staffAccountReturnTarget")?.remove();
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.id = "__staffAccountReturnTarget";
    trigger.textContent = "Open staff account surface";
    trigger.style.cssText = "position:fixed;left:8px;top:8px;width:44px;height:44px;z-index:1;";
    document.body.appendChild(trigger);
    trigger.focus({ preventScroll: true });
    if (surface === "players") openPlayersAdmin("", trigger);
    else openCoachAccessManager(trigger);
  }, kind);
}

async function getSurfaceState(page, overlayId) {
  return page.evaluate((id) => {
    const overlay = document.getElementById(id);
    const panel = overlay?.querySelector(".pa-panel");
    const body = overlay?.querySelector(".pa-body");
    const close = overlay?.querySelector(".pa-close-btn");
    const save = overlay?.querySelector(".coach-access-save .btn");
    const list = overlay?.querySelector(".coach-access-list");
    const detail = overlay?.querySelector(".coach-access-detail");
    const rect = (element) => {
      const box = element?.getBoundingClientRect();
      return box && { width: box.width, height: box.height, top: box.top, bottom: box.bottom };
    };
    return {
      layerOpen: overlay?.dataset.layerOpen === "true",
      layerId: overlay?.dataset.layerId || "",
      safeArea: overlay?.classList.contains("app-layer-safe-area"),
      locked: document.body.classList.contains("app-layer-locked"),
      scrollOwner: document.body.dataset.scrollOwner || "",
      closeFocused: document.activeElement === close,
      panelOverflow: panel ? getComputedStyle(panel).overflowY : "",
      bodyOverflow: body ? getComputedStyle(body).overflowY : "",
      visualHeight: window.visualViewport?.height || window.innerHeight,
      panel: rect(panel),
      close: rect(close),
      save: rect(save),
      list: rect(list),
      detail: rect(detail),
      savePosition: save ? getComputedStyle(save.closest(".coach-access-save")).position : "",
    };
  }, overlayId);
}

test.describe("Staff account task surfaces", () => {
  test("keeps phone practice publishing pending until Team Sync confirms", async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local E2E server.");
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    const labels = await page.evaluate(async () => {
      const name = "Fixture practice";
      const date = "2026-06-01";
      const id = 814;
      const initial = { id, name, date, plays: [], playerVisible: false };
      const readLabel = () => document.getElementById("mobileScriptCoachPublishLabel").textContent;
      window.queueCloudAutoPush = () => false;
      window.notifyPlayersOfTeamUpdate = async () => {};
      window.requestImmediateTeamPublish = async () => false;
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [initial]);
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, { lastRemoteExportDate: "" });
      document.getElementById("scriptName").value = name;
      document.getElementById("scriptDate").value = date;
      await mobileCoachTogglePublish();
      const pending = readLabel();
      const saved = getSavedScripts({ repair: false })[0];
      window.requestImmediateTeamPublish = async () => {
        storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, { lastRemoteExportDate: new Date().toISOString() });
        return true;
      };
      await mobileCoachTogglePublish();
      const confirmed = readLabel();
      const retried = getSavedScripts({ repair: false })[0];
      return { pending, confirmed, sameVersion: saved.playerPublishedAt === retried.playerPublishedAt };
    });
    expect(labels).toEqual({ pending: "Retry publish", confirmed: "Published", sameVersion: true });
  });

  test("gives coaches a private announcement draft, safe retry, and sent history", async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local E2E server.");
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true,
      user: { username: "coach", role: "coach", label: "Coach", teamId: "team-e2e" },
    } }));
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    const requests = [];
    let releaseFirstSend;
    const firstSend = new Promise((resolve) => { releaseFirstSend = resolve; });
    await page.route(/\/api\/announcements\?history=1(?:&.*)?$/, (route) => route.fulfill({ json: {
      ok: true, nextCursor: null, announcements: [{
        id: "earlier", body: "Remember your wristbands.", createdAt: 100, published: true,
        noRecipients: true,
      }],
    } }));
    await page.route("**/api/announcements", async (route) => {
      const input = route.request().postDataJSON();
      requests.push(input);
      if (requests.length === 1) await firstSend;
      await route.fulfill({
        status: requests.length === 1 ? 503 : 201,
        json: requests.length === 1 ? { ok: false } : {
          ok: true, announcement: { id: input.id, body: input.body, createdAt: 200, published: true },
        },
      });
    });
    const body = "Fixture announcement for Friday";
    const homeNote = await page.evaluate(() => storageManager.get(STORAGE_KEYS.MOTD));
    await page.evaluate(() => openNotifDrawer());
    const shortcut = page.locator("#notifDrawer").getByRole("button", { name: "Send announcement", exact: true });
    await shortcut.click();
    const composer = page.getByRole("dialog", { name: "Team announcements" });
    await expect(composer).toContainText("Remember your wristbands.");
    await expect(composer).toContainText("No active player recipients");
    await composer.getByRole("textbox", { name: "New announcement" }).fill(body);
    await composer.getByRole("button", { name: "Close team announcements" }).click();
    await shortcut.click();
    await expect(composer.getByRole("textbox", { name: "New announcement" })).toHaveValue(body);
    expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.MOTD))).toEqual(homeNote);
    expect(requests).toHaveLength(0);

    await composer.getByRole("button", { name: "Send to players", exact: true }).click();
    await page.getByRole("dialog", { name: "Send team announcement" })
      .getByRole("button", { name: "Send announcement", exact: true }).click();
    const status = page.locator("#teamAnnouncementStatus");
    const receipt = page.locator("#teamAnnouncementHistoryList li").filter({ hasText: body });
    try {
      await expect(receipt).toHaveCount(1);
      await expect(receipt).toContainText("Sending…");
    } finally {
      releaseFirstSend();
    }
    await expect(status).toContainText("Couldn’t confirm the send");
    await expect(receipt).toContainText("Send unconfirmed");
    await composer.getByRole("button", { name: "Send to players", exact: true }).click();
    await expect(status).toContainText("Announcement saved");
    await expect(composer.getByRole("textbox", { name: "New announcement" })).toHaveValue("");
    await expect(receipt).toHaveCount(1);
    await expect(receipt).toContainText("Published to Updates");
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[0].body).toBe(body);
  });

  test("recovers a saved announcement after reconnect without reposting", async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local E2E server.");
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true,
      user: { username: "admin", role: "admin", label: "Admin", teamId: "team-e2e" },
    } }));
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    let exactAvailable = false;
    let published = false;
    const posts = [];
    const checked = [];
    const body = "Friday walkthrough is in the field house.";
    const receipt = (id) => ({ id, body, createdAt: 300, published });
    await page.route(/\/api\/announcements(?:\?|$)/, async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        posts.push(request.postDataJSON());
        await route.fulfill({ status: 503, json: { ok: false } });
        return;
      }
      const params = new URL(request.url()).searchParams;
      if (params.has("history")) {
        await route.fulfill({ json: { ok: true, nextCursor: null,
          announcements: published ? posts.map((post) => receipt(post.id)) : [],
        } });
        return;
      }
      checked.push(params.get("id"));
      await route.fulfill(exactAvailable
        ? { json: { ok: true, announcement: receipt(params.get("id")) } }
        : { status: 404, json: { ok: false } });
    });
    await page.evaluate(() => openTeamAnnouncementComposer());
    const composer = page.getByRole("dialog", { name: "Team announcements" });
    const draft = composer.getByRole("textbox", { name: "New announcement" });
    const send = composer.getByRole("button", { name: "Send to players", exact: true });
    const status = composer.locator("#teamAnnouncementStatus");
    const row = composer.locator("#teamAnnouncementHistoryList li").filter({ hasText: body });
    await draft.fill(body);
    await page.evaluate(() => Object.defineProperty(navigator, "onLine", { value: false, configurable: true }));
    await send.click();
    await expect(status).toContainText("You’re offline");
    expect(posts).toHaveLength(0);

    await page.evaluate(() => delete navigator.onLine);
    await send.click();
    await page.getByRole("dialog", { name: "Send team announcement" })
      .getByRole("button", { name: "Send announcement", exact: true }).click();
    await expect(status).toContainText("Couldn’t confirm the send");
    await expect.poll(() => checked.length).toBe(1);
    await composer.getByRole("button", { name: "Close team announcements" }).click();

    exactAvailable = true;
    await page.evaluate(() => {
      Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
      openTeamAnnouncementComposer();
    });
    await expect(status).toContainText("Reconnect to check the receipt");
    await page.evaluate(() => {
      delete navigator.onLine;
      window.dispatchEvent(new Event("online"));
    });
    await expect(draft).toHaveValue("");
    await expect(status).toContainText("Publishing to Updates");
    await expect(row).toHaveCount(1);
    published = true;
    await expect(row).toContainText("Published to Updates");
    await expect(status).toContainText("Announcement saved and published to Updates");
    expect(posts).toHaveLength(1);
    expect(checked).toEqual([posts[0].id, posts[0].id]);
  });

  test("invitation results remain visible after refreshing the account list", async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local E2E server.");
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    let response = {};
    await page.route(/\/auth\/players(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(route.request().method() === "POST"
          ? { ok: true, ...response }
          : { ok: true, players: STAFF_ACCOUNTS }),
      });
    });
    await openFromFocusedTrigger(page, "players");
    const body = page.locator("#playersAdminBody");
    await expect(body.locator("#paInviteEmail")).toBeVisible();
    const inviteUrl = new URL("/auth/accept-invite?token=synthetic-test", page.url()).href;
    for (const result of [
      { response: { inviteUrl, inviteSent: false, inviteDelivery: "manual" }, expected: "Share the invitation link privately" },
      { response: { inviteUrl, inviteSent: false, inviteDelivery: "failed" }, expected: "Email delivery could not be confirmed" },
      { response: { inviteSent: true }, expected: "Invite emailed to player@example.test" },
      { response: { inviteUrl: "https://example.test/unsafe" }, expected: "link could not be displayed" },
    ]) {
      response = result.response;
      await body.locator("#paInviteEmail").fill("player@example.test");
      await body.locator("#paInviteName").fill("Test Player");
      await body.locator('[data-action="submitPlayerInvite"]').click();
      const status = body.locator("#paInviteStatus");
      await expect(status).toContainText(result.expected);
      if (result.response.inviteUrl === inviteUrl) {
        await expect(status.getByRole("link", { name: "Open invitation" })).toHaveAttribute("href", inviteUrl);
        await expect(status.getByRole("button", { name: "Copy invitation link" })).toBeVisible();
      } else {
        await expect(status.locator("a")).toHaveCount(0);
      }
      await expect(body.locator(".pa-row")).toHaveCount(STAFF_ACCOUNTS.length);
    }
  });

  test("keeps a generated invitation available if the account list refresh fails", async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local E2E server.");
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    const inviteUrl = new URL("/auth/accept-invite?token=synthetic-test", page.url()).href;
    let invited = false;
    await page.route(/\/auth\/players(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        invited = true;
        await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, inviteUrl }) });
      } else if (invited) {
        await route.fulfill({ status: 503, body: "unavailable" });
      } else {
        await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, players: STAFF_ACCOUNTS }) });
      }
    });
    await openFromFocusedTrigger(page, "players");
    const body = page.locator("#playersAdminBody");
    await body.locator("#paInviteEmail").fill("player@example.test");
    await body.locator("#paInviteName").fill("Test Player");
    await body.locator('[data-action="submitPlayerInvite"]').click();
    await expect(body.locator(".pa-error")).toContainText("Failed to load players");
    await expect(page.getByRole("dialog", { name: "Player Invitation" }).getByRole("link", { name: "Open invitation" })).toHaveAttribute("href", inviteUrl);
  });

  test("does not send a second invitation while an uncertain request is pending", async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires the local E2E server.");
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    let postCount = 0;
    let releasePost;
    const pending = new Promise((resolve) => { releasePost = resolve; });
    await page.route(/\/auth\/players(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        postCount++;
        await pending;
        await route.abort("failed");
      } else {
        await route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, players: STAFF_ACCOUNTS }) });
      }
    });
    try {
      await openFromFocusedTrigger(page, "players");
      const body = page.locator("#playersAdminBody");
      await body.locator("#paInviteEmail").fill("player@example.test");
      await body.locator("#paInviteName").fill("Test Player");
      const button = body.locator('[data-action="submitPlayerInvite"]');
      await button.click();
      await expect(button).toBeDisabled();
      await page.evaluate(() => submitPlayerInvite());
      expect(postCount).toBe(1);
      releasePost();
      await expect(body.locator("#paInviteStatus")).toContainText("Check Player Accounts before retrying");
      await expect(button).toBeEnabled();
    } finally {
      releasePost();
    }
  });

  test("keeps Accounts and Coach Access focused and reachable on both iPad orientations", async ({ page }, testInfo) => {
    test.skip(!["ipad-portrait", "ipad-landscape"].includes(testInfo.project.name), "Requires WebKit iPad projects.");
    await page.setViewportSize(testInfo.project.name === "ipad-landscape" ? { width: 1024, height: 768 } : { width: 768, height: 1024 });
    await login(page, { role: "admin", username: "admin", password: "password" });
    await dismissFirstUse(page);
    await seedAccountApi(page);

    await openFromFocusedTrigger(page, "players");
    await expect(page.locator("#playersAdminOverlay .pa-row").first()).toBeVisible();
    let state = await getSurfaceState(page, "playersAdminOverlay");
    expect(state.layerOpen).toBe(true);
    expect(state.layerId).toBe("playersAdminOverlay");
    expect(state.safeArea).toBe(true);
    expect(state.locked).toBe(true);
    expect(state.scrollOwner).toBe("layer");
    expect(state.closeFocused).toBe(true);
    expect(state.panelOverflow).toBe("hidden");
    expect(state.bodyOverflow).toMatch(/auto|scroll/);
    expect(state.panel?.height || 0).toBeLessThanOrEqual(state.visualHeight + 1);
    expect(state.close?.width || 0).toBeGreaterThanOrEqual(44);
    expect(state.close?.height || 0).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    let afterClose = await page.evaluate(() => ({ focused: document.activeElement?.id || "", locked: document.body.classList.contains("app-layer-locked") }));
    expect(afterClose).toEqual({ focused: "__staffAccountReturnTarget", locked: false });

    await openFromFocusedTrigger(page, "access");
    await expect(page.locator("#coachAccessOverlay .coach-access-person").first()).toBeVisible();
    state = await getSurfaceState(page, "coachAccessOverlay");
    expect(state.layerOpen).toBe(true);
    expect(state.layerId).toBe("coachAccessOverlay");
    expect(state.safeArea).toBe(true);
    expect(state.locked).toBe(true);
    expect(state.scrollOwner).toBe("layer");
    expect(state.closeFocused).toBe(true);
    expect(state.bodyOverflow).toMatch(/auto|scroll/);
    expect(state.close?.width || 0).toBeGreaterThanOrEqual(44);
    expect(state.close?.height || 0).toBeGreaterThanOrEqual(44);
    expect(state.save?.width || 0).toBeGreaterThanOrEqual(44);
    expect(state.save?.height || 0).toBeGreaterThanOrEqual(44);
    expect(state.savePosition).toBe("sticky");
    if (testInfo.project.name === "ipad-landscape") {
      expect(state.list?.width || 0).toBeGreaterThan(200);
      expect(state.detail?.width || 0).toBeGreaterThan((state.list?.width || 0));
    }
    await page.locator('#coachAccessOverlay input[data-permission="feature:print"]').check();
    await page.locator("#coachAccessOverlay .coach-access-save .btn").click();
    await expect(page.locator("#coachAccessOverlay .coach-access-save .btn")).toContainText("Save access");
    await expect(page.locator("#coachAccessOverlay .coach-access-state")).toContainText(/coach tool|edit workspace|view-only/i);
    await page.keyboard.press("Escape");
    afterClose = await page.evaluate(() => ({ focused: document.activeElement?.id || "", locked: document.body.classList.contains("app-layer-locked") }));
    expect(afterClose).toEqual({ focused: "__staffAccountReturnTarget", locked: false });
  });
});
