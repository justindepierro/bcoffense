const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
});

test("Call Sheet import skips layout rows and duplicate calls and autosaves a named script", async ({ page }) => {
  await page.evaluate(async () => {
    script = [{ isSeparator: true, id: "period-1", label: "Team" }];
    document.getElementById("scriptName").value = "Import practice";
    if (!await saveScript()) throw new Error("Could not save fixture");
    ensureCallSheetReady();
    const play = { id: "source-call", formation: "Trips", play: "Power", type: "Run" };
    callSheet["1st-down"].left = [play, { _blank: true }, { _divider: true, label: "Divider" }];
    callSheet["base-run"].right = [{ ...play }];
    saveCallSheet();
    await importFromCallSheet(0);
  });
  await page.locator('.cs-import-modal [data-action="csImportSelectAll"]').click();
  await page.locator('.cs-import-modal [data-action="doImportFromCallSheet"]').click();
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator).map((row) => row.play))).toEqual(["Power"]);
  await expect.poll(() => page.evaluate(() => getSavedScripts().find((row) => String(row.id) === String(activeScriptSaveId))?.plays.filter((row) => !row.isSeparator).map((row) => row.play))).toEqual(["Power"]);
  await page.evaluate(() => undoScript());
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator))).toEqual([]);
  await page.evaluate(() => redoScript());
  await expect.poll(() => page.evaluate(() => getSavedScripts().find((row) => String(row.id) === String(activeScriptSaveId))?.plays.filter((row) => !row.isSeparator).map((row) => row.play))).toEqual(["Power"]);
  await page.reload();
  expect(await page.evaluate(() => getSavedScripts().find((row) => row.name === "Import practice")?.plays.filter((row) => !row.isSeparator).map((row) => row.play))).toEqual(["Power"]);
});

test("Call Sheet import loads the stored sheet instead of stale memory", async ({ page }) => {
  const result = await page.evaluate(async () => {
    script = [{ isSeparator: true, id: "period-1", label: "Team" }];
    ensureCallSheetReady();
    callSheet["1st-down"].left = [{ id: "source", play: "Stored call" }];
    saveCallSheet();
    callSheet = { "base-run": { left: [{ play: "Stale call" }], right: [] } };
    callSheetNeedsInit = true;
    await importFromCallSheet(0);
    return [...document.querySelectorAll(".cs-import-cat-cb")].map((item) => item.value);
  });
  expect(result).toContain("1st-down");
  expect(result).not.toContain("base-run");
});

test("Call Sheet import does not modify a Script held for workspace review", async ({ page }) => {
  const result = await page.evaluate(async () => {
    script = [{ isSeparator: true, id: "period-1", label: "Team" }];
    ensureCallSheetReady();
    callSheet["1st-down"].left = [{ id: "source", play: "Call" }];
    saveCallSheet();
    await importFromCallSheet(0);
    const modal = document.querySelector(".cs-import-modal");
    modal.querySelector(".cs-import-cat-cb").checked = true;
    const original = workspaceTabCoordinator.hasBlockedWorkspaceWrites;
    workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
    try {
      doImportFromCallSheet(0, modal);
      return { rows: script.filter((row) => !row.isSeparator), message: document.querySelector(".toast")?.textContent };
    } finally { workspaceTabCoordinator.hasBlockedWorkspaceWrites = original; }
  });
  expect(result.rows).toEqual([]);
  expect(result.message).toContain("Saving is paused");
});

test("Call Sheet import skips existing period calls and escapes labels", async ({ page }) => {
  const result = await page.evaluate(async () => {
    script = [{ isSeparator: true, id: "period-1", label: '<img src=x onerror=alert(1)>' },
      { id: "local", playbookId: "source", formation: "Trips", play: "Power" }];
    ensureCallSheetReady();
    callSheetSettings.customNames["1st-down"] = "<img src=x onerror=alert(1)>";
    callSheet["1st-down"].left = [{ id: "source", formation: "Trips", play: "Power" }];
    saveCallSheet();
    await importFromCallSheet(0);
    const modal = document.querySelector(".cs-import-modal");
    const images = modal.querySelectorAll("img").length;
    modal.querySelector(".cs-import-cat-cb").checked = true;
    doImportFromCallSheet(0, modal);
    return { images, rows: script.filter((row) => !row.isSeparator).map((row) => row.play), message: document.querySelector(".toast")?.textContent };
  });
  expect(result.images).toBe(0);
  expect(result.rows).toEqual(["Power"]);
  expect(result.message).toContain("1 duplicates skipped");
});

for (const change of ["sheet", "script", "account"]) {
  test(`Call Sheet import rejects a changed ${change} while its picker is open`, async ({ page }) => {
    const result = await page.evaluate(async (kind) => {
      script = [{ isSeparator: true, id: "period-1", label: "Team" }];
      ensureCallSheetReady();
      callSheet["1st-down"].left = [{ id: "source", play: "Old call" }];
      saveCallSheet();
      await importFromCallSheet(0);
      const modal = document.querySelector(".cs-import-modal");
      modal.querySelector(".cs-import-cat-cb").checked = true;
      if (kind === "sheet") callSheet["1st-down"].left = [{ play: "New call" }];
      if (kind === "script") script.unshift({ isSeparator: true, id: "other", label: "Other" });
      if (kind === "account") window.dispatchEvent(new Event("bc-auth-context-changed"));
      doImportFromCallSheet(0, modal);
      return { script: script.filter((row) => !row.isSeparator).map((row) => row.play), message: document.querySelector(".toast")?.textContent };
    }, change);
    expect(result.script).toEqual([]);
    expect(result.message).toContain("changed");
  });
}

test("title and date edits mark the editor dirty and autosave the named script", async ({ page }) => {
  await page.evaluate(async () => {
    document.getElementById("scriptName").value = "Original";
    document.getElementById("scriptDate").value = "2026-08-17";
    script = [{ id: "local-play", play: "Power" }];
    if (!await saveScript()) throw new Error("Could not save fixture.");
  });
  await page.locator("#scriptName").fill("Revised practice");
  expect(await page.evaluate(() => scriptDirty)).toBe(true);
  await page.locator("#scriptDate").fill("2026-08-18");
  await expect.poll(() => page.evaluate(() => {
    const saved = getSavedScripts().find((record) => record.id === activeScriptSaveId);
    return { name: saved?.name, date: saved?.date };
  })).toEqual({ name: "Revised practice", date: "2026-08-18" });
});

test("published script media backfill tracks the write and queues only after it saves", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const record = {
      id: 101,
      name: "Published practice",
      date: "",
      period: "",
      tempo: "",
      playerVisible: true,
      plays: [{ id: "script-copy", playbookId: "canonical-play", play: "Power" }],
      workspace: null,
      savedAt: "",
      updatedAt: "",
      deletedAt: "",
      deletedBy: "",
      versions: [],
      playerPublishedAt: "",
      playerUnpublishedAt: "",
    };
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [record], { skipCloudAutoPush: true })) {
      throw new Error("Could not save fixture.");
    }
    plays = [{ id: "canonical-play", mediaId: "media-canonical" }];
    await workspaceTabCoordinator.startWorkspaceTabLease();

    const originalSet = storageManager.set.bind(storageManager);
    const originalTrack = workspaceTabCoordinator.trackWorkspaceWriter.bind(workspaceTabCoordinator);
    const originalQueue = window.queueCloudAutoPush;
    let trackedWrites = 0;
    const queued = [];
    let failSavedScriptWrite = true;
    storageManager.set = (key, value, options) => {
      if (failSavedScriptWrite && key === STORAGE_KEYS.SAVED_SCRIPTS) return false;
      return originalSet(key, value, options);
    };
    workspaceTabCoordinator.trackWorkspaceWriter = (operation) => {
      trackedWrites += 1;
      return originalTrack(operation);
    };
    window.queueCloudAutoPush = (...args) => queued.push(args);

    let failure = "";
    try {
      await hydratePlayerScriptMediaIds();
    } catch (error) {
      failure = error.message;
    }
    const savedAfterFailure = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);
    const failureQueued = queued.length;
    failSavedScriptWrite = false;
    const success = await hydratePlayerScriptMediaIds();
    const savedAfterSuccess = storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []);

    storageManager.set = originalSet;
    workspaceTabCoordinator.trackWorkspaceWriter = originalTrack;
    window.queueCloudAutoPush = originalQueue;
    return {
      failure,
      failureQueued,
      failedMediaId: savedAfterFailure[0]?.plays[0]?.mediaId || "",
      success,
      trackedWrites,
      queued,
      savedMediaId: savedAfterSuccess[0]?.plays[0]?.mediaId || "",
    };
  });

  expect(result).toEqual({
    failure: "Could not save published script media ID updates.",
    failureQueued: 0,
    failedMediaId: "",
    success: { changed: 1 },
    trackedWrites: 2,
    queued: [["savedScripts", "player-media-id-backfill"]],
    savedMediaId: "media-canonical",
  });
});

test("a delayed player update cannot mark a newer title edit clean", async ({ page }) => {
  await page.evaluate(() => {
    const record = {
      id: 12345,
      name: "Original",
      date: "2026-08-17",
      playerVisible: true,
      plays: [{ id: "local-play", play: "Power" }],
      versions: [],
    };
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [record])) throw new Error("Could not save fixture.");
    document.getElementById("scriptName").value = record.name;
    document.getElementById("scriptDate").value = record.date;
    script = record.plays;
    activeScriptSaveId = record.id;
    markScriptDirty();
    window.recordPlayerPublishStatus = () => new Promise((resolve) => {
      window.finishTestScriptPublish = resolve;
    });
    window.testScriptSave = saveScript();
  });
  await page.waitForFunction(() => typeof window.finishTestScriptPublish === "function");
  await page.locator("#scriptName").fill("Changed during publish");
  const result = await page.evaluate(async () => {
    window.finishTestScriptPublish(true);
    return {
      saved: await window.testScriptSave,
      dirty: scriptDirty,
      name: document.getElementById("scriptName").value,
      activeId: activeScriptSaveId,
    };
  });
  expect(result).toEqual({ saved: false, dirty: true, name: "Changed during publish", activeId: 12345 });
  await expect(page.locator(".toast-warning").last()).toContainText("current script changed");
});

for (const kind of ["script", "wristband"]) {
  for (const phase of ["scheduling", "timer"]) {
    test(`a ${kind} autosave blocked during ${phase} stays unsaved and held for review`, async ({ page }) => {
      await page.evaluate(async ({ kind, phase }) => {
        if (kind === "script") {
          storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [
            { id: 101, name: "Original", date: "", plays: [] },
            { id: 103, name: "Other", date: "", plays: [] },
          ]);
          activeScriptSaveId = 101;
          document.getElementById("scriptName").value = "Unsaved practice";
          script = [{ id: "p", play: "Unsaved call" }];
          markScriptDirty();
        } else {
          wristbandCards = [{ id: "card", data: [{ play: "Original" }] }];
          storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [
            buildWristbandSaveRecord("Original", { id: 102 }),
            buildWristbandSaveRecord("Other", { id: 104 }),
          ]);
          activeWristbandSaveId = 102;
          wristbandCards[0].data[0].play = "Unsaved call";
          markWristbandDirty();
        }
        await workspaceSync.startWorkspaceTabLease();
        if (phase === "timer") {
          if (kind === "script") scheduleScriptAutosave();
          else scheduleWristbandAutosave();
        }
        window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
          window.protectedStarted = true;
          await new Promise((resolve) => { window.finishProtected = resolve; });
        }).then(() => "unexpected success", (error) => error.code);
      }, { kind, phase });
      await page.waitForFunction(() => window.protectedStarted);
      if (phase === "scheduling") {
        const outcome = await page.evaluate((kind) => {
          try {
            if (kind === "script") scheduleScriptAutosave();
            else scheduleWristbandAutosave();
            return "handled";
          } catch (error) { return error.code; }
        }, kind);
        expect(outcome).toBe("handled");
      }
      await expect.poll(() => page.evaluate(() => workspaceTabCoordinator.hasBlockedWorkspaceWrites())).toBe(true);
      expect(await page.evaluate((kind) => ({
        state: localArtifactSaveStates[kind],
        dirty: kind === "script" ? scriptDirty : wristbandDirty,
        stored: kind === "script"
          ? storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [])[0].name
          : storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].play,
      }), kind)).toEqual({ state: "unsaved", dirty: true, stored: "Original" });
      expect(await page.evaluate((kind) => kind === "script"
        ? flushPendingScriptAutosaveBeforeWorkspaceChange()
        : flushPendingWristbandAutosaveBeforeWorkspaceChange(), kind)).toBe(false);
      expect(await page.evaluate(async (kind) => {
        if (kind === "script") {
          await loadSavedScriptRecord({ id: 103, name: "Other", date: "", plays: [] });
          return { id: activeScriptSaveId, play: script[0].play };
        }
        await loadWristband(104);
        return { id: activeWristbandSaveId, play: wristbandCards[0].data[0].play };
      }, kind)).toEqual({ id: kind === "script" ? 101 : 102, play: "Unsaved call" });
      expect(await page.evaluate(async () => { window.finishProtected(); return window.protectedOperation; }))
        .toBe("BC_TAB_WRITE_CONFLICT");
      const held = await page.evaluate(async (kind) => {
        if (kind === "script") scheduleScriptAutosave();
        else scheduleWristbandAutosave();
        const flushed = kind === "script"
          ? flushPendingScriptAutosaveBeforeWorkspaceChange()
          : flushPendingWristbandAutosaveBeforeWorkspaceChange();
        const manual = kind === "script"
          ? [await saveScript(), await duplicateCurrentScript(), await overwriteSavedScript(101)]
          : [await saveWristband(), await saveWristbandAs(), await overwriteSavedWristband(102)];
        return {
          flushed,
          manual,
          lifecycle: flushActiveArtifactAutosavesForLifecycle(),
          state: localArtifactSaveStates[kind],
          dirty: kind === "script" ? scriptDirty : wristbandDirty,
          conflict: workspaceTabCoordinator.hasBlockedWorkspaceWrites(),
          timer: Boolean(kind === "script" ? scriptAutosaveTimer : wristbandAutosaveTimer),
          stored: kind === "script"
            ? storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [])[0].name
            : storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].play,
        };
      }, kind);
      expect(held).toEqual({
        flushed: false, manual: [false, false, false], lifecycle: false, state: "unsaved", dirty: true, conflict: true,
        timer: false, stored: "Original",
      });
    });
  }
}

for (const kind of ["script", "wristband"]) {
  test(`a directly blocked ${kind} save offers the review download`, async ({ page }) => {
    await page.evaluate(async (kind) => {
      if (kind === "script") {
        storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: 101, name: "Original", date: "", plays: [] }]);
        activeScriptSaveId = 101;
        document.getElementById("scriptName").value = "Unsaved practice";
        script = [{ play: "Unsaved call" }];
        markScriptDirty();
      } else {
        wristbandCards = [{ id: "card", data: [{ play: "Original" }] }];
        storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [buildWristbandSaveRecord("Original", { id: 102 })]);
        activeWristbandSaveId = 102;
        wristbandCards[0].data[0].play = "Unsaved call";
        markWristbandDirty();
      }
      await workspaceSync.startWorkspaceTabLease();
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "unexpected success", (error) => error.code);
    }, kind);
    await page.waitForFunction(() => window.protectedStarted);
    expect(await page.evaluate((kind) => kind === "script" ? saveScript() : saveWristband(), kind)).toBe(false);
    await expect(page.getByRole("button", { name: "Download review copy" })).toBeVisible();
    expect(await page.evaluate(async () => { window.finishProtected(); return window.protectedOperation; }))
      .toBe("BC_TAB_WRITE_CONFLICT");
  });

  test(`downloads a review-only copy of blocked ${kind} edits`, async ({ page }) => {
    await page.evaluate(async (kind) => {
      if (kind === "script") {
        storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: 101, name: "Original", date: "", plays: [] }]);
        activeScriptSaveId = 101;
        document.getElementById("scriptName").value = "Unsaved practice";
        script = [{ id: "p", play: "Unsaved call" }];
        markScriptDirty();
      } else {
        wristbandCards = [{ id: "card", data: [{ play: "Original" }] }];
        storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [buildWristbandSaveRecord("Original", { id: 102 })]);
        activeWristbandSaveId = 102;
        wristbandCards[0].data[0].play = "Unsaved call";
        markWristbandDirty();
      }
      await workspaceSync.startWorkspaceTabLease();
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "unexpected success", (error) => error.code);
    }, kind);
    await page.waitForFunction(() => window.protectedStarted);
    await page.evaluate((kind) => {
      if (kind === "script") scheduleScriptAutosave();
      else scheduleWristbandAutosave();
    }, kind);
    expect(await page.evaluate(async () => { window.finishProtected(); return window.protectedOperation; }))
      .toBe("BC_TAB_WRITE_CONFLICT");
    await page.evaluate((kind) => {
      if (kind === "script") script[0].play = "Later edit";
      else wristbandCards[0].data[0].play = "Later edit";
    }, kind);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download review copy" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^bcoffense-${kind}-review-.*\\.json$`));
    const file = JSON.parse(await fs.readFile(await download.path(), "utf8"));
    expect(file.schema).toBe("bcoffense.blocked-editor-review/v1");
    expect(file.source).toBe(kind);
    expect(file.context.provenance).toBe("unverified");
    expect(file.notice).toMatch(/not a complete backup/i);
    expect(kind === "script" ? file.editor.plays[0].play : file.editor.cards[0].data[0].play).toBe("Later edit");
    if (kind === "script") {
      expect(file.editor.activeSaveId).toBe(101);
      expect(file.editor.name).toBe("Unsaved practice");
      expect(file.editor.workspace.version).toBe(1);
    } else {
      expect(file.editor.activeSaveId).toBe(102);
      expect(file.editor.displaySettings).toBeTruthy();
      expect(file.editor.cellStyles).toBeTruthy();
    }
    expect(await page.evaluate((kind) => ({
      dirty: kind === "script" ? scriptDirty : wristbandDirty,
      saved: kind === "script"
        ? storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, [])[0].name
        : storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].play,
    }), kind)).toEqual({ dirty: true, saved: "Original" });
  });
}

test("a review action from an earlier account context cannot download", async ({ page }) => {
  const result = await page.evaluate(() => {
    const action = createBlockedArtifactReviewDownload("script");
    let clicks = 0;
    HTMLAnchorElement.prototype.click = () => { clicks += 1; };
    window.dispatchEvent(new CustomEvent("bc-auth-context-changed"));
    action();
    return { clicks, message: document.querySelector(".toast")?.textContent };
  });
  expect(result.clicks).toBe(0);
  expect(result.message).toMatch(/signed-in account changed/i);
});

test("a review action rejects an account changed in place", async ({ page }) => {
  const result = await page.evaluate(() => {
    const user = { role: "coach", username: "coach", teamId: "team-a" };
    window.getCurrentAuthUser = () => user;
    script = [{ play: "Unsaved call" }];
    markScriptDirty();
    window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
    const action = createBlockedArtifactReviewDownload("script");
    let clicks = 0;
    HTMLAnchorElement.prototype.click = () => { clicks += 1; };
    user.teamId = "team-b";
    action();
    return { clicks, message: document.querySelector(".toast")?.textContent, dirty: scriptDirty };
  });
  expect(result.clicks).toBe(0);
  expect(result.dirty).toBe(true);
  expect(result.message).toMatch(/signed-in account changed/i);
});

test("a failed review download leaves work dirty and reports the error", async ({ page }) => {
  const result = await page.evaluate(() => {
    script = [{ play: "Unsaved call" }];
    markScriptDirty();
    window.workspaceTabCoordinator.hasBlockedWorkspaceWrites = () => true;
    const action = createBlockedArtifactReviewDownload("script");
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => { throw new Error("Download unavailable"); };
    try { action(); } finally { URL.createObjectURL = createObjectURL; }
    return { dirty: scriptDirty, play: script[0].play, message: document.querySelector(".toast")?.textContent };
  });
  expect(result).toEqual({ dirty: true, play: "Unsaved call", message: "Download unavailable" });
});

for (const action of ["script-overwrite", "wristband-overwrite", "wristband-save", "wristband-save-as", "wristband-duplicate-name"]) {
  test(`a conflict during ${action} confirmation prevents a stale save`, async ({ page }) => {
    await page.evaluate(async (action) => {
      const isScript = action === "script-overwrite";
      if (isScript) {
        storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: 101, name: "Original", date: "", plays: [] }]);
        activeScriptSaveId = 101;
        document.getElementById("scriptName").value = "Unsaved practice";
        script = [{ id: "p", play: "Unsaved call" }];
        markScriptDirty();
      } else {
        wristbandCards = [{ id: "card", data: [{ play: "Original" }] }];
        storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [buildWristbandSaveRecord("Original", { id: 102 })]);
        activeWristbandSaveId = 102;
        wristbandCards[0].data[0].play = "Unsaved call";
        markWristbandDirty();
      }
      await workspaceSync.startWorkspaceTabLease();
      const pendingConfirmation = () => new Promise((resolve) => { window.finishConfirmation = resolve; });
      if (action === "wristband-save") window.confirmEmptyWristbandSave = pendingConfirmation;
      else if (action === "wristband-save-as") window.showPrompt = pendingConfirmation;
      else if (action === "wristband-duplicate-name") {
        window.showPrompt = async () => "Original";
        window.showChoice = pendingConfirmation;
      } else window.showConfirm = pendingConfirmation;
      if (isScript) window.pendingManualSave = overwriteSavedScript(101);
      else if (action === "wristband-overwrite") window.pendingManualSave = overwriteSavedWristband(102);
      else if (action === "wristband-save") window.pendingManualSave = saveWristband();
      else window.pendingManualSave = saveWristbandAs({ skipEmptyCheck: true });
    }, action);
    await page.waitForFunction(() => typeof window.finishConfirmation === "function");
    await page.evaluate(async (action) => {
      window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
        window.protectedStarted = true;
        await new Promise((resolve) => { window.finishProtected = resolve; });
      }).then(() => "unexpected success", (error) => error.code);
    }, action);
    await page.waitForFunction(() => window.protectedStarted);
    await page.evaluate((action) => {
      if (action === "script-overwrite") scheduleScriptAutosave();
      else scheduleWristbandAutosave();
    }, action);
    expect(await page.evaluate(async () => { window.finishProtected(); return window.protectedOperation; }))
      .toBe("BC_TAB_WRITE_CONFLICT");
    const result = await page.evaluate(async (action) => {
      window.finishConfirmation(action === "wristband-duplicate-name" ? "option1" :
        action === "wristband-save-as" ? "Copy" : true);
      const saved = await window.pendingManualSave;
      const isScript = action === "script-overwrite";
      const records = storageManager.get(isScript ? STORAGE_KEYS.SAVED_SCRIPTS : STORAGE_KEYS.SAVED_WRISTBANDS, []);
      return {
        saved, count: records.length,
        stored: isScript ? records[0].name : records[0].cards[0].data[0].play,
        dirty: isScript ? scriptDirty : wristbandDirty,
      };
    }, action);
    expect(result).toEqual({ saved: false, count: 1, stored: "Original", dirty: true });
  });
}

test("unexpected autosave errors are not mistaken for coordination blocks", async ({ page }) => {
  const message = await page.evaluate(() => {
    window.discardDraftData = () => { throw new Error("unexpected storage failure"); };
    try { scheduleScriptAutosave(); }
    catch (error) { return error.message; }
    return "unexpected success";
  });
  expect(message).toBe("unexpected storage failure");
});
