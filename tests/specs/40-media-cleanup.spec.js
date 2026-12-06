const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8WQAAAAASUVORK5CYII=", "base64");
const imageFile = (name) => ({ name, mimeType: "image/png", buffer: PNG });

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses isolated media fixtures.");
  await login(page, { role: "coach", username: "coach", password: "password" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.route("**/clips/sigs?readiness=1", (route) =>
    route.fulfill({ json: { ok: true, sigs: ["media-clip"] } }));
  await page.route("**/videos/manifest", (route) =>
    route.fulfill({ json: { ok: true, mediaIds: ["media-tutorial"] } }));
  await page.evaluate(async () => {
    plays = [
      { id: "mc-rip", mediaId: "media-rip", formation: "Rip", play: "Halo" },
      { id: "mc-liz", mediaId: "media-clip", formation: "Liz", play: "Halo" },
      { id: "mc-open", mediaId: "media-tutorial", formation: "Open", play: "Droid" },
      { id: "mc-unknown", mediaId: "media-unknown", formation: "Closed", play: "Apple" },
    ];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture could not be saved.");
    filteredPlays = plays.slice();
    invalidateFilterCache();
    filterPlays();
    window.mediaCleanupSaved = [];
    window.mediaCleanupUploaded = [];
    window.mediaCleanupPresent = new Set(["mc-liz"]);
    mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "test-team", seasonId: "test-season" });
    mediaUploadOutbox.captureDiagramContextEvidence = () => ({
      originEvidence: mediaUploadOutbox.captureOriginEvidence(), workspaceRevisionEvidence: null,
    });
    playImages.ready = async () => {};
    playImages.checkRemoteForPlays = async () => {};
    playImages.getCachedRemoteManifestForPlay = (play) =>
      play.id === "mc-unknown" ? { status: "error" } : { status: "unpublished", published: false };
    playImages.hasDisplayForPlayFast = (play) => window.mediaCleanupPresent.has(play.id);
    playImages.checkRemoteForPlay = async (play) =>
      play.id === "mc-unknown" ? { status: "error" } : { status: "unpublished", published: false };
    playImages.compress = async (file) => file;
    playImages.set = async (sig) => { window.mediaCleanupSaved.push(sig); return true; };
    playImages.pushRemote = async (play) => {
      window.mediaCleanupUploaded.push(play.id);
      window.mediaCleanupPresent.add(play.id);
      return { ok: true, queued: true };
    };
  });
  if (await page.locator("#pbActionSheetToggle").isVisible()) {
    await page.locator("#pbActionSheetToggle").click();
    await page.locator('#pbActionSheet [data-action="openPlaybookMediaCleanup"]').click();
  } else {
    await page.getByRole("button", { name: "Open data management menu" }).click();
    await page.locator('.tool-menu [data-action="openPlaybookMediaCleanup"]').click();
  }
  await expect(page.locator("#pbMediaStatus")).toContainText("Availability checked");
});

test("media coverage distinguishes missing, existing, unknown, clips and tutorials", async ({ page }) => {
  if (page.viewportSize().width >= 1000) {
    expect((await page.locator(".pb-media-modal").boundingBox()).width).toBeGreaterThan(700);
  }
  await page.locator("#pbMediaImageFilter").selectOption("missing");
  await expect(page.locator(".pb-media-coverage-row")).toHaveCount(2);
  await page.locator("#pbMediaImageFilter").selectOption("unknown");
  await expect(page.locator(".pb-media-coverage-row")).toHaveCount(1);
  await expect(page.locator(".pb-media-coverage-row")).toContainText("Closed Apple");
  await page.locator("#pbMediaImageFilter").selectOption("all");
  await page.locator("#pbMediaVideoFilter").selectOption("has");
  await expect(page.locator(".pb-media-coverage-row")).toHaveCount(2);
  await expect(page.locator("#pbMediaCoverage")).toContainText("Open Droid");
  await expect(page.locator("#pbMediaCoverage")).toContainText("Liz Halo");
  await page.route("**/videos/manifest", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
  await page.getByRole("button", { name: "Refresh availability" }).click();
  await expect(page.locator("#pbMediaStatus")).toContainText("Unknown does not mean missing");
  await page.locator("#pbMediaVideoFilter").selectOption("missing");
  await expect(page.locator(".pb-media-coverage-row")).toHaveCount(0);
});

test("filename matching ignores separators and keeps ambiguous names for review", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([
    imageFile("RIP-HALO.png"), imageFile("open_droid.png"), imageFile("unmatched.png"),
  ]);
  await expect(page.locator(".pb-media-match select").nth(0)).toHaveValue("mc-rip");
  await expect(page.locator(".pb-media-match select").nth(1)).toHaveValue("mc-open");
  await expect(page.locator(".pb-media-match select").nth(2)).toHaveValue("");
  await expect(page.locator(".pb-media-match input:checked")).toHaveCount(0);
  const ambiguous = await page.evaluate(() => _pbMediaRankFile("RIP_HALO.png", [
    { id: "one", formation: "Rip", play: "Halo" },
    { id: "two", formation: "Rip", play: "Halo" },
  ]).filter((match) => match.exact).length);
  expect(ambiguous).toBe(2);
});

test("approved batches attach once, skip existing images and block unknown media", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([
    imageFile("rip-halo.png"), imageFile("liz-halo.png"), imageFile("closed-apple.png"),
  ]);
  for (const input of await page.locator(".pb-media-match input[type=checkbox]").all()) await input.check();
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaStatus")).toContainText("Batch finished");
  await expect(page.locator(".pb-media-match").nth(0)).toContainText("cloud upload queued");
  await expect(page.locator(".pb-media-match").nth(1)).toContainText("already has an image");
  await expect(page.locator(".pb-media-match").nth(2)).toContainText("Could not verify");
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual(["media-rip"]);
  expect(await page.evaluate(() => window.mediaCleanupUploaded)).toEqual(["mc-rip"]);
  await expect(page.locator(".pb-media-match input").first()).toBeDisabled();
});

test("batches retain choices and reject duplicate targets", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles(Array.from({ length: 21 }, (_, index) => imageFile(`rip-halo-${index}.png`)));
  await expect(page.locator(".pb-media-match")).toHaveCount(20);
  const first = page.locator(".pb-media-match").first();
  await first.locator("select").selectOption("mc-rip");
  await first.locator("input").check();
  await page.getByRole("button", { name: "Next batch" }).click();
  await expect(page.locator(".pb-media-match")).toHaveCount(1);
  await page.getByRole("button", { name: "Previous batch" }).click();
  await expect(first.locator("select")).toHaveValue("mc-rip");
  await expect(first.locator("input")).toBeChecked();
  await page.locator(".pb-media-match").nth(1).locator("select").selectOption("mc-rip");
  await page.locator(".pb-media-match").nth(1).locator("input").check();
  await page.locator("#pbMediaApply").click();
  await expect(page.locator(".toast-error")).toContainText("Duplicate targets cannot be attached");
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual([]);
});

test("a play changed during compression is not saved", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles(imageFile("rip-halo.png"));
  await page.locator(".pb-media-match input").check();
  await page.evaluate(() => {
    playImages.compress = async (file) => { plays[0].play = "Changed"; return file; };
  });
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator(".pb-media-match")).toContainText("changed while preparing");
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual([]);
});

test("failed local saves and uncertain uploads are reported separately", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([imageFile("rip-halo.png"), imageFile("open-droid.png")]);
  for (const input of await page.locator(".pb-media-match input").all()) await input.check();
  await page.evaluate(() => {
    playImages.set = async (sig) => sig !== "media-rip";
    playImages.pushRemote = async () => { throw new Error("Upload interrupted"); };
  });
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator(".pb-media-match").nth(0)).toContainText("could not be saved locally");
  await expect(page.locator(".pb-media-match").nth(1)).toContainText("Saved locally; cloud upload not confirmed");
  await expect(page.locator(".pb-media-match input").nth(0)).toBeEnabled();
  await expect(page.locator(".pb-media-match input").nth(1)).toBeDisabled();
});

test("unverified seasons can check availability but cannot attach", async ({ page }) => {
  await page.locator('[data-action="closePlaybookMediaCleanup"]').click();
  await page.evaluate(() => {
    mediaUploadOutbox.captureOriginEvidence = () => null;
    mediaUploadOutbox.captureDiagramContextEvidence = () => null;
    openPlaybookMediaCleanup();
  });
  await expect(page.locator("#pbMediaStatus")).toContainText("Availability checked");
  await page.locator("#pbMediaFiles").setInputFiles(imageFile("rip-halo.png"));
  await page.locator(".pb-media-match input").check();
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator(".pb-media-match")).toContainText("workspace season is not verified");
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual([]);
});
