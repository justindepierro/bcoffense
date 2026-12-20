const { test, expect } = require("@playwright/test");
const { createHash } = require("node:crypto");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Publishes only to disposable loopback workspaces.");

const teamId = "desktop-coaching-workflow";
const practiceName = "Workflow Audit Team Period";
const wristbandName = "Workflow Audit Wristband";
const admin = { role: "admin", username: "workflow-coach", d1UserId: "workflow-coach", teamId };
const player = { role: "player", username: "workflow-player", d1UserId: "workflow-player", teamId };
const variant = { id: "heavy-21", personnel: "21", overrides: { formation: "Maryland I", lineCall: "Heavy Right" } };
const firstCall = { id: "workflow-lead", mediaId: "play:workflow-lead", personnel: "11", formation: "Doubles", play: "Workflow Lead" };
const trackedCall = { id: "workflow-counter", mediaId: "play:workflow-counter", personnel: "11", formation: "Trips",
  play: "Workflow Counter", personnelVariants: [variant] };
const sourcePlays = [firstCall, trackedCall].map((play) => ({ ...play, type: "Run", preferredDown: "1", preferredHash: "left" }));
const workbench = (page, tab) => page.locator(`#${tab}.panel.active`);
const dialog = (page, name) => page.getByRole("dialog", { name, exact: typeof name === "string" });
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

async function createFixture() {
  const serverModule = pathToFileURL(join(__dirname, "../../functions/_lib/player-release.js")).href;
  const { buildPlayerRelease, serializePlayerRelease } = await import(serverModule);
  const writes = [];
  const fixture = {
    reads: [], writes,
    workspace: { app: "BCOffense", version: 3, teamName: JSON.stringify("Workflow Audit Team"), playbook: JSON.stringify(sourcePlays) },
    async commit(workspace) {
      fixture.workspace = workspace;
      fixture.revision = sha256(JSON.stringify(workspace));
      fixture.release = await buildPlayerRelease(workspace, { teamId, updatedAt: new Date().toISOString() });
      fixture.releasePointer = sha256(serializePlayerRelease(fixture.release).text);
    },
  };
  await fixture.commit(fixture.workspace);
  return fixture;
}

async function connectWorkspace(page, fixture, user) {
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.fulfill({ body: "", contentType: "text/css" }));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.route("**/workspace/revision", async (route) => {
    const request = route.request();
    if (user.role !== "admin") return route.fulfill({ status: 403 });
    if (request.method() === "PUT") {
      const prior = request.headers()["x-bc-expected-workspace-revision"];
      const expectedTeam = request.headers()["x-bc-expected-team"];
      if (expectedTeam !== teamId || prior !== fixture.revision) {
        return route.fulfill({ status: 409, json: { ok: false, error: "Unexpected workflow workspace revision or actor." } });
      }
      const workspace = request.postDataJSON();
      await fixture.commit(workspace);
      fixture.writes.push({ prior, expectedTeam, revision: fixture.revision, releaseRevision: fixture.release.release.revision, workspace });
      return route.fulfill({ json: {
        ok: true, revision: fixture.revision, playerReleaseRevision: fixture.releasePointer,
        release: { revision: fixture.release.release.revision, diagramCount: 0, scriptCount: fixture.release.scripts.length },
      } });
    }
    return route.fulfill({
      headers: { ETag: `"${fixture.revision}"`, "X-BC-Workspace-Season": "null", "X-BC-Workspace-Release": fixture.releasePointer },
      json: { ok: true, revision: fixture.revision, seasonId: null, workspace: fixture.workspace },
    });
  });
  await page.route("**/player/release", (route) => {
    fixture.reads.push(fixture.release.release.revision);
    return route.fulfill({ json: { ok: true, release: fixture.release } });
  });
  await page.route("**/media/player-readiness", (route) => route.fulfill({ json: {
    ok: true, teamId, seasonId: null, revision: fixture.release.release.revision, scripts: fixture.release.scripts,
    signals: [], quizSourceSettings: { script: { state: "published" } }, mediaIds: [],
  } }));
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
  await page.route("**/api/notifications/count", (route) => route.fulfill({ json: { ok: true, unread: 0 } }));
  await page.route("**/api/notifications/broadcast", (route) => route.fulfill({ json: { ok: true } }));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(`body.app-ready[data-auth-role="${user.role}"]`)).toBeAttached();
  await dismissFirstUse(page);
}

async function runAction(page, tab, label) {
  await workbench(page, tab).getByRole("button", { name: "Actions", exact: true }).filter({ visible: true }).click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: label, exact: typeof label === "string" }).click();
}

async function addPlaybookCallToScript(page, call) {
  const row = workbench(page, "playbook").locator("#playbookTable tbody tr").filter({ hasText: call.play });
  await row.getByRole("button", { name: /^Add.*to week$/i }).click();
  await dialog(page, "Add to Week").getByRole("button", { name: "Practice Script", exact: true }).click();
  await expect.poll(() => page.evaluate((name) => script.some((entry) => entry.play === name), call.play)).toBe(true);
}

async function assertPracticeOrder(scope) {
  const rows = scope.locator(".script-item:not(.period-header)");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(firstCall.play);
  await expect(rows.nth(1)).toContainText(trackedCall.play);
}

test("one approved play survives the full practice, numbered board, print, and player release workflow", async ({ page, browser, baseURL }, testInfo) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Desktop coaching workflow.");
  test.setTimeout(105_000);
  const fixture = await createFixture();
  await connectWorkspace(page, fixture, admin);
  const practice = workbench(page, "script");

  await test.step("carry the exact Playbook calls into a saved practice", async () => {
    await goToTab(page, "wristband");
    await workbench(page, "wristband").locator('#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]').click();
    await goToTab(page, "playbook");
    await addPlaybookCallToScript(page, firstCall);
    await addPlaybookCallToScript(page, trackedCall);
    await goToTab(page, "script");
    await assertPracticeOrder(practice);
    const scriptRow = practice.locator(".script-item:not(.period-header)").filter({ hasText: trackedCall.play });
    await scriptRow.locator(".script-row-actions > summary").click();
    await scriptRow.getByRole("button", { name: /^Change script-only personnel color/ }).click();
    await dialog(page, "Script Personnel").locator(`[data-personnel-variant-id="${variant.id}"]`).click();
    await expect(scriptRow).toContainText(variant.overrides.formation);
    expect(await page.evaluate((id) => plays.find((call) => call.id === id), trackedCall.id)).toMatchObject(trackedCall);
    await practice.getByRole("textbox", { name: "Practice Title" }).fill(practiceName);
    await practice.locator('.script-header-panel [data-action="saveScript"]:visible').click();
    await expect.poll(() => page.evaluate((name) => getSavedScripts().find((saved) => saved.name === name)?.plays
      .filter((row) => !row.isSeparator).map((row) => ({ identity: getStablePlaySourceId(row), mediaId: row.mediaId,
        personnel: getScriptDisplayPlay(row).personnel, variant: getScriptPersonnelVariantId(row) })), practiceName)).toEqual([
      { identity: firstCall.id, mediaId: firstCall.mediaId, personnel: "11", variant: "base" },
      { identity: trackedCall.id, mediaId: trackedCall.mediaId, personnel: "21", variant: variant.id },
    ]);
  });

  await test.step("build and save the numbered Wristband from the practice", async () => {
    await runAction(page, "script", /^Workspace Tools/);
    const tools = practice.locator("#scriptToolsDrawer");
    await tools.locator('[data-script-tools-section="integrations"] > summary').click();
    await tools.getByRole("button", { name: "Wristband", exact: true }).click();
    await dialog(page, "Send Script to Wristband").getByRole("button", { name: "Build new card(s)", exact: true }).click();
    await dialog(page, "Save Wristband?").getByRole("button", { name: "Save to Wristband Library", exact: true }).click();
    const save = dialog(page, "Save Wristband As");
    await save.getByRole("textbox").fill(wristbandName);
    await save.getByRole("button", { name: "OK", exact: true }).click();
    await expect(workbench(page, "wristband")).toBeVisible();
    const grid = workbench(page, "wristband").locator("#wristbandGrid");
    await expect(grid.getByRole("gridcell", { name: /^Wristband number 11,.*Workflow Lead/ })).toBeVisible();
    const cell = grid.getByRole("gridcell", { name: /^Wristband number 12, 21 Maryland I Workflow Counter Heavy Right/ });
    await expect(cell).toBeVisible();
    await expect(cell).toContainText(variant.overrides.formation);
    const saved = await page.evaluate((name) => storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []).find((entry) => entry.title === name)
      ?.cards.flatMap((card) => card.data.filter(Boolean).map((call) => ({ identity: getStablePlaySourceId(call), mediaId: call.mediaId }))), wristbandName);
    expect(saved).toEqual(sourcePlays.map((call) => ({ identity: call.id, mediaId: call.mediaId })));
    await page.screenshot({ path: testInfo.outputPath("workflow-wristband.png"), animations: "disabled", scale: "css" });
  });

  await test.step("send the numbered Wristband through the Game Plan into the Call Sheet", async () => {
    await runAction(page, "wristband", "Send to Game Plan");
    await page.getByRole("button", { name: "Auto-route by rules and type", exact: true }).click();
    await expect(workbench(page, "gameplan")).toBeVisible();
    const board = workbench(page, "gameplan");
    const boardRows = board.locator('.gp-box-play[data-box-id="Run"]');
    await expect(boardRows.locator(".gp-box-play-call")).toHaveText([/Workflow Lead/, /Workflow Counter/]);
    await runAction(page, "gameplan", "Load Wristband");
    await dialog(page, /Load Wristband/).getByRole("button", { name: new RegExp(wristbandName) }).click();
    const target = boardRows.filter({ hasText: trackedCall.play });
    await expect(target).toBeVisible();
    await expect(target).toContainText(variant.overrides.formation);
    const run = await page.evaluate(() => _gpEnsureBoard().assignments.Run.map((call) => ({
      identity: getStablePlaySourceId(call), mediaId: call.mediaId, variant: call.personnelVariantId || "base", number: call.wristbandNumber,
    })));
    expect(run).toEqual([
      { identity: firstCall.id, mediaId: firstCall.mediaId, variant: "base", number: 11 },
      { identity: trackedCall.id, mediaId: trackedCall.mediaId, variant: variant.id, number: 12 },
    ]);
    await runAction(page, "gameplan", "Send to Call Sheet");
    const transfer = dialog(page, "Send Game Plan to Call Sheet");
    await transfer.getByRole("button", { name: "Append to Call Sheet", exact: true }).click();
    const sheet = workbench(page, "callsheet");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Wristband", exact: true }).click();
    const link = page.locator("#loadWristbandModal");
    await link.getByRole("combobox", { name: "Saved wristband" }).selectOption({ label: wristbandName });
    await link.getByRole("button", { name: "Link numbers", exact: true }).click();
    await expect(link).toBeHidden();
    await sheet.getByRole("button", { name: "Full Sheet", exact: true }).click();
    await sheet.getByRole("button", { name: "Back", exact: true }).click();
    const rows = sheet.locator('#callSheetGrid .callsheet-play[data-category="1st-down"][data-hash="left"]');
    await expect(rows.locator(".cs-wristband-number")).toHaveText(["#11", "#12"]);
    const sheetCalls = await page.evaluate(() => callSheet["1st-down"].left.map((call) => ({
      identity: getStablePlaySourceId(call), mediaId: call.mediaId, play: call.play, variant: call.personnelVariantId || "base",
      number: call.wristbandNumber,
    })));
    expect(sheetCalls).toEqual(sourcePlays.map((call, index) => ({ identity: call.id, mediaId: call.mediaId, play: call.play,
      variant: call.id === trackedCall.id ? variant.id : "base", number: 11 + index })));
  });

  await test.step("keep both call identities and wristband numbers in the print job", async () => {
    await runAction(page, "callsheet", "Print");
    await page.getByRole("combobox", { name: "Pages", exact: true }).selectOption("back");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = dialog(page, "Call Sheet Print Preview");
    const category = preview.locator(".print-category").filter({
      has: page.locator(".print-category-header").filter({ hasText: /^\s*1st Down\s*$/ }),
    });
    const rows = category.locator(".print-play").filter({ hasText: /Workflow Lead|Workflow Counter/ });
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText(firstCall.play);
    await expect(rows.filter({ hasText: firstCall.play }).locator(".print-wristband-number")).toHaveText("#11");
    const printedCall = rows.filter({ hasText: trackedCall.play });
    await expect(printedCall.locator(".print-wristband-number")).toHaveText("#12");
    await expect(printedCall).toContainText(variant.overrides.formation);
    await expect(printedCall).toContainText(variant.overrides.lineCall);
    await page.screenshot({ path: testInfo.outputPath("workflow-call-sheet-preview.png"), animations: "disabled", scale: "css" });

    await page.evaluate(() => {
      window.print = () => {
        const categories = [...document.querySelectorAll("#callSheetPrintContent .print-category")];
        const firstDown = categories.find((category) => category.querySelector(".print-category-header")?.textContent.trim() === "1st Down");
        window.workflowPrintJob = [...firstDown.querySelectorAll(".print-play:not(.print-play--blank)")].map((row) => ({
          call: row.textContent.replace(/\s+/g, " ").trim(), number: row.querySelector(".print-wristband-number")?.textContent,
        }));
        window.dispatchEvent(new Event("afterprint"));
      };
    });
    await preview.getByRole("button", { name: "Print this job", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.workflowPrintJob)).toEqual([
      { call: expect.stringContaining(firstCall.play), number: "#11" },
      { call: expect.stringContaining(trackedCall.play), number: "#12" },
    ]);
    await expect(page.locator("#callSheetPrint")).toBeHidden();
  });

  await test.step("publish the exact saved practice to a separate player session", async () => {
    await goToTab(page, "script");
    await runAction(page, "script", /^Workspace Tools/);
    const practiceCard = page.locator(".saved-script-card").filter({ hasText: practiceName });
    await practiceCard.getByRole("checkbox", { name: "Player login" }).press("Space");
    await expect(practiceCard).toContainText("Published to players");
    const releaseRevision = fixture.release.release.revision;
    const published = fixture.release.scripts.find((entry) => entry.name === practiceName);
    expect(fixture.writes.some((write) => write.expectedTeam === teamId && write.releaseRevision === releaseRevision)).toBe(true);
    expect(published.plays.filter((call) => !call.isSeparator)).toMatchObject([
      { id: firstCall.id, mediaId: firstCall.mediaId, play: firstCall.play, personnel: "11", formation: firstCall.formation },
      { id: trackedCall.id, mediaId: trackedCall.mediaId, play: trackedCall.play, personnel: "21", personnelVariantId: variant.id,
        formation: variant.overrides.formation, lineCall: variant.overrides.lineCall },
    ]);
    expect(published.plays.some((call) => call.wristbandNumber || call.personnelVariants)).toBe(false);

    const audience = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    try {
      const playerPage = await audience.newPage();
      await connectWorkspace(playerPage, fixture, player);
      const daily = playerPage.locator('#playerDashboardHome [data-daily-task="practice"]');
      const check = daily.getByRole("button", { name: "Check practice", exact: true });
      if (await check.isVisible()) await check.click();
      await expect(daily).toContainText(practiceName);
      await daily.getByRole("button", { name: "Open practice", exact: true }).click();
      await expect(playerPage.locator("#playerScriptNowTitle")).toHaveText(practiceName);
      await playerPage.locator("#script").getByRole("button", { name: "Open Swipe View", exact: true }).click();
      const presenter = playerPage.locator("#playPresentationOverlay");
      await expect(presenter.locator("#playPresentationTitle")).toContainText(firstCall.play);
      await playerPage.keyboard.press("ArrowRight");
      await expect(presenter.locator("#playPresentationTitle")).toContainText(trackedCall.play);
      await expect(presenter).toContainText(variant.overrides.formation);
      await expect(presenter.locator("#playPresentationTitle")).toContainText(variant.overrides.lineCall);
      await expect(presenter.getByText("21 pers", { exact: true })).toBeVisible();
      await expect.poll(() => playerPage.evaluate(() => storageManager.get(STORAGE_KEYS.PLAYER_RELEASE_STATE, {}).revision)).toBe(releaseRevision);
      expect(fixture.reads).toContain(releaseRevision);
      await playerPage.screenshot({ path: testInfo.outputPath("workflow-player-release.png"), animations: "disabled", scale: "css" });
    } finally {
      await audience.close();
    }
  });
});
