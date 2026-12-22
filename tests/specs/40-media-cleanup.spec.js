const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8WQAAAAASUVORK5CYII=", "base64");
const imageFile = (name) => ({ name, mimeType: "image/png", buffer: Buffer.concat([PNG, Buffer.from(name)]) });

test.beforeEach(async ({ page }, testInfo) => {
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
      { id: "mc-rip", mediaId: "media-rip", formation: "Rip", lineCall: "Jet", play: "Halo" },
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
  if (testInfo.project.name === "ipad-portrait") {
    await page.evaluate(() => openPlaybookMediaCleanup());
  } else if (await page.locator("#pbActionSheetToggle").isVisible()) {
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

test("diagram titles match without repeating protection and preserve line-call variants", async ({ page }) => {
  const result = await page.evaluate(() => {
    const play = { formation: "Open", protection: "Jet", lineCall: "Jet", play: "Halo" };
    const variant = { ...play, lineCall: "Slide" };
    const exact = (name, plays) => _pbMediaRankFile(name, plays).filter(match => match.exact).length;
    return [
      exact("open-jet-halo.png", [play]),
      exact("open-jet-jet-halo.png", [play]),
      exact("Open Jet Halo [Slide].png", [variant]),
      exact("open-jet-halo.png", [play, variant]),
      exact("open-halo.png", [play]),
    ];
  });
  expect(result).toEqual([1, 1, 1, 2, 0]);
});

test("approved batches attach once, skip existing images and block unknown media", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([
    imageFile("rip-halo.png"), imageFile("liz-halo.png"), imageFile("closed-apple.png"),
  ]);
  for (const input of await page.locator(".pb-media-match input:not([data-overwrite])").all()) await input.check();
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaStatus")).toContainText("Batch finished");
  await expect(page.locator(".pb-media-match").nth(0)).toContainText("cloud upload queued");
  await expect(page.locator(".pb-media-match").nth(1)).toContainText("I approve overwriting");
  await expect(page.locator(".pb-media-match").nth(2)).toContainText("Could not verify");
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual(["media-rip"]);
  expect(await page.evaluate(() => window.mediaCleanupUploaded)).toEqual(["mc-rip"]);
  await expect(page.locator(".pb-media-match input").first()).toBeDisabled();
});

test("only individually approved replacements upload, including across filters", async ({ page }) => {
  await page.evaluate(async () => {
    playImages.getCachedRemoteManifestForPlay = play => play.id === "mc-open"
      ? { published: true, version: "reviewed" } : { published: false, status: "unpublished" };
    playImages.checkRemoteForPlay = async play => playImages.getCachedRemoteManifestForPlay(play);
    playImages.pushRemote = async (play, blob, options) => {
      window.mediaCleanupUploaded.push([play.id, options.createOnly, options.expectedVersion || ""]);
      return { ok: true };
    };
    await refreshPlaybookMediaCleanup();
  });
  await page.locator("#pbMediaFiles").setInputFiles([
    imageFile("rip-halo.png"), imageFile("liz-halo.png"), imageFile("open-droid.png"),
  ]);
  await page.locator("#pbMediaApproveExact").click();
  await page.locator("#pbMediaReviewFilter").selectOption("existing");
  const warnings = page.locator(".pb-media-overwrite");
  await expect(warnings).toHaveCount(2);
  await expect(warnings.locator(":checked")).toHaveCount(0);
  await warnings.last().getByRole("checkbox").check();
  await page.locator("#pbMediaApply").click();
  await expect(page.getByText(/This will overwrite 1 existing diagram/)).toBeVisible();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaStatus")).toContainText("Batch finished");
  expect(await page.evaluate(() => window.mediaCleanupUploaded.sort())).toEqual([
    ["mc-open", false, "reviewed"], ["mc-rip", true, ""],
  ]);
  await expect(warnings).toHaveCount(1);
  await expect(page.locator('[id^="modalConfirmBtn"]')).toHaveCount(0);
  await warnings.getByRole("checkbox").check();
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaSummary")).toContainText("3 uploaded");
  expect(await page.evaluate(() => window.mediaCleanupUploaded.at(-1))).toEqual(["mc-liz", true, ""]);
});

test("several overwrites require separate checks and a batch confirmation", async ({ page }) => {
  await page.evaluate(async () => {
    window.mediaCleanupPresent.add("mc-open");
    await refreshPlaybookMediaCleanup();
  });
  await page.locator("#pbMediaFiles").setInputFiles([imageFile("liz-halo.png"), imageFile("open-droid.png")]);
  const boxes = page.locator("[data-overwrite]");
  await boxes.first().check();
  await expect(boxes.last()).not.toBeChecked();
  await boxes.last().check();
  await expect(page.locator("#pbMediaSummary")).toContainText("2 to overwrite");
  await page.locator("#pbMediaApply").click();
  await expect(page.getByText(/This will overwrite 2 existing diagrams/)).toBeVisible();
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual([]);
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaSummary")).toContainText("2 queued");
  expect(await page.evaluate(() => window.mediaCleanupUploaded.sort())).toEqual(["mc-liz", "mc-open"]);
});

test("changed diagrams require fresh overwrite approval and cannot be retried automatically", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles(imageFile("liz-halo.png"));
  const box = page.locator("[data-overwrite]");
  await box.check();
  await page.locator("#pbMediaCoverageToggle").click();
  await page.getByRole("button", { name: "Refresh availability" }).click();
  await expect(box).not.toBeChecked();
  await box.check();
  await page.evaluate(() => {
    playImages.checkRemoteForPlay = async () => ({ published: true, version: "new" });
  });
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaFeedback")).toContainText("changed or could not be verified");
  await expect(box).not.toBeChecked();
  await expect(page.locator("#pbMediaRetry")).toBeDisabled();
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual([]);
});

test("the entire file list scrolls, retains choices and rejects duplicate targets", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles(Array.from({ length: 21 }, (_, index) => imageFile(`rip-halo-${index}.png`)));
  await expect(page.locator(".pb-media-match")).toHaveCount(21);
  const first = page.locator(".pb-media-match").first();
  await first.locator("select").selectOption("mc-rip");
  await first.locator("input").check();
  await page.locator(".pb-media-match").last().locator("input").scrollIntoViewIfNeeded();
  await expect(page.locator(".pb-media-match").last()).toBeInViewport();
  const bottom = await page.locator(".pb-media-modal .custom-modal-body").evaluate((body) => body.scrollTop);
  expect(bottom).toBeGreaterThan(0);
  await expect(first.locator("select")).toHaveValue("mc-rip");
  await expect(first.locator("input")).toBeChecked();
  await page.locator(".pb-media-match").nth(1).locator("select").selectOption("mc-rip");
  await page.locator(".pb-media-match").nth(1).locator("input").check();
  await page.locator("#pbMediaApply").click();
  await expect(page.locator("#pbMediaFeedback")).toContainText("Duplicate targets cannot be attached");
  await expect(page.locator("#pbMediaFeedback")).toBeInViewport();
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
  await expect(page.locator("#pbMediaFeedback")).toContainText("Upload interrupted");
  await expect(page.locator("#pbMediaSummary")).toContainText("0 uploaded");
  await expect(page.locator("#pbMediaSummary")).toContainText("2 need attention");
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

test("an empty approval explains why nothing uploads and stays inside the modal", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles(imageFile("rip-halo.png"));
  await page.locator("#pbMediaApply").click();
  await expect(page.locator("#pbMediaFeedback")).toContainText("Nothing is approved yet");
  await page.waitForTimeout(2300);
  await expect(page.locator("#pbMediaFeedback")).toBeVisible();
  await page.locator("#pbMediaApproveExact").click();
  await expect(page.locator(".pb-media-match input")).toBeChecked();
  await expect(page.locator("#pbMediaSummary")).toContainText("1 approved");
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaSummary")).toContainText("1 queued");
});

test("warning toasts stay above nested modals until dismissed", async ({ page }) => {
  await page.evaluate(() => {
    showConfirm("Nested modal");
    showToast("Visible modal warning", { type: "warning" });
  });
  const toast = page.locator(".toast-warning");
  await expect(toast).toBeVisible();
  await page.waitForTimeout(2300);
  await expect(toast).toBeVisible();
  const onTop = await toast.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  });
  expect(onTop).toBe(true);
  await toast.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(toast).toHaveCount(0);
  await page.evaluate(() => showToast("Visible modal error", { type: "error" }));
  await expect(page.locator(".toast-error")).toHaveAttribute("data-persistent", "true");
  await page.locator(".toast-error").getByRole("button", { name: "Dismiss notification" }).click();
  await page.evaluate(() => showToast("Explicit temporary error", { type: "error", persistent: false, duration: 100 }));
  await expect(page.locator(".toast-error")).toHaveCount(0);
  await page.locator('[id^="modalCancelBtn"]').click();
});

test("automatic warnings retire with their modal but explicit safety notices remain", async ({ page }) => {
  await page.evaluate(() => {
    showConfirm("First modal");
    showToast("Warning for this modal", { type: "warning" });
  });
  await expect(page.locator(".toast-warning")).toBeVisible();
  await page.locator('[id^="modalCancelBtn"]').click();
  await expect(page.locator(".toast-warning")).toHaveCount(0);
  await expect(page.locator('[id^="modalCancelBtn"]')).toHaveCount(0);
  await page.evaluate(() => {
    showConfirm("Second modal");
    showToast("Explicit safety notice", { type: "warning", persistent: true });
  });
  await page.locator('[id^="modalCancelBtn"]').click();
  await expect(page.locator(".toast-warning")).toBeVisible();
  await page.locator(".toast-warning").getByRole("button", { name: "Dismiss notification" }).click();
});

test("a file can be matched to a play outside the filename suggestions", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles(imageFile("unmatched-diagram.png"));
  await page.locator(".pb-media-match select").selectOption("__browse__");
  await page.locator(".custom-modal-list").getByRole("button", { name: "Open Droid", exact: true }).click();
  await expect(page.locator(".pb-media-match select")).toHaveValue("mc-open");
  await expect(page.locator(".pb-media-match input")).not.toBeChecked();
});

test("approvals across the full list upload only one hundred files per action", async ({ page }) => {
  await page.evaluate(async () => {
    closePlaybookMediaCleanup();
    plays = Array.from({ length: 101 }, (_, index) => ({
      id: `mc-batch-${index}`, mediaId: `media-batch-${index}`, formation: "Batch", play: `Play ${index}`,
    }));
    filteredPlays = plays.slice();
    await openPlaybookMediaCleanup();
  });
  await page.locator("#pbMediaFiles").setInputFiles(Array.from({ length: 101 }, (_, index) => imageFile(`batch-play-${index}.png`)));
  await page.locator("#pbMediaApproveExact").click();
  await expect(page.locator("#pbMediaSummary")).toContainText("101 approved");
  await expect(page.locator("#pbMediaApply")).toHaveText("Attach next 100 approved (101 total)");
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaSummary")).toContainText("100 queued");
  expect(await page.evaluate(() => window.mediaCleanupUploaded.length)).toBe(100);
  await expect(page.locator("#pbMediaSummary")).toContainText("1 approved");
  await expect(page.locator('[id^="modalConfirmBtn"]')).toHaveCount(0);
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaSummary")).toContainText("101 queued");
  expect(await page.evaluate(() => window.mediaCleanupUploaded.length)).toBe(101);
});

test("identical copies are skipped but can be reused for a different play", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([
    { ...imageFile("rip-halo.png"), buffer: PNG },
    { ...imageFile("RIP_HALO.png"), buffer: PNG },
  ]);
  const copy = page.locator(".pb-media-match").nth(1);
  await expect(copy).toContainText("Identical copy of rip-halo.png");
  await expect(copy.locator("input")).toBeDisabled();
  await expect(page.locator("#pbMediaSummary")).toContainText("1 skipped");
  await page.locator("#pbMediaApproveExact").click();
  await expect(page.locator("#pbMediaSummary")).toContainText("1 approved");
  await copy.locator("select").selectOption("__browse__");
  await page.locator(".custom-modal-list").getByRole("button", { name: "Open Droid", exact: true }).click();
  await expect(copy.locator("input")).toBeEnabled();
  await copy.locator("input").check();
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaSummary")).toContainText("2 queued");
  expect(await page.evaluate(() => window.mediaCleanupUploaded.sort())).toEqual(["mc-open", "mc-rip"]);
});

test("different diagrams for one play require an explicit choose-one review", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([
    imageFile("rip-halo.png"), imageFile("rip-halo-revised.png"),
  ]);
  await page.locator(".pb-media-match").nth(1).locator("select").selectOption("mc-rip");
  await page.locator("#pbMediaApproveExact").click();
  await expect(page.locator(".pb-media-match input:checked")).toHaveCount(0);
  await expect(page.locator("#pbMediaFeedback")).toContainText("Choose one diagram per play");
  const review = page.locator("#pbMediaDuplicates");
  await review.getByRole("radio", { name: "Approve and use rip-halo.png", exact: true }).check();
  await review.getByRole("radio", { name: "Approve and use rip-halo-revised.png", exact: true }).check();
  await expect(page.locator(".pb-media-match").first()).toContainText("Skipped in favor of rip-halo-revised.png");
  await expect(page.locator("#pbMediaSummary")).toContainText("1 approved");
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaSummary")).toContainText("1 queued");
  expect(await page.evaluate(() => window.mediaCleanupUploaded)).toEqual(["mc-rip"]);
});

test("parallel processing is bounded and an individual failure does not stop other files", async ({ page }) => {
  await page.evaluate(async () => {
    closePlaybookMediaCleanup();
    plays = Array.from({ length: 7 }, (_, index) => ({
      id: `parallel-${index}`, mediaId: `parallel-media-${index}`, formation: "Parallel", play: `Play ${index}`,
    }));
    filteredPlays = plays.slice();
    await openPlaybookMediaCleanup();
    window.mediaActive = 0;
    window.mediaMaxActive = 0;
    window.mediaRelease = [];
    window.mediaHold = true;
    playImages.compress = async (file) => {
      window.mediaActive += 1;
      window.mediaMaxActive = Math.max(window.mediaMaxActive, window.mediaActive);
      if (window.mediaHold) await new Promise((resolve) => window.mediaRelease.push(resolve));
      window.mediaActive -= 1;
      if (file.name === "parallel-play-1.png") throw new Error("Unreadable diagram");
      return file;
    };
    const render = renderPlaybookMediaCleanup;
    window.mediaRenderCount = 0;
    renderPlaybookMediaCleanup = () => { window.mediaRenderCount += 1; return render(); };
  });
  await page.locator("#pbMediaFiles").setInputFiles(Array.from({ length: 7 }, (_, index) => imageFile(`parallel-play-${index}.png`)));
  await page.locator("#pbMediaApproveExact").click();
  await page.evaluate(() => { window.mediaRenderCount = 0; });
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect.poll(() => page.evaluate(() => window.mediaRelease.length)).toBe(3);
  await expect(page.locator("#pbMediaApply")).toBeDisabled();
  await page.evaluate(() => { window.mediaHold = false; window.mediaRelease.forEach((resolve) => resolve()); });
  await expect(page.locator("#pbMediaSummary")).toContainText("6 queued");
  await expect(page.locator("#pbMediaSummary")).toContainText("1 need attention");
  expect(await page.evaluate(() => window.mediaMaxActive)).toBe(3);
  expect(await page.evaluate(() => window.mediaRenderCount)).toBe(2);
  expect(await page.evaluate(() => window.mediaCleanupUploaded.length)).toBe(6);
});

test("a season change stops new work and waits for in-flight files before unlocking", async ({ page }) => {
  await page.evaluate(async () => {
    closePlaybookMediaCleanup();
    plays = Array.from({ length: 6 }, (_, index) => ({
      id: `stopped-${index}`, mediaId: `stopped-media-${index}`, formation: "Stopped", play: `Play ${index}`,
    }));
    filteredPlays = plays.slice();
    await openPlaybookMediaCleanup();
    window.mediaRelease = [];
    playImages.compress = async (file) => {
      await new Promise((resolve) => window.mediaRelease.push(resolve));
      return file;
    };
  });
  await page.locator("#pbMediaFiles").setInputFiles(Array.from({ length: 6 }, (_, index) => imageFile(`stopped-play-${index}.png`)));
  await page.locator("#pbMediaApproveExact").click();
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect.poll(() => page.evaluate(() => window.mediaRelease.length)).toBe(3);
  await page.evaluate(() => {
    mediaUploadOutbox.captureOriginEvidence = () => ({ teamId: "test-team", seasonId: "another-season" });
    window.mediaRelease[0]();
  });
  await expect(page.locator("#pbMediaFeedback")).toContainText("season changed");
  await expect(page.locator("#pbMediaApply")).toBeDisabled();
  expect(await page.evaluate(() => window.mediaRelease.length)).toBe(3);
  await page.evaluate(() => window.mediaRelease.slice(1).forEach((resolve) => resolve()));
  await expect(page.locator("#pbMediaApply")).toBeEnabled();
  expect(await page.evaluate(() => window.mediaRelease.length)).toBe(3);
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual([]);
});

test("preflight blocks unreadable images, compares similar pictures and reports outcomes", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([
    imageFile("rip-halo.png"), imageFile("open-droid.png"),
    { ...imageFile("fake.png"), buffer: Buffer.from("not an image") },
    { ...imageFile("broken.png"), buffer: PNG.subarray(0, 12) },
  ]);
  await expect(page.locator("#pbMediaPreflight")).toContainText("2 blocked");
  const filter = page.locator("#pbMediaReviewFilter");
  await filter.selectOption("blocked");
  await expect(page.locator(".pb-media-match")).toHaveCount(2);
  await expect(page.locator(".pb-media-match input").first()).toBeDisabled();
  await filter.selectOption("similar");
  await page.getByText("Compare similar images").click();
  await expect(page.locator(".pb-media-compare img")).toHaveCount(2);
  await expect(page.locator(".pb-media-match input:checked")).toHaveCount(0);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByText("Download report").click()]);
  const rows = JSON.parse(await require("node:fs/promises").readFile(await file.path(), "utf8"));
  expect(rows.map(row => row.status)).toEqual(["ready", "ready", "blocked", "blocked"]);
  expect(await page.evaluate(() => window.mediaCleanupSaved)).toEqual([]);
});

test("retry only attaches a failed local save once", async ({ page }) => {
  await page.locator("#pbMediaFiles").setInputFiles([imageFile("rip-halo.png"), imageFile("open-droid.png")]);
  await page.locator("#pbMediaApproveExact").click();
  await page.evaluate(() => {
    const save = playImages.set;
    let failed = false;
    playImages.set = async (sig, file) => {
      if (!failed && sig === "media-rip") { failed = true; return false; }
      return save(sig, file);
    };
  });
  await page.locator("#pbMediaApply").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaRetry")).toBeEnabled();
  await page.locator("#pbMediaReviewFilter").selectOption("failed");
  await expect(page.locator(".pb-media-match")).toHaveCount(1);
  await expect(page.locator('[id^="modalConfirmBtn"]')).toHaveCount(0);
  await page.locator("#pbMediaRetry").click();
  await page.locator('[id^="modalConfirmBtn"]').click();
  await expect(page.locator("#pbMediaPreflight")).toContainText("2 completed");
  expect(await page.evaluate(() => window.mediaCleanupSaved.sort())).toEqual(["media-rip", "media-tutorial"]);
});
