const { test, expect } = require("@playwright/test");

test.describe("inactive archived video review", () => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.use({ serviceWorkers: "block" });

  async function setup(page, options = {}) {
    await page.goto("/offline.html");
    for (const file of ["utils", "dom-helpers", "workspace-tab-coordinator", "workspace-recovery-ledger", "storage", "playbook-import"]) {
      await page.addScriptTag({ url: `/js/${file}.js` });
    }
    await page.evaluate(async (options) => {
      const source = { id: "old-play", mediaId: "old-media", formation: "Old <Set>", play: "Power" };
      window.plays = [{ mediaId: "new-media", seasonMediaIsolated: true, formation: "New Set", play: "Power",
        seasonImportOrigin: { seasonId: "old", workspaceRevision: "c".repeat(64), sourceIndex: 0, sourceId: "old-play" } }];
      if (options.duplicate) plays.push({ mediaId: "new-media" });
      await _idbSetPlaybook(plays);
      await storageManager.migratePendingWorkspaceSyncLedger([]);
      window.reviewState = { sends: 0, sessionValid: true, headReads: 0 };
      window.reviewHead = { teamId: "team-a", seasonId: "new", workspaceRevision: "a".repeat(64),
        playerReleaseRevision: "b".repeat(64), catalogEpoch: "epoch", manifestRevision: null };
      const bytes = new TextEncoder().encode("isolated-video-bytes");
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const checksum = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      window.reviewOps = {
        actorId: "coach",
        assertSession() { if (!reviewState.sessionValid) throw new Error("session changed"); },
        assertDrained() {},
        async readCurrent() { return { ...reviewHead, workspace: { playbook: JSON.stringify(plays) } }; },
        async readArchive() { return { teamId: "team-a", seasonId: "old", workspaceRevision: "c".repeat(64),
          workspace: { playbook: [options.badSource ? { ...source, id: "wrong" } : source] } }; },
        async listVideos() { return { ownershipVerified: false,
          clips: [{ id: "clip", label: "Video <one>", receiptPresent: !options.noReceipt }] }; },
        async readVideo() { return { ownershipVerified: false, blob: new Blob([bytes], { type: "video/mp4" }),
          checksum: options.corrupt ? "d".repeat(64) : checksum, manifestRevision: "source-v1" }; },
        async readHead() {
          reviewState.headReads++;
          return { ...reviewHead };
        },
        async submit(payload) {
          reviewState.sends++;
          reviewState.payload = payload;
          reviewHead.manifestRevision = payload.review.writeId;
          if (options.lostReply) throw new Error("response lost");
          if (options.invalidReply) return { ok: true, committed: true, writeId: payload.review.writeId };
          return { ok: true, committed: true, writeId: payload.review.writeId, clipId: "idem-" + "e".repeat(64) };
        },
      };
      window.reviewDone = false;
      window.reviewResult = null;
      if (options.localLock) await workspaceTabCoordinator.startWorkspaceTabLease();
      window.startReview = () => {
        const review = options.localLock
          ? workspaceTabCoordinator.withSingleWorkspaceTab((assertProtected) =>
              _pbReviewSeasonVideoCopy("team-a", { ...reviewOps, assertDrained: assertProtected }))
          : _pbReviewSeasonVideoCopy("team-a", reviewOps);
        review.then(
          (result) => { reviewResult = { result }; reviewDone = true; },
          (error) => { reviewResult = { error: error.message }; reviewDone = true; },
        );
      };
    }, options);
    await page.evaluate(() => startReview());
  }

  async function selectPlay(page) {
    await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "New Set Power" }).click();
  }

  async function selectVideo(page) {
    await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "Video <one>" }).click();
  }

  async function result(page) {
    await page.waitForFunction(() => window.reviewDone);
    return page.evaluate(async () => ({ ...reviewResult, state: reviewState,
      record: await _getSeasonVideoCopy("team-a"),
      journal: await storageManager.getPendingWorkspaceSyncLedger("team-a") }));
  }

  async function simulatePlaybackAndConfirm(dialog) {
    const enabled = await dialog.locator("video").evaluate((player) => {
      const button = player.closest(".custom-modal-overlay").querySelector('[data-choice-value="reviewed"]');
      player.dispatchEvent(new Event("playing"));
      const enabled = !button.disabled;
      button.click();
      return enabled;
    });
    expect(enabled).toBe(true);
  }

  test("requires playback and explicit confirmation, then retains a durable hold and receipt", async ({ page }) => {
    await setup(page);
    await selectPlay(page);
    await selectVideo(page);
    const dialog = page.locator(".custom-modal-overlay").last();
    await expect(dialog).toContainText("Archived play: Old <Set> Power");
    await expect(dialog).toContainText("Current play: New Set Power");
    await expect(dialog).toContainText("does not prove");
    const accept = dialog.getByRole("button", { name: "I reviewed this video; attach copy" });
    await expect(accept).toBeDisabled();
    await simulatePlaybackAndConfirm(dialog);
    const outcome = await result(page);
    expect(outcome.result).toMatchObject({ committed: true, receiptIsCurrent: true, recoveryRequired: true });
    expect(outcome.state.sends).toBe(1);
    expect(outcome.state.payload.review).toMatchObject({ sourceId: "old-play", sourceMediaId: "old-media",
      sourceClipId: "clip", sourceManifestRevision: "source-v1", confirmation: "attach-reviewed-video" });
    expect(outcome.record.request.review.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(outcome.journal.reviewRequired).toBe(true);
    expect(outcome.record.receipt).not.toBeNull();
  });

  test("cancelling the review never submits or stores an intent", async ({ page }) => {
    await setup(page);
    await selectPlay(page);
    await selectVideo(page);
    const dialog = page.locator(".custom-modal-overlay").filter({ has: page.locator("video") });
    await expect(dialog.locator("video")).toBeAttached();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    const outcome = await result(page);
    expect(outcome.result).toEqual({ cancelled: true });
    expect(outcome.state.sends).toBe(0);
    expect(outcome.record).toBeNull();
  });

  test("a playback error disables confirmation", async ({ page }) => {
    await setup(page);
    await selectPlay(page);
    await selectVideo(page);
    const dialog = page.locator(".custom-modal-overlay").filter({ has: page.locator("video") });
    const enabledAfterError = await dialog.locator("video").evaluate((player) => {
      const button = player.closest(".custom-modal-overlay").querySelector('[data-choice-value="reviewed"]');
      player.dispatchEvent(new Event("playing"));
      player.dispatchEvent(new Event("error"));
      return !button.disabled;
    });
    expect(enabledAfterError).toBe(false);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect((await result(page)).state.sends).toBe(0);
  });

  for (const [name, options, expected, selectVideoFirst] of [
    ["mismatched archived source", { badSource: true }, "archived play reference", false],
    ["duplicate target identity", { duplicate: true }, "ambiguous", false],
    ["corrupt preview", { corrupt: true }, "integrity check", true],
  ]) {
    test(`rejects ${name} without submitting`, async ({ page }) => {
      await setup(page, options);
      await selectPlay(page);
      if (selectVideoFirst) await selectVideo(page);
      const outcome = await result(page);
      expect(outcome.error).toContain(expected);
      expect(outcome.state.sends).toBe(0);
      expect(outcome.record).toBeNull();
    });
  }

  test("does not attach a video without an upload receipt", async ({ page }) => {
    await setup(page, { noReceipt: true });
    await selectPlay(page);
    await selectVideo(page);
    await page.locator(".custom-modal-overlay").last().getByRole("button", { name: "OK" }).click();
    const outcome = await result(page);
    expect(outcome.result).toEqual({ cancelled: true });
    expect(outcome.state.sends).toBe(0);
    expect(outcome.record).toBeNull();
  });

  for (const [name, mutate, expected] of [
    ["changed account", () => { reviewState.sessionValid = false; }, "session changed"],
    ["changed workspace head", () => { reviewHead.workspaceRevision = "f".repeat(64); }, "changed"],
    ["changed video catalog", () => { reviewHead.manifestRevision = "newer"; }, "changed"],
    ["changed local playbook", () => { plays[0].play = "Different"; }, "playbook changed"],
    ["changed stored playbook", async () => { await _idbSetPlaybook([{ id: "different" }]); }, "playbook changed"],
  ]) {
    test(`rejects ${name} after preview`, async ({ page }) => {
      await setup(page);
      await selectPlay(page);
      await selectVideo(page);
      const dialog = page.locator(".custom-modal-overlay").last();
      await expect(dialog.locator("video")).toBeAttached();
      await page.evaluate(mutate);
      await simulatePlaybackAndConfirm(dialog);
      const outcome = await result(page);
      expect(outcome.error).toContain(expected);
      expect(outcome.state.sends).toBe(0);
      expect(outcome.record).toBeNull();
    });
  }

  test("preserves the reviewed intent when a copy response is lost", async ({ page }) => {
    await setup(page, { lostReply: true });
    await selectPlay(page);
    await selectVideo(page);
    const dialog = page.locator(".custom-modal-overlay").last();
    await simulatePlaybackAndConfirm(dialog);
    const outcome = await result(page);
    expect(outcome.error).toBe("response lost");
    expect(outcome.state.sends).toBe(1);
    expect(outcome.record.writeId).toBe(outcome.state.payload.review.writeId);
    expect(outcome.record.receipt).toBeNull();
    expect(outcome.journal.reviewRequired).toBe(true);
  });

  test("holds the intent when the copy receipt is invalid", async ({ page }) => {
    await setup(page, { invalidReply: true });
    await selectPlay(page);
    await selectVideo(page);
    const dialog = page.locator(".custom-modal-overlay").last();
    await simulatePlaybackAndConfirm(dialog);
    const outcome = await result(page);
    expect(outcome.error).toContain("response is invalid");
    expect(outcome.state.sends).toBe(1);
    expect(outcome.record.receipt).toBeNull();
    expect(outcome.journal.reviewRequired).toBe(true);
  });

  test("holds local tab admission while a coach reviews", async ({ page, context }) => {
    await setup(page, { localLock: true });
    await selectPlay(page);
    await selectVideo(page);
    const dialog = page.locator(".custom-modal-overlay").filter({ has: page.locator("video") });
    await expect(dialog.locator("video")).toBeAttached();
    expect(await page.evaluate(() => workspaceTabCoordinator.trackWorkspaceWriter(() => "unexpected")
      .then(() => "unexpected", (error) => error.code))).toBe("BC_TAB_LOCK_BUSY");
    const other = await context.newPage();
    await other.goto("/offline.html");
    await other.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await other.evaluate(() => {
      window.admitted = false;
      window.admission = workspaceTabCoordinator.startWorkspaceTabLease().then(() => { window.admitted = true; });
    });
    await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).pending
      .some((lock) => lock.name === "bcoffense-workspace-tab-admission-v1"))).toBe(true);
    expect(await other.evaluate(() => window.admitted)).toBe(false);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect((await result(page)).result).toEqual({ cancelled: true });
    await other.evaluate(() => window.admission);
    expect(await other.evaluate(() => window.admitted)).toBe(true);
    await other.close();
  });

  test("stops a local review after its exclusive tab lock is revoked", async ({ page, context }) => {
    await setup(page, { localLock: true });
    await page.evaluate(() => {
      window.tabLockLost = false;
      document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
    });
    await selectPlay(page);
    await selectVideo(page);
    const dialog = page.locator(".custom-modal-overlay").filter({ has: page.locator("video") });
    await expect(dialog.locator("video")).toBeAttached();
    const other = await context.newPage();
    await other.goto("/offline.html");
    await other.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.tabLockLost);
    await simulatePlaybackAndConfirm(dialog);
    const outcome = await result(page);
    expect(outcome.error).toContain("lost its coordination lock");
    expect(outcome.state.sends).toBe(0);
    expect(outcome.record).toBeNull();
    await other.close();
  });
});
