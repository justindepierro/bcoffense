const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab } = require("./helpers");
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, baseURL }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || new URL(baseURL).hostname !== "127.0.0.1");
  await page.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
  await page.route("**/auth/me", route => route.fulfill({ json: { authenticated: true,
    user: { username: "admin", teamId: "audit", d1UserId: "owner", role: "admin" } } }));
  await page.route("**/workspace/revision*", route => route.fulfill({ status: route.request().method() === "GET" ? 404 : 503, json: {} }));
  await page.goto("/");
  await page.waitForFunction(() => window.appStartup?.getState().firstPaintReleased);
  await dismissFirstUse(page);
});

test("playbook commit survives a stop before the journal write", async ({ page }) => {
  await page.evaluate(async () => {
    const current = await _idbGetPlaybook();
    window.queueCloudAutoPush = () => false;
    const saved = await storageManager.setPlaybook([{ id: "p", play: "Unsent", mediaId: "play:p" }],
      { expectedPlaybookJson: JSON.stringify(current) });
    if (!saved || !await storageManager.playbookOutbox()) throw new Error("Missing atomic retry");
  });
  await page.reload();
  await page.waitForFunction(() => window.appStartup?.getState().firstPaintReleased);
  await expect.poll(() => page.evaluate(async () => (await storageManager.getPendingWorkspaceSyncLedger("audit"))?.keys)).toContain("playbook");
  expect(await page.evaluate(() => storageManager.playbookOutbox())).toBeNull();
  expect(await page.evaluate(async () => (await _idbGetPlaybook())[0].play)).toBe("Unsent");
});

test("stale acknowledgments and rejected writes preserve the committed retry", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await _idbSetPlaybook([{ play: "Original" }], undefined, { id: "latest" });
    await storageManager.playbookOutbox("stale");
    let conflict;
    try {
      await _idbSetPlaybookIfUnchanged([], "[]", undefined, { id: "rejected" });
    } catch (error) { conflict = error.code; }
    const pending = await storageManager.playbookOutbox();
    await storageManager.playbookOutbox("latest");
    return [conflict, pending?.id, (await _idbGetPlaybook())[0].play];
  });
  expect(result).toEqual(["BC_PLAYBOOK_WRITE_CONFLICT", "latest", "Original"]);
});

for (const kind of ["script", "wristband"]) {
  test("explicit local resume of " + kind + " after reload", async ({ page }) => {
    await goToTab(page, kind);
    const key = await page.evaluate(kind => {
      if (kind === "script") {
        script = [{ id: "temp", play: "Keeper", type: "Run" }];
        markScriptDirty();
      } else {
        wristbandCards[0].name = "Keeper";
        markWristbandDirty();
      }
      flushLocalEditorCopies();
      const key = localEditorCopyKey(kind);
      const before = window.getCurrentAuthUser;
      window.getCurrentAuthUser = () => ({ ...before(), d1UserId: "other" });
      if (localStorage.getItem(localEditorCopyKey(kind))) throw new Error("Wrong owner");
      window.getCurrentAuthUser = before;
      return key;
    }, kind);
    expect(await page.evaluate(k => localStorage.getItem(k), key)).toContain("Keeper");
    await page.reload();
    await page.waitForFunction(() => window.appStartup?.getState().firstPaintReleased);
    await goToTab(page, kind);
    await page.locator("#" + kind + "LocalCopy").getByText("Resume").click();
    await page.getByRole("dialog", { name: "Resume local copy" }).getByRole("button", { name: "Resume" }).click();
    await expect.poll(() => page.evaluate(k => k === "script" ? script[0]?.play : wristbandCards[0]?.name, kind)).toBe("Keeper");
    expect(await page.evaluate(async () => JSON.stringify(await storageManager.getAllData()))).not.toContain("Keeper");
  });
}

test("portable manifest rejects changed, missing and extra records", async ({ page }) => {
  await page.evaluate(async () => {
    const backup = { playbook: "[]", savedScripts: "[]", playImages: { a: "test" } };
    backup.backupManifest = await portableBackupManifest(backup);
    await verifyPortableBackupManifest(JSON.parse(JSON.stringify(backup)));
    for (const change of [{ playbook: "[1]" }, { savedScripts: undefined }, { extra: 1 }, { playImages: {} }]) {
      let rejected = false;
      try { await verifyPortableBackupManifest({ ...backup, ...change }); } catch { rejected = true; }
      if (!rejected) throw new Error("Bad data accepted");
    }
  });
});

test("long practice builds a full editable roster when a lineup opens", async ({ page }) => {
  await goToTab(page, "script");
  await page.evaluate(() => {
    saveTeamRoster(Array.from({ length: 15 }, (_, i) => ({ id: "p" + i, name: "Player " + i, position: "QB" })));
    script = Array.from({ length: 96 }, (_, i) => ({ id: "play-" + i, play: "Counter " + i, personnel: "11", type: "Run" }));
    renderScript();
  });
  const lineups = page.locator("#scriptPlays details[data-lineup-row]");
  await expect(lineups).toHaveCount(96);
  await lineups.first().evaluate(el => { el.open = true; });
  const qb = page.locator('#scriptPlays select[data-slot="qb"]').first();
  await expect(qb.locator("option")).toHaveCount(16);
  await qb.selectOption("p9", { force: true });
  await expect.poll(() => page.evaluate(() => script[0].playerAssignments?.qb)).toBe("p9");
  await expect(lineups).toHaveCount(95);
});

test("authorized staff can view quiz and award activity in the notification drawer", async ({ page }) => {
  await page.route("**/api/notifications?*", route => {
    const activity = new URL(route.request().url()).searchParams.get("filter") === "activity";
    return route.fulfill({ json: { ok: true, notifications: activity ? [
      { id: "reward-1", type: "reward_awarded", read: true, title: "Fixture Player", body: "Effort · 5 points", createdAt: 123, deepLink: "quiz" },
      { id: "attempt-2", type: "quiz_completed", read: true, title: "Fixture Player", body: "Homework · 8/10", createdAt: 122, deepLink: "quiz" },
    ] : [] } });
  });
  await page.locator("#notifBellBtn").click();
  await page.getByRole("button", { name: "Quiz & awards" }).click();
  await expect(page.locator("#notifList")).toContainText("Effort · 5 points");
  await expect(page.locator("#notifList")).toContainText("Quiz completed");
  await expect(page.locator("#notifList .notif-unread-dot")).toHaveCount(0);
});
