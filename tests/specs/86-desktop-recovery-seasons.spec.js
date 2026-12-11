const { expect, test } = require("@playwright/test");
const { readFile, mkdir } = require("node:fs/promises");
const { join } = require("node:path");
const { assertNoHorizontalOverflow, dismissFirstUse } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated desktop workspace.");
test.beforeEach(({}, testInfo) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Desktop audit coverage.");
});

const teamId = "desktop-recovery-audit";
const admin = { role: "admin", username: "recovery-audit", d1UserId: "recovery-admin", teamId };
const revision = "a".repeat(64);
const release = "b".repeat(64);
const archiveRevision = "c".repeat(64);
const archiveId = "audit-previous-season";
const archiveName = "Audit Previous Season";
const currentPlay = { id: "audit-power", mediaId: "play:audit-power", play: "Audit Power", type: "Run", formation: "Trips" };
const archivedPlay = { id: "audit-counter", mediaId: "play:audit-counter", play: "Archive Counter", type: "Run", formation: "Wing",
  notes: "<archive note>", keyPlayerName1: "Former Player" };
const settings = (page) => page.getByRole("region", { name: "File upload and settings" });

async function openSettings(page, user = admin) {
  const requests = [];
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.route(/\/workspace\/(?:revision|seasons|season-diagram|season-clip)(?:\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    requests.push({ method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), headers: request.headers() });
    if (request.method() !== "GET") return route.fulfill({ status: 405 });
    if (url.pathname === "/workspace/revision") return route.fulfill({
      headers: { ETag: `"${revision}"`, "X-BC-Workspace-Season": "null", "X-BC-Workspace-Release": release },
      json: { ok: true, revision, seasonId: null, workspace: {
        app: "BCOffense", version: 3, teamName: JSON.stringify("Recovery Audit Team"), playbook: JSON.stringify([currentPlay]),
        teamRoster: JSON.stringify([{ id: "returning", name: "Returning Player" }, { id: "former", name: "Former Player" }]),
      } },
    });
    if (url.pathname === "/workspace/seasons") return route.fulfill({ json: url.searchParams.has("seasonId") ? {
      ok: true, season: { id: archiveId, name: archiveName, workspaceRevision: archiveRevision },
      workspace: { playbook: JSON.stringify([currentPlay, archivedPlay, {}]) },
    } : { ok: true, seasons: [{ id: archiveId, name: archiveName }], nextOffset: null } });
    const ownership = { "X-BC-Archive-Ownership": "unverified" };
    if (url.pathname === "/workspace/season-diagram") return route.fulfill({
      contentType: "image/png", headers: ownership, path: join(__dirname, "../../icons/icon-192.png"),
    });
    if (url.searchParams.has("id")) return route.fulfill({
      contentType: "video/mp4", headers: ownership, path: join(__dirname, "../fixtures/ui-qa-signal.mp4"),
    });
    return route.fulfill({ json: { ok: true, ownershipVerified: false, clips: [{ id: "archive-clip", label: "Archive sideline", receiptPresent: true }] } });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.classList.contains("app-ready"));
  if (user.role === "admin") await expect.poll(() => page.evaluate(() => plays.map((play) => play.id))).toEqual([currentPlay.id]);
  await dismissFirstUse(page);
  await page.locator('[data-action="showUpload"]').filter({ visible: true }).first().click();
  await expect(settings(page)).toBeVisible();
  return requests;
}

async function screenshot(page, name) {
  const directory = process.env.BCOFFENSE_DESKTOP_AUDIT_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), animations: "disabled" });
}

test("returns focus through Recovery Tools and preserves reviewed copies", async ({ page }) => {
  const requests = await openSettings(page);
  await page.evaluate(async () => {
    storageManager.set(STORAGE_KEYS.SCRIPT_DRAFT, {
      name: "Quarantined audit draft", plays: [{ play: "Old audit call" }], savedAt: new Date().toISOString(),
    });
    await storageManager.appendBlockedEditorEvidence("script", {
      name: "Audit evidence", plays: [{ play: "Protected audit call" }], workspace: { version: 1 },
    });
  });
  const launch = settings(page).locator('.team-settings-surface-nav__item[data-action="openCloudSyncModal"]');
  const recovery = page.getByRole("dialog", { name: "Save & Recovery" });
  await launch.click();
  await expect(recovery.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  const cards = await recovery.getByRole("region", { name: "Recovery choices" }).locator(".cloud-sync-flow-card").evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().top));
  expect(cards).toHaveLength(4);
  expect(cards[0]).toBe(cards[1]);
  expect(cards[2]).toBe(cards[3]);
  expect(cards[2]).toBeGreaterThan(cards[0]);
  await assertNoHorizontalOverflow(page);
  await screenshot(page, "save-and-recovery");

  const oldDrafts = recovery.getByRole("button", { name: "Review old drafts" });
  await oldDrafts.click();
  const legacy = page.getByRole("dialog", { name: "Review Legacy Recovery" });
  await expect(legacy.getByText(/Quarantined audit draft/)).toBeVisible();
  await expect(legacy.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(legacy).toBeHidden();
  await expect(oldDrafts).toBeFocused();

  const blocked = recovery.getByRole("button", { name: "Review blocked copies" });
  await blocked.focus();
  await page.keyboard.press("Enter");
  const review = page.getByRole("dialog", { name: "Blocked Editor Review" });
  await expect(review).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(blocked).toBeFocused();
  await page.keyboard.press("Enter");
  await review.getByRole("button", { name: "Practice script" }).click();
  const copy = page.getByRole("dialog", { name: "Download Editor Copy" });
  const [download] = await Promise.all([page.waitForEvent("download"), copy.getByRole("button", { name: "Download review copy" }).click()]);
  expect(JSON.parse(await readFile(await download.path(), "utf8")).editor.plays).toEqual([{ play: "Protected audit call" }]);
  await expect(recovery).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(recovery).toBeHidden();
  await expect(launch).toBeFocused();
  expect(await page.evaluate(async () => ({
    legacyName: storageManager.get(STORAGE_KEYS.SCRIPT_DRAFT).name,
    evidenceCount: (await storageManager.listBlockedEditorEvidence()).length,
    scripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
  }))).toEqual({ legacyName: "Quarantined audit draft", evidenceCount: 1, scripts: [] });
  expect(requests.every(({ method }) => method === "GET")).toBe(true);
});

test("Legacy Recovery discards only the selected draft or the remaining legacy drafts", async ({ page, baseURL }, info) => {
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  const writes = [];
  const startupPosts = new Set(["/media/migrate-legacy-signal-manifests", "/api/telemetry"]);
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) {
      if (!startupPosts.has(url.pathname)) writes.push({ method: request.method(), path: url.pathname });
      return route.fulfill({ status: 405 });
    }
    return route.continue();
  });
  const requests = await openSettings(page);
  const savedAt = new Date().toISOString();
  const drafts = {
    SCRIPT_DRAFT: { savedAt, name: "Quarantined audit script", plays: [{ play: "Old audit call" }, { isSeparator: true }] },
    WRISTBAND_DRAFT: { savedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(), cards: [{ data: [{ play: "Old band call" }, null] }] },
    CALLSHEET_DRAFT: { savedAt, callSheet: { Opening: { left: [{ play: "Old sheet call" }], right: [] } }, settings: { indexCards: [{ id: "old-card" }] } },
    TENDENCIES_DRAFT: { savedAt, play: { formation: "Trips", coverage: "", down: "3" } },
  };
  const savedScripts = [{ id: "keep-saved-audit-script", name: "Keep saved audit script", plays: [currentPlay], savedAt }];
  const evidenceId = await page.evaluate(async ({ drafts, savedScripts }) => {
    for (const [key, value] of Object.entries({ ...drafts, SAVED_SCRIPTS: savedScripts })) {
      if (!storageManager.set(STORAGE_KEYS[key], value, { skipCloudAutoPush: true })) throw new Error(`Could not seed ${key}`);
    }
    const evidence = await storageManager.appendBlockedEditorEvidence("script", {
      name: "Keep blocked audit copy", plays: [{ play: "Protected audit call" }], workspace: { version: 1 },
    });
    return evidence.id;
  }, { drafts, savedScripts });
  const stored = () => page.evaluate(async (keys) => ({
    drafts: Object.fromEntries(keys.map((key) => [key, storageManager.get(STORAGE_KEYS[key], null)])),
    savedScripts: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
    protectedCopies: (await storageManager.listBlockedEditorEvidence()).map(({ id }) => id),
  }), Object.keys(drafts));
  const initial = { drafts, savedScripts, protectedCopies: [evidenceId] };
  expect(await stored()).toEqual(initial);

  const direct = settings(page).getByRole("button", { name: "Review old drafts", exact: true });
  const legacy = page.getByRole("dialog", { name: "Review Legacy Recovery", exact: true });
  const rows = legacy.locator(".cloud-sync-flow-card");
  const close = legacy.getByRole("button", { name: "Close", exact: true });
  const all = legacy.getByRole("button", { name: "Discard all legacy drafts", exact: true });
  const scriptRow = rows.filter({ hasText: "Quarantined audit script" });
  await direct.click();
  await expect(close).toBeFocused();
  await expect(rows.locator("strong")).toHaveText([
    "1 play · Quarantined audit script", "1 play across 1 card", "1 category record · 1 index card", "2 filled fields",
  ]);
  expect(await rows.evaluateAll((cards) => cards.every((card) =>
    card.querySelector("strong").getBoundingClientRect().top > card.querySelector("span").getBoundingClientRect().bottom,
  ))).toBe(true);
  await expect(rows.filter({ hasText: "Wristband" })).toContainText("older than the 24-hour recovery window");
  await page.screenshot({ path: info.outputPath("legacy-drafts-populated.png"), animations: "disabled", scale: "css" });
  await close.press("Enter");
  await expect(legacy).toBeHidden();
  await expect(direct).toBeFocused();
  expect(await stored()).toEqual(initial);

  await direct.press("Enter");
  await scriptRow.getByRole("button", { name: "Discard this draft", exact: true }).press("Enter");
  await expect(scriptRow).toHaveCount(0);
  await expect(rows).toHaveCount(3);
  await expect(close).toBeFocused();
  expect(await stored()).toEqual({ ...initial, drafts: { ...drafts, SCRIPT_DRAFT: null } });
  await page.keyboard.press("Escape");
  await expect(direct).toBeFocused();

  const advanced = settings(page).getByRole("button", { name: "Advanced admin tools", exact: true });
  const recovery = page.getByRole("dialog", { name: "Save & Recovery", exact: true });
  const nested = recovery.getByRole("button", { name: "Review old drafts", exact: true });
  await advanced.click();
  await nested.click();
  await expect(rows).toHaveCount(3);
  await all.click();
  await expect(legacy).toContainText("No legacy recovery drafts are stored on this device.");
  await expect(all).toHaveCount(0);
  await expect(close).toBeFocused();
  await page.screenshot({ path: info.outputPath("legacy-drafts-empty.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(nested).toBeFocused();
  await recovery.getByRole("button", { name: "Close", exact: true }).press("Enter");
  await expect(advanced).toBeFocused();
  const cleared = { ...initial, drafts: Object.fromEntries(Object.keys(drafts).map((key) => [key, null])) };
  expect(await stored()).toEqual(cleared);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).toHaveClass(/app-ready/);
  expect(await stored()).toEqual(cleared);
  expect(writes).toEqual([]);
  expect(requests.every(({ method }) => method === "GET")).toBe(true);

  await page.locator('[data-action="showUpload"]').filter({ visible: true }).first().click();
  await direct.click();
  await expect(legacy).toContainText("Cloud Index Card recovery is temporarily paused.");
});

test("downloads and reopens a season plan against its exact published revision", async ({ page }) => {
  const requests = await openSettings(page);
  const planButton = settings(page).getByRole("button", { name: "Plan without changing data" });
  const reopen = settings(page).getByRole("button", { name: "Reopen saved plan" });
  await planButton.focus();
  await page.keyboard.press("Enter");
  const planner = page.getByRole("dialog", { name: "Plan a new season" });
  await planner.getByLabel("Name for the season being archived").fill(archiveName);
  await planner.getByLabel("New season name").fill("Audit Next Season");
  const players = planner.getByRole("group", { name: "Returning players" });
  await players.getByRole("searchbox").fill("Returning");
  await expect(players.getByRole("checkbox", { name: /Former Player/ })).toHaveCount(0);
  await players.getByRole("checkbox", { name: /Returning Player/ }).check();
  await planner.getByRole("checkbox", { name: /Audit Power/ }).check();
  await planner.getByRole("button", { name: "Review plan" }).click();
  const review = page.getByRole("dialog", { name: "Review season plan" });
  await expect(review).toContainText("1 of 2 roster players");
  await expect(review).toContainText("1 eligible; 0 skipped");
  await screenshot(page, "season-plan-review");
  const [download] = await Promise.all([page.waitForEvent("download"), review.getByRole("button", { name: "Download plan" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^bcoffense-season-plan-.*\.json$/);
  const path = await download.path();
  const plan = JSON.parse(await readFile(path, "utf8"));
  expect(plan).toMatchObject({
    schema: "bcoffense.season-plan/v1",
    transition: { teamId, actorId: admin.d1UserId, expectedSeasonId: null, expectedWorkspaceRevision: revision,
      expectedPlayerReleaseRevision: release, nextSeasonName: "Audit Next Season", selectedPlayerIds: ["returning"] },
    carryover: [{ sourceId: currentPlay.id }], skipped: [],
  });
  await expect(planButton).toBeFocused();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), reopen.click()]);
  await chooser.setFiles({ name: "downloaded-season-plan.json", mimeType: "application/json", buffer: await readFile(path) });
  await expect(planner.getByLabel("New season name")).toHaveValue("Audit Next Season");
  await expect(planner.getByRole("checkbox", { name: /Returning Player/ })).toBeChecked();
  await expect(planner.getByRole("checkbox", { name: /Audit Power/ })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(planner).toBeHidden();
  await expect(reopen).toBeFocused();

  const [incompatible] = await Promise.all([page.waitForEvent("filechooser"), reopen.click()]);
  plan.transition.expectedWorkspaceRevision = archiveRevision;
  await incompatible.setFiles({ name: "stale-plan.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(plan)) });
  await expect(page.locator(".toast")).toContainText("This plan belongs to a different account, season, or published revision");
  await expect(planner).toBeHidden();
  expect(await page.evaluate(() => plays.map((play) => play.id))).toEqual([currentPlay.id]);
  expect(requests.every(({ method }) => method === "GET")).toBe(true);
  expect(requests.some(({ path, headers }) => path === "/workspace/revision" && headers["if-none-match"] === `"${revision}"`)).toBe(true);
});

test("reviews archived plays, diagrams, and videos without importing them", async ({ page }) => {
  const requests = await openSettings(page);
  async function chooseArchive(action, dialogTitle) {
    await settings(page).getByRole("button", { name: action, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: dialogTitle, exact: true });
    await dialog.getByRole("button", { name: archiveName }).click();
    return dialog;
  }

  const archivedPlays = await chooseArchive("Review archived plays", "Archived plays");
  await archivedPlays.getByRole("button", { name: /Archive Counter/ }).click();
  const play = page.getByRole("dialog", { name: "Archived play", exact: true });
  await expect(play).toContainText("Notes: <archive note>");
  await expect(play).toContainText("Read-only review");
  await page.keyboard.press("Escape");
  await expect(archivedPlays).toBeVisible();
  await archivedPlays.getByRole("button", { name: "Cancel", exact: true }).click();

  const diagrams = await chooseArchive("Review archived diagrams", "Archived diagrams");
  await diagrams.getByRole("button", { name: /Archive Counter/ }).click();
  const diagram = page.getByRole("dialog", { name: "Archived diagram review" });
  const img = diagram.getByRole("img", { name: "Archived diagram for review" });
  await expect.poll(() => img.evaluate((element) => element.naturalWidth)).toBe(192);
  await screenshot(page, "archived-diagram-review");
  const [image] = await Promise.all([page.waitForEvent("download"), diagram.getByRole("button", { name: "Download image" }).click()]);
  expect(await readFile(await image.path())).toEqual(await readFile(join(__dirname, "../../icons/icon-192.png")));

  const videos = await chooseArchive("Review archived videos", "Archived videos");
  await videos.getByRole("button", { name: /Archive Counter/ }).click();
  await videos.getByRole("button", { name: /Archive sideline/ }).click();
  const videoReview = page.getByRole("dialog", { name: "Archived video review" });
  const video = videoReview.locator("video[controls]");
  await expect(video).toBeVisible();
  await video.evaluate((element) => { element.muted = true; return element.play(); });
  await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0.1);
  await screenshot(page, "archived-video-review");
  await page.keyboard.press("Escape");

  const preview = await chooseArchive("Preview season import (read-only)", "Preview season import");
  await preview.getByRole("checkbox", { name: "Select all matching" }).check();
  await preview.getByRole("button", { name: "Preview selected plays" }).click();
  await expect(preview).toContainText("1 could be imported; 1 already present, 1 missing identity, 0 invalid.");
  await expect(preview).toContainText("no plays or media were imported");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => plays.map((entry) => entry.id))).toEqual([currentPlay.id]);
  const archiveReads = requests.filter(({ path }) => path !== "/workspace/revision");
  expect(archiveReads.every(({ method, headers }) => method === "GET" && headers["x-bc-expected-team"] === teamId)).toBe(true);
  expect(archiveReads).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: "/workspace/season-diagram", query: { seasonId: archiveId, mediaId: archivedPlay.mediaId } }),
    expect.objectContaining({ path: "/workspace/season-clip", query: { seasonId: archiveId, sig: archivedPlay.mediaId, id: "archive-clip" } }),
  ]));
});

test("downloads a held diagram without retrying it or clearing the device copy", async ({ page, browserName }) => {
  const requests = await openSettings(page);
  const bytes = await readFile(join(__dirname, "../../icons/icon-192.png"));
  const id = await page.evaluate(async ({ teamId, browserName, encoded }) => {
    const image = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const blob = new Blob([image], { type: "image/png" });
    const input = { kind: "diagram", target: "play:audit-held", label: "Audit held diagram", blob,
      originEvidence: { teamId, seasonId: null } };
    if (browserName !== "webkit") {
      const job = await window.mediaUploadOutbox.enqueue(input);
      await window.mediaUploadOutbox.markRetry(job.id, "Audit upload needs review", { terminal: true, generation: job.generation });
      return job.id;
    }
    // The simulated WebKit profile cannot persist fixture Blobs in IndexedDB.
    // Supply the same outbox record so its review and download use real bytes.
    const job = { ...input, id: "audit-held-diagram", generation: 1, state: "blocked", lastError: "Audit upload needs review" };
    window.mediaUploadOutbox.list = async () => [job];
    window.mediaUploadOutbox.get = async (id) => id === job.id ? job : null;
    return job.id;
  }, { teamId, browserName, encoded: bytes.toString("base64") });
  const launch = settings(page).getByRole("button", { name: "Review held media" });
  await launch.click();
  await page.getByRole("dialog", { name: "Review Held Media" }).getByRole("button", { name: /Audit held diagram/ }).click();
  const preview = page.getByRole("dialog", { name: "Diagram needs review" });
  await expect(preview).toContainText("Audit upload needs review");
  await expect(preview).toContainText("Recorded season: Pre-season");
  await expect.poll(() => preview.getByRole("img").evaluate((element) => element.naturalWidth)).toBe(192);
  await expect(preview.getByRole("button", { name: "Try uploading again" })).toBeVisible();
  await screenshot(page, "held-diagram-review");
  const [copy] = await Promise.all([page.waitForEvent("download"), preview.getByRole("button", { name: "Download a copy" }).click()]);
  expect(copy.suggestedFilename()).toMatch(/^bcoffense-held-diagram-.*\.png$/);
  expect(await readFile(await copy.path())).toEqual(bytes);
  expect(await page.evaluate(async (id) => {
    const job = await window.mediaUploadOutbox.get(id, { includeBlob: true });
    return { state: job.state, target: job.target, bytes: job.blob.size };
  }, id)).toEqual({ state: "blocked", target: "play:audit-held", bytes: bytes.length });
  expect(requests.every(({ method }) => method === "GET")).toBe(true);
});
