const { expect, test } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable workspace receipts.");

const tools = (page) => page.getByRole("dialog", { name: "Workspace tools", exact: true });
const status = (page) => tools(page).getByRole("region", { name: "Player publish status", exact: true });
const card = (page, name) => status(page).locator(".coach-publish-status-item")
  .filter({ has: page.getByText(name, { exact: true }) });

async function openPractice(page, role) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await page.route(/\/(?:api\/notifications\/broadcast|workspace\/revision)(?:\?.*)?$/, (route) => {
    if (["GET", "HEAD"].includes(route.request().method())) return route.continue();
    return route.abort();
  });
  await login(page, { role, username: role });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
}

async function openSavedScripts(page, useField) {
  if (useField) {
    await page.getByRole("group", { name: "Script view mode" }).getByRole("button", { name: "Field", exact: true }).click();
    await page.getByRole("button", { name: "Load", exact: true }).click();
  } else {
    await page.getByRole("group", { name: "Primary script actions" }).getByRole("button", { name: "Actions", exact: true }).press("Enter");
    await page.getByRole("dialog", { name: "Practice Script actions", exact: true })
      .getByRole("button", { name: "Workspace Tools", exact: true }).press("Enter");
  }
  await expect(tools(page)).toBeVisible();
}

test("An empty coach Saved Scripts drawer explains all four player publish states", async ({ page }, info) => {
  await openPractice(page, "coach");
  await page.evaluate(() => {
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [], { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.PLAYER_PUBLISH_STATUS, {}, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS, {}, { skipCloudAutoPush: true });
    loadSavedScriptsList();
  });
  await openSavedScripts(page, false);
  await expect(status(page)).toBeVisible({ timeout: 4000 });
  await expect(tools(page)).toContainText("No locally saved scripts yet.");
  await expect(status(page).locator(".coach-publish-status-item__kind")).toHaveText(["Scripts", "Diagrams", "Clips", "Quizzes"]);
  await expect(card(page, "Scripts")).toHaveText("Scripts No player script publish Not tracked yet 0 scripts visible to players");
  await expect(card(page, "Diagrams")).toHaveText("Diagrams No diagram update tracked Not tracked yet Tracked after next upload.");
  await expect(card(page, "Clips")).toHaveText("Clips No clip update tracked Not tracked yet Tracked after next clip upload or delete.");
  await expect(card(page, "Quizzes")).toHaveText("Quizzes No quiz source changes Not tracked yet 0 quiz sources configured");
  await status(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("empty-coach-publish-status.png"), animations: "disabled", scale: "css" });
  await assertNoHorizontalOverflow(page);
  await page.keyboard.press("Escape");
  await expect(tools(page)).toBeHidden();
});

test("Field Load summarizes confirmed active practices, media receipts, and configured quiz sources", async ({ page }, info) => {
  await openPractice(page, "admin");
  const { rep, records } = await page.evaluate(() => {
    const rep = { id: "status-fixture-rep", mediaId: "play:status-fixture-rep", play: "Status Power", formation: "Trips", type: "Run", reps: 2 };
    const script = (id, name, publishedAt, extra = {}) => ({
      id, name, date: publishedAt.slice(0, 10), savedAt: publishedAt, playerVisible: true,
      playerPublishedAt: publishedAt, plays: [rep], ...extra,
    });
    const records = [
      script("previous", "Earlier Practice", "2026-05-11T15:00:00Z"),
      script("current", "Latest Confirmed Practice", "2026-05-12T15:00:00Z"),
      script("trash", "Deleted Legacy Practice", "2026-05-13T15:00:00Z", { deletedAt: "2026-05-13T17:00:00Z" }),
      script("empty", "Empty Legacy Practice", "2026-05-14T15:00:00Z", { plays: [{ isSeparator: true, name: "Install" }] }),
      script("draft", "Coach-only Draft", "2026-05-14T15:00:00Z", { playerVisible: false }),
      script("pending", "Pending Practice", "2026-05-16T15:00:00Z"),
    ];
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, records, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
      ...storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}),
      lastRemoteExportDate: "2026-05-15T15:00:00Z",
    }, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.PLAYER_PUBLISH_STATUS, {
      diagrams: { updatedAt: "2026-05-09T15:00:00Z", count: 1 },
      clips: { updatedAt: "2026-05-10T15:00:00Z", label: "Clip uploaded: End Zone <Camera>" },
    }, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.PLAYER_QUIZ_SOURCE_SETTINGS, {
      "script:previous": { state: "coach", updatedAt: "2026-05-07T15:00:00Z" },
      "script:current": { state: "available", updatedAt: "2026-05-08T15:00:00Z" },
    }, { skipCloudAutoPush: true });
    return { rep, records };
  });
  const { buildPlayerRelease } = await import("../../functions/_lib/player-release.js");
  const release = await buildPlayerRelease({
    playbook: JSON.stringify([rep]),
    savedScripts: JSON.stringify(records.filter(({ id }) => id !== "pending")),
  }, { teamId: "status-audit-release" });
  expect(release.scripts.map(({ id }) => id)).toEqual(["previous", "current"]);
  await openSavedScripts(page, true);
  await expect(status(page)).toBeVisible();
  await expect(status(page).locator(".coach-publish-status-item__kind")).toHaveText(["Scripts", "Diagrams", "Clips", "Quizzes"]);
  await expect.soft(card(page, "Scripts")).toContainText("Last script publish", { timeout: 2000 });
  await expect.soft(card(page, "Scripts")).toContainText("May 12", { timeout: 2000 });
  await expect.soft(card(page, "Scripts")).toContainText(`Latest Confirmed Practice - ${release.scripts.length} scripts visible to players`, { timeout: 2000 });
  await expect(card(page, "Diagrams")).toContainText("Last diagram update");
  await expect(card(page, "Diagrams")).toContainText("May 9");
  await expect(card(page, "Diagrams")).toContainText("1 diagram published");
  await expect(card(page, "Clips")).toContainText("Last clip update");
  await expect(card(page, "Clips")).toContainText("May 10");
  await expect(card(page, "Clips")).toContainText("Clip uploaded: End Zone <Camera>");
  await expect(card(page, "Quizzes")).toContainText("Last quiz source change");
  await expect(card(page, "Quizzes")).toContainText("May 8");
  await expect.soft(card(page, "Quizzes")).toContainText("2 quiz sources configured", { timeout: 2000 });
  await expect(card(page, "Quizzes")).toContainText("script current (available)");
  await expect(tools(page).locator("[data-saved-script-id='pending']")).toContainText("Publish pending");
  await expect(tools(page).locator("[data-saved-script-id='empty']")).toContainText("Add plays to publish");
  await expect(tools(page).locator("[data-saved-script-id='empty'] .saved-card-badge-player")).toHaveCount(0);
  await status(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("populated-coach-publish-status.png"), animations: "disabled", scale: "css" });
  await assertNoHorizontalOverflow(page);
  await page.keyboard.press("Escape");
  await expect(tools(page)).toBeHidden();
});
