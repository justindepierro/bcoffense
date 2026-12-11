const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ baseURL, page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop archive inventory.");
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  await page.route("**/*", (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== origin) return route.abort();
    if (!["GET", "HEAD"].includes(request.method())) return route.fulfill({ status: 405 });
    return route.continue();
  });
});

const teamId = "desktop-archive-recovery-fixture";
const revision = "a".repeat(64);
const image = readFileSync(join(__dirname, "../../icons/icon-192.png"));
const checksum = createHash("sha256").update(image).digest("hex");
const otherImage = readFileSync(join(__dirname, "../../icons/icon-512.png"));
const otherChecksum = createHash("sha256").update(otherImage).digest("hex");
const sharedKey = "images/archive-shared";
const power = { id: "archive-power", mediaId: "play:archive-power", play: "Archive Power", type: "Run", formation: "Trips" };
const mesh = { id: "archive-mesh", mediaId: "play:archive-mesh", play: "Archive Mesh", type: "Pass", formation: "Doubles" };
const drive = { id: "archive-drive", mediaId: "play:archive-drive", play: "Archive Drive", legacyDiagramSourceKey: sharedKey };
const plays = [
  power,
  mesh,
  { id: "archive-counter", mediaId: "play:archive-counter", play: "Archive Counter", legacyDiagramSourceKey: sharedKey },
  drive,
];
const newestPower = "media/plays/archive-power";
const olderPower = "images/archive-power";
const exactMesh = "images/archive-mesh";
const unmatched = "images/unmatched archive + older";
const archives = [
  [olderPower, "2026-01-01"],
  [newestPower, "2026-06-01"],
  [exactMesh, "2026-05-01"],
  [sharedKey, "2026-04-01"],
  [unmatched, "2026-03-01"],
].map(([key, uploadedAt]) => ({
  key, sourceKey: key, uploadedAt,
  kind: key.startsWith("media/") ? "legacy-canonical-key" : "legacy-signature",
}));

const report = (page) => page.getByRole("dialog", { name: "Media Inventory", exact: true });
const wizard = (page) => page.getByRole("dialog", { name: "Recover Archived Diagrams", exact: true });
const launcher = (page) => page.getByRole("button", { name: "Open analytics reports menu", exact: true });
const exactLauncher = (page, count) => report(page).getByRole("button", { name: new RegExp(`^Review ${count} exact match`) });
const archivedCard = (page, key) => wizard(page).getByRole("article").filter({ has: page.getByText(key, { exact: true }) });
const check = (page, key) => archivedCard(page, key).getByRole("checkbox", { name: "Recover this diagram" });
const search = (page, key) => archivedCard(page, key).getByRole("searchbox", { name: "Search plays for this archived diagram" });
const target = (page, key) => archivedCard(page, key).getByRole("combobox", { name: "Target play for this archived diagram" });
const resultOption = (page, key, name) => archivedCard(page, key).getByRole("listbox", { name: "Play search results" }).getByRole("option", { name, exact: true });
const patch = (page, name) => wizard(page).getByRole("button", { name, exact: true });
const reportCount = (page, label) => report(page).locator(".pb-health-card").filter({ has: page.getByText(label, { exact: true }) }).locator("strong");

async function openFixture(page, {
  role = "admin",
  objects = archives,
  imageForSource = () => ({ bytes: image, checksum }),
  mapping = { sourceKey: exactMesh, mediaId: mesh.mediaId },
} = {}) {
  const state = { inventoryReads: 0, checksumReads: [], writes: [], receipts: [], canonical: [] };
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true,
    user: { role, username: role, d1UserId: `fixture-${role}`, teamId },
  } }));
  await page.route("**/workspace/revision", (route) => route.fulfill({
    headers: { ETag: `"${revision}"`, "X-BC-Workspace-Season": encodeURIComponent("null") },
    json: {
      ok: true, revision, seasonId: null,
      workspace: { app: "BCOffense", version: 3, playbook: JSON.stringify(plays) },
    },
  }));
  await page.route("**/media/player-readiness", (route) => route.fulfill({ json: {
    ok: true, teamId, seasonId: null, revision, scripts: [], signals: [], mediaIds: [], quizSourceSettings: {},
  } }));
  await page.route("**/media/inventory", (route) => {
    state.inventoryReads += 1;
    return route.fulfill({ json: { ok: true, diagrams: {
      counts: { total: objects.length + state.canonical.length, canonical: state.canonical.length },
      objects: [...objects, ...state.canonical],
    } } });
  });
  await page.route("**/images/legacy-preview?*", (route) => {
    const request = route.request();
    const sourceKey = new URL(request.url()).searchParams.get("sourceKey");
    if (!objects.some((entry) => entry.key === sourceKey)) return route.fulfill({ status: 404 });
    if (request.resourceType() === "fetch") state.checksumReads.push(sourceKey);
    const source = imageForSource(sourceKey);
    return route.fulfill({ contentType: "image/png", body: source.bytes, headers: { "X-BC-Legacy-Checksum": source.checksum } });
  });
  await page.route("**/images/migrate-legacy", (route) => {
    const body = route.request().postDataJSON();
    state.writes.push(body);
    const results = body.items.map(({ sourceKey, mediaId, expectedLegacyChecksum }) => {
      if (sourceKey !== mapping.sourceKey || mediaId !== mapping.mediaId || expectedLegacyChecksum !== imageForSource(sourceKey).checksum) {
        return { sourceKey, mediaId, status: "invalid" };
      }
      state.canonical.push({ key: `media/teams/${teamId}/plays/${mediaId}/diagram/v1`, kind: "canonical", mediaId });
      return { sourceKey, mediaId, status: "migrated" };
    });
    const receipt = { ok: true, results, counts: { migrated: results.filter((item) => item.status === "migrated").length } };
    state.receipts.push(receipt);
    return route.fulfill({ json: receipt });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.classList.contains("app-ready"));
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await expect(page.locator("#playbookTable tbody .play-cell strong").getByText(power.play, { exact: true })).toBeVisible();
  return state;
}

async function openInventory(page, { keyboard = true } = {}) {
  const entry = page.getByRole("menuitem", { name: "Media Inventory", exact: true });
  if (keyboard) {
    await launcher(page).press("Enter");
    await entry.press("Enter");
  } else {
    await launcher(page).click();
    await entry.click();
  }
  await expect(report(page).getByRole("heading", { name: "Legacy Diagram Recovery", exact: true })).toBeVisible();
}

test("archive recovery reviews by exact source, cancels safely, and confirms only the chosen mapping", async ({ page }, info) => {
  const state = await openFixture(page);
  await openInventory(page, { keyboard: false });
  await expect(reportCount(page, "Newest exact matches")).toHaveText("2");
  await expect(reportCount(page, "Needs review")).toHaveText("2");
  await expect(reportCount(page, "Archived unmatched")).toHaveText("1");
  await page.screenshot({ path: info.outputPath("archive-inventory.png"), animations: "disabled", scale: "css" });

  await exactLauncher(page, 2).press("Enter");
  await expect(check(page, newestPower)).toBeChecked();
  await expect(check(page, exactMesh)).toBeChecked();
  for (const sourceKey of [olderPower, sharedKey, unmatched]) {
    await expect(check(page, sourceKey)).not.toBeChecked();
  }
  const meshPreview = archivedCard(page, exactMesh).getByRole("img", { name: "Archived diagram preview" });
  await expect.poll(() => meshPreview.evaluate((element) => element.naturalWidth)).toBe(192);
  const clear = patch(page, "Clear selection");
  await clear.press("Enter");
  await expect(check(page, exactMesh)).not.toBeChecked();
  await expect.soft(clear).toBeFocused({ timeout: 1200 });
  const selectExact = patch(page, "Select exact suggestions");
  await selectExact.press("Enter");
  await expect(check(page, exactMesh)).toBeChecked();
  await expect.soft(selectExact).toBeFocused({ timeout: 1200 });
  await check(page, newestPower).press("Space");
  await expect.soft(check(page, newestPower)).toBeFocused({ timeout: 1200 });
  const recover = patch(page, "Recover 1 confirmed diagram");
  await recover.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Recover Diagrams", exact: true });
  await expect(confirm).toContainText("Recover 1 confirmed diagram?");
  await page.screenshot({ path: info.outputPath("archive-confirm-canceled.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(recover).toBeFocused();
  await expect(check(page, exactMesh)).toBeChecked();
  await expect(check(page, newestPower)).not.toBeChecked();
  expect(state.checksumReads).toEqual([]);
  expect(state.writes).toEqual([]);

  await recover.press("Enter");
  await confirm.getByRole("button", { name: "Recover", exact: true }).press("Enter");
  const expectedMapping = { sourceKey: exactMesh, mediaId: mesh.mediaId, expectedLegacyChecksum: checksum };
  await expect(page.locator(".toast").getByText("1 diagram recovered.", { exact: true })).toBeVisible();
  await expect.poll(() => state.writes).toEqual([{ items: [expectedMapping] }]);
  expect(state.checksumReads).toEqual([exactMesh]);
  expect(state.receipts).toEqual([{ ok: true, results: [{ sourceKey: exactMesh, mediaId: mesh.mediaId, status: "migrated" }], counts: { migrated: 1 } }]);
  await expect(check(page, exactMesh)).not.toBeChecked();
  await expect(check(page, newestPower)).toBeChecked();
  await expect(check(page, olderPower)).not.toBeChecked();
  await expect(check(page, sharedKey)).not.toBeChecked();
  await page.screenshot({ path: info.outputPath("archive-recovered-scope.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect.soft(wizard(page)).toBeHidden({ timeout: 1500 });
  await expect.soft(launcher(page)).toBeFocused({ timeout: 1500 });
  expect(state.inventoryReads).toBe(2);
  await writeFile(info.outputPath("archive-receipt.json"), JSON.stringify(state, null, 2) + "\n");
});

test("a full coach sees archived matches without the admin recovery launchers", async ({ page }, info) => {
  const state = await openFixture(page, { role: "coach" });
  await openInventory(page);
  await expect(reportCount(page, "Newest exact matches")).toHaveText("2");
  await expect(exactLauncher(page, 2)).toHaveCount(0);
  await expect(report(page).getByRole("button", { name: "Recover archived diagrams", exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("coach-archive-report.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect.soft(report(page)).toBeHidden({ timeout: 1500 });
  await expect.soft(launcher(page)).toBeFocused({ timeout: 1500 });
  expect(state.writes).toEqual([]);
});

const duplicateAnalysis = {
  ok: true,
  counts: { uniqueGroups: 2 },
  canonicalDiagrams: [{ mediaId: mesh.mediaId, checksum }],
  groups: [
    { checksum, sources: [exactMesh, sharedKey].map((sourceKey) => ({ sourceKey })), canonicalMediaIds: [mesh.mediaId] },
    { checksum: otherChecksum, sources: [newestPower, olderPower].map((sourceKey) => ({ sourceKey })), canonicalMediaIds: [] },
  ],
};

test("duplicate analysis preserves blocked rows and recovers only the manual target", async ({ page }, info) => {
  const mapping = { sourceKey: newestPower, mediaId: drive.mediaId };
  const state = await openFixture(page, {
    objects: archives.filter(({ key }) => key !== unmatched),
    imageForSource: (key) => [newestPower, olderPower].includes(key)
      ? { bytes: otherImage, checksum: otherChecksum }
      : { bytes: image, checksum },
    mapping,
  });
  const firstResponse = Promise.withResolvers();
  let analysisReads = 0;
  await page.route("**/images/legacy-duplicate-groups", async (route) => {
    analysisReads += 1;
    if (analysisReads === 1) {
      await firstResponse.promise;
      return route.fulfill({ status: 503, json: { ok: false, error: "Archive analysis is temporarily unavailable." } });
    }
    return route.fulfill({ json: duplicateAnalysis });
  });
  await openInventory(page);
  await exactLauncher(page, 2).press("Enter");
  const analyze = patch(page, "Analyze duplicate archived images");
  await analyze.press("Enter");
  try {
    await expect(patch(page, "Analyzing archived bytes…")).toBeDisabled();
    await expect(patch(page, "Recover 2 confirmed diagrams")).toBeDisabled();
    await expect(check(page, newestPower)).toBeChecked();
    await expect(check(page, exactMesh)).toBeChecked();
    await expect.poll(() => analysisReads).toBe(1);
    expect(state.checksumReads).toEqual([]);
    expect(state.writes).toEqual([]);
    await page.screenshot({ path: info.outputPath("analysis-pending.png"), animations: "disabled", scale: "css" });
  } finally {
    firstResponse.resolve();
  }
  await expect(wizard(page).getByRole("alert")).toHaveText("Archive analysis is temporarily unavailable.");
  await expect(analyze).toBeEnabled();
  await expect(analyze).toBeFocused();
  await expect(check(page, newestPower)).toBeChecked();
  await expect(check(page, exactMesh)).toBeChecked();
  await analyze.press("Enter");
  const show = patch(page, "Show 2 verified / duplicate copies");
  await expect(show).toBeVisible();
  await expect(show).toBeFocused();
  await expect(wizard(page).getByRole("alert")).toHaveCount(0);
  await expect(archivedCard(page, sharedKey)).toContainText("Cross-play checksum conflict");
  await expect(archivedCard(page, sharedKey)).toContainText("Doubles Archive Mesh");
  await expect(check(page, sharedKey)).toBeDisabled();
  await expect(target(page, sharedKey)).toBeDisabled();
  await expect(search(page, sharedKey)).toBeDisabled();
  await expect(patch(page, "Recover 1 confirmed diagram")).toBeEnabled();
  await expect(archivedCard(page, exactMesh)).toHaveCount(0);
  await expect(archivedCard(page, olderPower)).toHaveCount(0);
  const summary = wizard(page).locator(".pb-recovery-summary");
  const summaryRows = () => summary.locator(".pb-health-card").evaluateAll((cards) =>
    new Set(cards.map((card) => card.getBoundingClientRect().top)).size);
  await expect(summary.locator(".pb-health-card")).toHaveCount(4);
  expect(await summaryRows()).toBe(1);
  await expect(target(page, newestPower)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("analysis-reviewed.png"), animations: "disabled", scale: "css" });
  await page.setViewportSize({ width: 720, height: 900 });
  await expect.poll(summaryRows).toBe(2);
  const overflow = await wizard(page).locator(".pb-health-body").evaluate((body) => body.scrollWidth - body.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("analysis-compact.png"), animations: "disabled", scale: "css" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await show.press("Enter");
  await expect(patch(page, "Hide verified / duplicate copies")).toBeFocused();
  await expect(archivedCard(page, exactMesh)).toContainText("Verified correct target: Doubles Archive Mesh");
  await expect(archivedCard(page, olderPower)).toContainText("Duplicate archive copy");
  for (const key of [exactMesh, olderPower]) {
    await expect(check(page, key)).toBeDisabled();
    await expect(target(page, key)).toBeDisabled();
    await expect(search(page, key)).toBeDisabled();
  }
  await patch(page, "Hide verified / duplicate copies").press("Enter");
  await expect(show).toBeFocused();
  await expect(archivedCard(page, exactMesh)).toHaveCount(0);
  await expect(archivedCard(page, olderPower)).toHaveCount(0);

  await target(page, newestPower).selectOption(drive.mediaId);
  await expect(target(page, newestPower)).toHaveValue(drive.mediaId);
  await expect(target(page, newestPower)).toBeFocused();
  await expect(check(page, newestPower)).toBeChecked();
  await target(page, newestPower).selectOption("");
  await expect(check(page, newestPower)).not.toBeChecked();
  await search(page, newestPower).fill("archve drive");
  await expect(search(page, newestPower)).toBeFocused();
  await expect(archivedCard(page, newestPower).getByText("1 fuzzy match · all results shown")).toBeVisible();
  await resultOption(page, newestPower, "Archive Drive").press("Enter");
  await expect(target(page, newestPower)).toHaveValue(drive.mediaId);
  await expect(target(page, newestPower)).toBeFocused();
  await expect(check(page, newestPower)).toBeChecked();
  const recover = patch(page, "Recover 1 confirmed diagram");
  const confirm = page.getByRole("dialog", { name: "Recover Diagrams", exact: true });
  await recover.press("Enter");
  await confirm.getByRole("button", { name: "Review", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(recover).toBeFocused();
  expect(state.checksumReads).toEqual([]);
  expect(state.writes).toEqual([]);
  await recover.press("Enter");
  await confirm.getByRole("button", { name: "Recover", exact: true }).press("Enter");
  await expect.poll(() => state.writes).toEqual([{ items: [{ ...mapping, expectedLegacyChecksum: otherChecksum }] }]);
  expect(state.checksumReads).toEqual([newestPower]);
  expect(state.receipts).toEqual([{ ok: true, results: [{ ...mapping, status: "migrated" }], counts: { migrated: 1 } }]);
  await expect(page.locator(".toast").getByText("1 diagram recovered.", { exact: true })).toBeVisible();
  expect(analysisReads).toBe(2);
  await writeFile(info.outputPath("manual-recovery-receipt.json"), JSON.stringify({ analysisReads, ...state }, null, 2) + "\n");
});

test("an older duplicate analysis leaves a reopened wizard's mapping alone", async ({ page }) => {
  const state = await openFixture(page);
  const releaseAnalysis = Promise.withResolvers();
  let analysisReads = 0;
  await page.route("**/images/legacy-duplicate-groups", async (route) => {
    analysisReads += 1;
    await releaseAnalysis.promise;
    return route.fulfill({ json: duplicateAnalysis });
  });
  try {
    await openInventory(page);
    await exactLauncher(page, 2).press("Enter");
    const analyze = patch(page, "Analyze duplicate archived images");
    await analyze.press("Enter");
    await expect.poll(() => analysisReads).toBe(1);
    await patch(page, "Done").press("Enter");
    await openInventory(page);
    await exactLauncher(page, 2).press("Enter");
    await target(page, newestPower).selectOption(drive.mediaId);
    const previousResponse = page.waitForResponse("**/images/legacy-duplicate-groups");
    releaseAnalysis.resolve();
    await (await previousResponse).finished();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    await expect(analyze).toBeEnabled();
    await expect(check(page, exactMesh)).toBeChecked();
    await expect(target(page, newestPower)).toHaveValue(drive.mediaId);
    await expect(target(page, newestPower)).toBeFocused();
    await expect(patch(page, "Recover 2 confirmed diagrams")).toBeEnabled();
    expect(state.checksumReads).toEqual([]);
    expect(state.writes).toEqual([]);
  } finally {
    releaseAnalysis.resolve();
  }
});
