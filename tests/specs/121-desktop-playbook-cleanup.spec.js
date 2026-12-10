const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const fixture = [
  { id: "clean-rip", mediaId: "clean-media-rip", type: "Run", personnel: "11", formation: "Rip", play: "Audit Power Right" },
  { id: "clean-liz", mediaId: "clean-media-liz", type: "Run", personnel: "11", formation: "Liz", play: "Audit Power Left", respQ: "Read the end" },
  { id: "clean-trips", mediaId: "clean-media-trips", type: "Pass", personnel: "11", formation: "Trips", play: "Audit Mesh", respQ: "Read the hook" },
];
const search = (page) => page.locator("#searchPlay");
const rows = (page) => page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
const dataMenu = (page) => page.getByRole("button", { name: "Open data management menu", exact: true });
const sanitize = (page) => page.locator("#playbookSanitizeOverlay");
const responsibility = (page) => page.getByRole("dialog", { name: "Clean up Responsibilities", exact: true });
const storedPlays = (page) => page.evaluate(() => storageManager.getPlaybook());

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop Playbook fixture.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async (records) => {
    plays = records;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed Cleanup Playbook.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, fixture);
  await goToTab(page, "playbook");
});

async function openCleanup(page, label, overlay) {
  await dataMenu(page).press("Enter");
  await page.getByRole("menuitem", { name: label, exact: true }).press("Enter");
  await expect(overlay).toBeVisible();
}

async function filterToRight(page) {
  await search(page).fill("Audit Power Right");
  await expect(rows(page)).toHaveText(["Audit Power Right"]);
}

async function expectHeaderClose(dialog) {
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeFocused();
  const bounds = await close.boundingBox();
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
}

test("Full field Cleanup opens an excluded play without changing the filtered workset", async ({ page }, info) => {
  await filterToRight(page);
  const dialog = sanitize(page);
  await openCleanup(page, "Cleanup Data", dialog);
  await dialog.locator("#playbookSanitizeField").selectOption("notes");
  await expect(dialog.locator(".pb-sanitize-row")).toHaveCount(3);
  const excluded = dialog.getByRole("button", { name: /Open full play editor for .*Audit Power Left/ });
  await excluded.press("Enter");
  const editor = page.getByRole("dialog", { name: "Edit Play", exact: true });
  await expect(editor.locator("#pe-play")).toHaveValue("Audit Power Left");
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
  await expect(excluded).toBeFocused();
  await dialog.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(dataMenu(page)).toBeFocused();
  await expect(search(page)).toHaveValue("Audit Power Right");
  await expect(rows(page)).toHaveText(["Audit Power Right"]);
  expect(await storedPlays(page)).toEqual(fixture);
  await openCleanup(page, "Cleanup Filtered", dialog);
  await expect(dialog.locator(".pb-sanitize-row")).toHaveCount(1);
  await expect(dialog.locator(".pb-sanitize-row")).toContainText("Audit Power Right");
  await expect(page.locator(".toast")).toHaveText("Cleaning up 1 filtered play");
  await page.screenshot({ path: info.outputPath("field-filtered-count.png"), animations: "disabled", scale: "css" });
  await dialog.locator("#pbSanitizeInput-0").fill("Reviewed by desktop QA");
  await dialog.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(dialog).toBeHidden();
  expect(await storedPlays(page)).toEqual([{ ...fixture[0], notes: "Reviewed by desktop QA" }, ...fixture.slice(1)]);
});

test("Responsibilities retains zero-result scope until All plays is selected", async ({ page }) => {
  await search(page).fill("No audit plays match");
  await expect(rows(page)).toHaveCount(0);
  const dialog = responsibility(page);
  await openCleanup(page, "Clean up Responsibilities", dialog);
  await expectHeaderClose(dialog);
  const scope = dialog.getByRole("combobox", { name: "Scope" });
  await expect(scope).toHaveValue("filtered");
  await expect(dialog).toContainText("No plays in this scope.");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await scope.selectOption("all");
  await expect(dialog).toContainText("Play 1 of 3");
  await scope.selectOption("filtered");
  await expect(dialog).toContainText("No plays in this scope.");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(dataMenu(page)).toBeFocused();
  expect(await storedPlays(page)).toEqual(fixture);
});

test("Responsibilities identifies the only blank play, previews inheritance, and saves only the approved draft", async ({ page }, info) => {
  await filterToRight(page);
  const dialog = responsibility(page);
  const open = () => openCleanup(page, "Clean up Responsibilities", dialog);
  await open();
  await expect(dialog).toContainText("Play 1 of 1");
  const scope = dialog.getByRole("combobox", { name: "Scope" });
  await scope.selectOption("all");
  await expect(dialog).toContainText("Play 1 of 3");
  await dialog.getByRole("button", { name: "Next unfilled", exact: true }).press("Enter");
  const toast = page.locator(".toast");
  await expect(toast).toHaveText("This is the only unfilled play in this scope.");
  await expect(dialog.locator(".rc-call")).toContainText("Audit Power Right");
  await scope.selectOption("filtered");
  await expect(dialog).toContainText("Play 1 of 1");
  const qb = dialog.locator('[data-rc-pos="respQ"]');
  const inherit = async () => {
    await dialog.getByRole("button", { name: "Inherit rules from another play" }).press("Enter");
    await dialog.locator("#rcInheritSearch").fill("Audit Power Left");
    await dialog.getByRole("button", { name: /Audit Power Left/ }).press("Enter");
    await expect(qb).toHaveValue("Read the end");
    await expect(dialog).toContainText("Unsaved changes");
  };
  await inherit();
  expect(await storedPlays(page)).toEqual(fixture);
  await page.screenshot({ path: info.outputPath("responsibilities-inheritance.png"), animations: "disabled", scale: "css" });
  await page.evaluate(() => {
    window.cleanupOriginalSave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  await scope.selectOption("all");
  await expect(toast).toContainText("Could not confirm responsibilities were saved. Please try again.");
  await expect(scope).toHaveValue("filtered");
  await expect(dialog).toContainText("Play 1 of 1");
  await expect(qb).toHaveValue("Read the end");
  await page.evaluate(() => { storageManager.setPlaybook = window.cleanupOriginalSave; });
  await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
  const confirm = page.getByRole("dialog", { name: "Unsaved responsibilities", exact: true });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(qb).toHaveValue("Read the end");
  await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
  await confirm.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await storedPlays(page)).toEqual(fixture);
  await open();
  await expect(qb).toHaveValue("");
  await inherit();
  await dialog.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(dialog).toContainText("All changes saved");
  expect(await storedPlays(page)).toEqual([{ ...fixture[0], respQ: "Read the end" }, ...fixture.slice(1)]);
  await dialog.getByRole("button", { name: "Next unfilled", exact: true }).press("Enter");
  await expect(toast).toHaveText("Every play in this scope has responsibilities.");
});

test("Category Cleanup previews the current workset and applies metadata to the single visible play", async ({ page }, info) => {
  await filterToRight(page);
  const dialog = page.getByRole("dialog", { name: "Cleanup by Call Sheet Category" });
  const open = () => openCleanup(page, "Cleanup by Category", dialog);
  const close = () => dialog.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await open();
  await expectHeaderClose(dialog);
  await dialog.locator("#catCleanupSelect").selectOption("2nd-medium");
  await expect(dialog.locator("#catCleanupSummary")).toContainText("Filtered: 0/1 match · showing 1");
  await expect(dialog.locator("#catCleanupList")).toContainText("Audit Power Right");
  await close();
  await expect(dialog).toBeHidden();
  expect(await storedPlays(page)).toEqual(fixture);
  await open();
  await dialog.getByRole("button", { name: /Check all visible/ }).first().press("Enter");
  await expect(dialog.locator("#catCleanupSummary")).toContainText("Filtered: 1/1 match · showing 1");
  await page.screenshot({ path: info.outputPath("category-filtered-count.png"), animations: "disabled", scale: "css" });
  await close();
  const stored = await storedPlays(page);
  expect(stored[0]).toMatchObject({ ...fixture[0], preferredDown: "2", preferredDistance: "Medium" });
  expect(stored.slice(1)).toEqual(fixture.slice(1));
});

test("Relationship Cleanup scopes the review and persists only the two reciprocal links after cancel", async ({ page }, info) => {
  await filterToRight(page);
  const dialog = sanitize(page);
  await openCleanup(page, "Cleanup Opposite & Same As", dialog);
  await expect(dialog.locator("#playbookSanitizeField")).toHaveValue("relatedPlays");
  await expect(dialog.locator(".pb-sanitize-rel-row")).toHaveCount(3);
  await dialog.locator("#playbookSanitizeFilteredToggle").check();
  await expect(dialog.locator(".pb-sanitize-rel-row")).toHaveCount(1);
  const find = dialog.getByRole("button", { name: /Find or create opposite/ });
  await find.press("Enter");
  const picker = page.locator("#playRelationPickerOverlay");
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(find).toBeFocused();
  expect(await storedPlays(page)).toEqual(fixture);
  await find.press("Enter");
  await picker.locator("#playRelationSearch").fill("Audit Power Left");
  await picker.locator(".pb-rel-result").filter({ hasText: "Audit Power Left" }).click();
  await expect(picker).toBeHidden();
  await expect(dialog.locator(".pb-sanitize-rel-row")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("relationship-filtered-result.png"), animations: "disabled", scale: "css" });
  const stored = await storedPlays(page);
  expect(stored.map((play) => play.oppositeId || "")).toEqual([fixture[1].id, fixture[0].id, ""]);
  expect(stored[2]).toEqual(fixture[2]);
});

test("Media Cleanup scopes preview and bulk approval, then attaches the one reviewed diagram", async ({ page }, info) => {
  await filterToRight(page);
  await page.route("**/clips/sigs?readiness=1", (route) => route.fulfill({ json: { ok: true, sigs: [] } }));
  await page.route("**/videos/manifest", (route) => route.fulfill({ json: { ok: true, mediaIds: [] } }));
  await page.evaluate(() => {
    window.cleanupMediaWrites = [];
    mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "test-team", seasonId: "test-season" });
    mediaUploadOutbox.captureDiagramContextEvidence = () => ({
      originEvidence: mediaUploadOutbox.captureOriginEvidence(), workspaceRevisionEvidence: null,
    });
    playImages.ready = async () => {};
    playImages.checkRemoteForPlays = async () => {};
    playImages.getCachedRemoteManifestForPlay = () => ({ status: "unpublished", published: false });
    playImages.checkRemoteForPlay = async () => ({ status: "unpublished", published: false });
    playImages.hasDisplayForPlayFast = () => false;
    playImages.compress = async (file) => file;
    playImages.set = async (mediaId) => { window.cleanupMediaWrites.push(mediaId); return true; };
    playImages.pushRemote = async () => ({ ok: true, queued: true });
  });
  const dialog = page.getByRole("dialog", { name: "Media Cleanup", exact: true });
  await openCleanup(page, "Media Cleanup", dialog);
  await expect(dialog.locator("#pbMediaStatus")).toContainText("Availability checked");
  await expect(dialog.locator(".pb-media-coverage-row")).toHaveCount(3);
  await dialog.getByRole("checkbox", { name: "Only filtered plays" }).check();
  await expect(dialog.locator(".pb-media-coverage-row")).toHaveCount(1);
  await expect(dialog.locator(".pb-media-coverage-row")).toContainText("Audit Power Right");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8WQAAAAASUVORK5CYII=", "base64");
  await dialog.locator("#pbMediaFiles").setInputFiles(["Rip Audit Power Right", "Liz Audit Power Left"].map((name) => ({
    name: `${name}.png`, mimeType: "image/png", buffer: Buffer.concat([png, Buffer.from(name)]),
  })));
  await expect(dialog.getByRole("button", { name: "Show play coverage (1 play)", exact: true })).toBeVisible();
  await dialog.locator("#pbMediaApproveExact").click();
  await expect(dialog.locator("#pbMediaSummary")).toContainText("2 files · 1 approved");
  await expect(dialog.locator(".pb-media-match input").first()).toBeChecked();
  await expect(dialog.locator(".pb-media-match input").last()).not.toBeChecked();
  await page.screenshot({ path: info.outputPath("media-filtered-approval.png"), animations: "disabled", scale: "css" });
  await dialog.locator("#pbMediaApply").press("Enter");
  const confirm = page.getByRole("dialog", { name: "Attach batch", exact: true });
  await expect(confirm).toContainText("Attach 1 reviewed image?");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(confirm).toBeHidden();
  expect(await page.evaluate(() => window.cleanupMediaWrites)).toEqual([]);
  await dialog.locator("#pbMediaApply").press("Enter");
  await confirm.locator('[id^="modalConfirmBtn"]').click();
  await expect(dialog.locator("#pbMediaStatus")).toContainText("Batch finished");
  expect(await page.evaluate(() => window.cleanupMediaWrites)).toEqual([fixture[0].mediaId]);
});
