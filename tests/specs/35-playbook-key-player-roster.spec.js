const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    saveTeamRoster([
      { id: "p1", name: "Alex Smith", number: "1", primaryPosition: "RB" },
      { id: "p2", name: "Alex Smith", number: "2", primaryPosition: "WR" },
      { id: "p3", name: "<Player>", number: "3", primaryPosition: "QB" },
    ]);
    plays = [{ id: "play-1", formation: "Trips", play: "Power", keyPlayer1: "H", keyPlayerName1: "Former Player" }];
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    openPlayEditor(0);
  });
});

test("the editor does not steal focus after the coach selects another field", async ({ page }) => {
  await page.evaluate(() => {
    closePlayEditor();
    openPlayEditor(0);
    document.getElementById("pe-keyPlayer1").focus();
  });
  await page.locator("#pe-keyPlayer1").fill("X");
  await page.waitForTimeout(200);
  await expect(page.locator("#pe-keyPlayer1")).toBeFocused();
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(() => plays[0].keyPlayer1)).toBe("X");
});

test("the editor applies its default focus when focus has not moved", async ({ page }) => {
  await page.evaluate(() => { closePlayEditor(); openPlayEditor(0); });
  const phone = await page.locator("body").evaluate((body) => body.classList.contains("is-phone-screen"));
  const target = phone ? page.locator("#playEditorTitle")
    : page.locator("#playEditorBody :is(input, select, textarea)").first();
  await expect(target).toBeFocused();
});

test("key-player names come from the roster and retain the selected identity", async ({ page }) => {
  const player = page.locator("#pe-keyPlayerName1");
  await expect(player).toHaveValue("legacy");
  await expect(player.locator("option:checked")).toHaveText("Former Player (not linked)");
  await expect(player.locator("option")).toHaveCount(5);
  await expect(player.locator("option[value='roster:p3']")).toHaveText("#3 <Player> (Q)");
  await player.selectOption("roster:p2");
  await page.locator("#pe-keyPlayer1").fill("X");
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(() => ({
    position: plays[0].keyPlayer1, name: plays[0].keyPlayerName1, id: plays[0].keyPlayerRosterId1,
  }))).toEqual({ position: "X", name: "Alex Smith", id: "p2" });
  await expect.poll(async () => page.evaluate(async () => (await storageManager.getPlaybook())[0]?.keyPlayerRosterId1)).toBe("p2");
  const workspace = await page.evaluate(async () => buildCanonicalTeamWorkspace(await storageManager.getAllData()));
  expect(JSON.parse(workspace.playbook)[0].keyPlayerRosterId1).toBe("p2");
  expect(JSON.parse(workspace.teamRoster).find((player) => player.id === "p2").name).toBe("Alex Smith");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(() => { filteredPlays = plays.slice(); openPlayEditor(0); });
  await expect(player).toHaveValue("roster:p2");
});

test("unlinked names survive unrelated edits, but cleared names stay cleared", async ({ page }) => {
  await page.locator("#pe-notes").fill("Keep this note");
  expect(await page.evaluate(() => savePlayEditor({ keepOpen: true }))).toBe(true);
  expect(await page.evaluate(() => plays[0].keyPlayerName1)).toBe("Former Player");
  await page.locator("#pe-keyPlayerName1").selectOption({ label: "No player" });
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(() => ({
    name: plays[0].keyPlayerName1, id: plays[0].keyPlayerRosterId1, position: plays[0].keyPlayer1,
  }))).toEqual({ name: "", id: "", position: "H" });
});

test("saving rejects a roster player removed while the editor is open", async ({ page }) => {
  await page.locator("#pe-keyPlayerName1").selectOption("roster:p2");
  await page.evaluate(() => saveTeamRoster(getTeamRoster().filter((player) => player.id !== "p2")));
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator(".toast-error")).toContainText("That roster player is no longer available or has a duplicate ID.");
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  expect(await page.evaluate(() => plays[0].keyPlayerName1)).toBe("Former Player");
});

test("a team-session change cannot attach the previous team's roster selection", async ({ page }) => {
  await page.locator("#pe-keyPlayerName1").selectOption("roster:p1");
  const saved = await page.evaluate(() => {
    const original = window.getCurrentAuthUser;
    const current = original();
    window.getCurrentAuthUser = () => ({ ...current, teamId: "another-team" });
    try { return savePlayEditor(); }
    finally { window.getCurrentAuthUser = original; }
  });
  expect(saved).toBe(false);
  expect(await page.evaluate(() => plays[0].keyPlayerName1)).toBe("Former Player");
  await expect(page.locator(".toast-error")).toContainText("Your team session changed");
});

test("a new play stores roster identity and variants keep inherited key players read-only", async ({ page }) => {
  await page.evaluate(() => closePlayEditor());
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  await page.evaluate(() => addNewPlay());
  await page.locator("#pe-play").fill("New Call");
  await page.locator("#pe-keyPlayer1").fill("Q");
  await page.locator("#pe-keyPlayerName1").selectOption("roster:p3");
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(() => ({
    name: plays[1].keyPlayerName1, id: plays[1].keyPlayerRosterId1, position: plays[1].keyPlayer1,
  }))).toEqual({ name: "<Player>", id: "p3", position: "Q" });
  await page.evaluate(() => {
    plays[1].personnel = "11";
    plays[1].personnelVariants = [{ id: "alt", personnel: "10", overrides: { formation: "Trips" } }];
    filteredPlays = plays.slice();
    openPlayEditor(1);
  });
  await page.locator("[data-personnel-variant-id='alt']").click();
  await expect(page.locator("#pe-keyPlayerName1")).toBeDisabled();
  await expect(page.locator("#pe-keyPlayer1")).toBeDisabled();
});

test("new plays retain defensive matchup choices after reload", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => { closePlayEditor(); return addNewPlay(); });
  await page.locator("#pe-play").fill("Matchup Call");
  await page.locator("#pe-goodVsMan").check();
  await page.locator("#pe-goodVsBear").check();
  await page.locator("#pe-goodVsOkie").check();
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(async () => {
    const play = (await storageManager.getPlaybook()).find((item) => item.play === "Matchup Call");
    return [play.goodVsMan, play.goodVsBear, play.goodVsOkie];
  })).toEqual([true, true, true]);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    filteredPlays = plays.slice();
    openPlayEditor(filteredPlays.findIndex((play) => play.play === "Matchup Call"));
  });
  await expect(page.locator("#pe-goodVsMan")).toBeChecked();
  await expect(page.locator("#pe-goodVsBear")).toBeChecked();
  await expect(page.locator("#pe-goodVsOkie")).toBeChecked();
});

test("variant changes preserve unsaved fields and inherited fields are read-only", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    closePlayEditor();
    plays[0].personnel = "11";
    plays[0].personnelVariants = [{ id: "alt", personnel: "10", overrides: {} }];
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    openPlayEditor(0);
  });
  await page.locator("#pe-notes").fill("Unsaved base note");
  await page.locator("[data-personnel-variant-id='alt']").click();
  await expect(page.locator("#pe-notes")).toHaveValue("Unsaved base note");
  await expect(page.locator(".toast-warning")).toContainText("Save your current play edits");
  await page.locator("#playEditorOverlay [data-action='addPlayPersonnelVariant']").click();
  await expect(page.locator(".pb-personnel-picker-overlay")).toHaveCount(0);
  expect(await page.evaluate(() => savePlayEditor({ keepOpen: true }))).toBe(true);
  await page.locator("[data-personnel-variant-id='alt']").click();
  await expect(page.locator("#pe-play")).toBeDisabled();
  await expect(page.locator("#pe-type")).toBeDisabled();
  await expect(page.locator("#pe-preferredDown")).toBeDisabled();
  await expect(page.locator("#pe-goodVsMan")).toBeDisabled();
  await expect(page.locator("#pe-playerHidden")).toBeDisabled();
  await expect(page.locator("#pe-formation")).toBeEnabled();
  await page.locator("#pe-formation").fill("Variant formation");
  await page.locator("[data-personnel-variant-id='base']").click();
  await expect(page.locator("#pe-formation")).toHaveValue("Variant formation");
  await expect(page.locator(".toast-warning")).toContainText("Save your current play edits");
  expect(await page.evaluate(() => savePlayEditor({ keepOpen: true }))).toBe(true);
  await page.locator("[data-personnel-variant-id='base']").click();
  expect(await page.evaluate(async () => {
    const play = (await storageManager.getPlaybook())[0];
    return { note: play.notes, formation: play.formation, variant: play.personnelVariants[0].overrides.formation };
  })).toEqual({ note: "Unsaved base note", formation: "Trips", variant: "Variant formation" });
});

test("a personnel picker cannot change a different editor after it opens", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#playEditorOverlay [data-action='addPlayPersonnelVariant']").click();
  await expect(page.locator(".pb-personnel-picker-overlay")).toBeVisible();
  await page.evaluate(() => { closePlayEditor(); addNewPlay(); });
  await page.locator("#pbPersonnelVariantCustom").fill("New Group");
  await page.locator(".pb-personnel-picker-overlay [data-action='custom']").click();
  await expect(page.locator(".toast-warning")).toContainText("The editor or session changed");
  expect(await page.evaluate(() => ({
    pending: _pendingPlayEditorPersonnelVariants,
    packageCreated: getTeamPersonnelPackages().some((pkg) => pkg.personnel === "New Group"),
  }))).toEqual({ pending: null, packageCreated: false });
});

test("a failed team package save does not claim or stage a new variant", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    const original = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES) return false;
      return original.call(this, key, value, options);
    };
  });
  await page.locator("#playEditorOverlay [data-action='addPlayPersonnelVariant']").click();
  await page.locator("#pbPersonnelVariantCustom").fill("New Group");
  await page.locator(".pb-personnel-picker-overlay [data-action='custom']").click();
  await expect(page.locator(".toast-error")).toContainText("team personnel package");
  expect(await page.evaluate(() => ({
    pending: _pendingPlayEditorPersonnelVariants,
    packageCreated: getTeamPersonnelPackages().some((pkg) => pkg.personnel === "New Group"),
  }))).toEqual({ pending: null, packageCreated: false });
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
});

test("a failed game plan tag save keeps the saved play editor open for retry", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    closePlayEditor();
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: "Rivals" });
    filteredPlays = plays.slice();
    openPlayEditor(0);
    window.originalGamePlanSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.GAME_PLAN_TAGS) return false;
      return window.originalGamePlanSet.call(this, key, value, options);
    };
  });
  await page.locator("#pe-notes").fill("Saved play note");
  await page.locator("#pe-gameplan").check();
  expect(await page.evaluate(() => savePlayEditor())).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator(".toast-error")).toContainText("play was saved, but its game plan change");
  expect(await page.evaluate(async () => ({
    note: (await storageManager.getPlaybook())[0].notes,
    tagged: isPlayTaggedForOpponent(plays[0], "Rivals"),
  }))).toEqual({ note: "Saved play note", tagged: false });
  await page.evaluate(() => { storageManager.set = window.originalGamePlanSet; });
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(() => isPlayTaggedForOpponent(plays[0], "Rivals"))).toBe(true);
});

test("an editor cannot apply a game plan checkbox to a different opponent", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    closePlayEditor();
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: "Rivals" });
    filteredPlays = plays.slice();
    openPlayEditor(0);
  });
  await page.locator("#pe-gameplan").check();
  await page.evaluate(() => storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: "Other" }));
  expect(await page.evaluate(() => savePlayEditor())).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator(".toast-error")).toContainText("game plan change could not be confirmed");
  expect(await page.evaluate(() => getGamePlanTags())).toEqual({});
});

test("the editor waits for a confirmed save before closing", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("Confirmed Call");
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  expect(await page.evaluate(() => document.getElementById("playEditorBody").inert)).toBe(true);
  await page.evaluate(() => closePlayEditor());
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await page.evaluate(() => window.finishEditorSave());
  expect(await page.evaluate(() => window.editorSave)).toBe(true);
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Confirmed Call");
});

test("a pending real playbook save blocks a protected operation", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
  await page.locator("#pe-play").fill("Coordinated Call");
  await page.evaluate(() => {
    const original = window._idbSetPlaybookIfUnchanged;
    window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
      window.finishTrackedSave = () => original(...args).then(resolve, reject);
    });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishTrackedSave === "function");
  expect(await page.evaluate(async () => {
    try {
      await workspaceSync.withSingleWorkspaceTab(() => { window.protectedRan = true; });
    } catch (error) {
      return { code: error.code, retryable: error.retryable, ran: Boolean(window.protectedRan) };
    }
  })).toEqual({ code: "BC_TAB_WRITES_PENDING", retryable: true, ran: false });
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await page.evaluate(() => window.finishTrackedSave());
  expect(await page.evaluate(() => window.editorSave)).toBe(true);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Coordinated Call");
  expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "ready"))).toBe("ready");
});

test("the entire editor save blocks protected work before the storage write starts", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    await workspaceSync.startWorkspaceTabLease();
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  expect(await page.evaluate(async () => {
    try { await workspaceSync.withSingleWorkspaceTab(() => "unexpected"); }
    catch (error) { return error.code; }
  })).toBe("BC_TAB_WRITES_PENDING");
  await page.evaluate(() => window.finishEditorSave());
  expect(await page.evaluate(() => window.editorSave)).toBe(true);
  expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "ready"))).toBe("ready");
});

test("admission does not interrupt a save that still needs its nested storage write", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  expect(await page.evaluate(async () => {
    try { await workspaceSync.startWorkspaceTabLease(); }
    catch (error) { return error.code; }
  })).toBe("BC_TAB_WRITES_PENDING");
  await page.evaluate(() => window.finishEditorSave());
  expect(await page.evaluate(() => window.editorSave)).toBe(true);
  await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
  expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "ready"))).toBe("ready");
});

test("a pending delete confirmation blocks protected work and cancellation keeps the play", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    await workspaceSync.startWorkspaceTabLease();
    showConfirm = () => new Promise((resolve) => { window.finishDeleteConfirm = resolve; });
    window.editorDelete = deletePlayFromEditor();
  });
  await page.waitForFunction(() => typeof window.finishDeleteConfirm === "function");
  expect(await page.evaluate(async () => {
    try { await workspaceSync.withSingleWorkspaceTab(() => "unexpected"); }
    catch (error) { return error.code; }
  })).toBe("BC_TAB_WRITES_PENDING");
  await page.evaluate(async () => { window.finishDeleteConfirm(false); await window.editorDelete; });
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Power");
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  expect(await page.evaluate(() => workspaceSync.withSingleWorkspaceTab(() => "ready"))).toBe("ready");
});

test("new-play media attachment remains tracked after the editor closes", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    await workspaceSync.startWorkspaceTabLease();
    closePlayEditor();
    addNewPlay();
    _pendingPlayEditorClips = [{ file: new Blob(["video"]), label: "Clip", originEvidence: null }];
    window.playClips.upload = () => new Promise((resolve) => { window.finishClipUpload = resolve; });
  });
  await page.locator("#pe-play").fill("Play with media");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  await page.waitForFunction(() => typeof window.finishClipUpload === "function");
  expect(await page.evaluate(async () => {
    try { await workspaceSync.withSingleWorkspaceTab(() => "unexpected"); }
    catch (error) { return error.code; }
  })).toBe("BC_TAB_WRITES_PENDING");
  await page.evaluate(() => window.finishClipUpload({ ok: true }));
  await expect.poll(() => page.evaluate(async () => {
    try { return await workspaceSync.withSingleWorkspaceTab(() => "ready"); }
    catch (error) { return error.code; }
  })).toBe("ready");
});

test("new-play media does not report success when its tab lock is lost", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
  await page.evaluate(async () => {
    await workspaceSync.startWorkspaceTabLease();
    closePlayEditor();
    addNewPlay();
    _pendingPlayEditorClips = [{ file: new Blob(["video"]), label: "Clip", originEvidence: null }];
    window.playClips.upload = () => new Promise((resolve) => { window.finishClipUpload = resolve; });
    document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
  });
  await page.locator("#pe-play").fill("Play with media");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  const sibling = await page.context().newPage();
  try {
    await sibling.goto("/offline.html");
    await sibling.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.tabLockLost);
    await page.evaluate(() => window.finishClipUpload({ ok: true }));
    await expect(page.locator(".toast-warning")).toContainText("Media attachment could not be confirmed");
    await expect(page.locator(".toast-success").filter({ hasText: "Media attached to new play" })).toHaveCount(0);
  } finally {
    await sibling.close();
  }
});

test("the editor keeps its changes when a protected operation is active", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    await workspaceSync.startWorkspaceTabLease();
    window.protectedOperation = workspaceSync.withSingleWorkspaceTab(async () => {
      window.protectedStarted = true;
      await new Promise((resolve) => { window.finishProtected = resolve; });
    });
  });
  await page.waitForFunction(() => window.protectedStarted);
  await page.locator("#pe-play").fill("Retained Call");
  expect(await page.evaluate(() => savePlayEditor())).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#pe-play")).toHaveValue("Retained Call");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Power");
  await page.evaluate(async () => { window.finishProtected(); await window.protectedOperation; });
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Retained Call");
});

test("the editor retains its work and reports an uncertain save after lock loss", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
  await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
  await page.locator("#pe-play").fill("Save after lock loss");
  await page.evaluate(() => {
    const original = window._idbSetPlaybookIfUnchanged;
    window._idbSetPlaybookIfUnchanged = (...args) => new Promise((resolve, reject) => {
      window.finishTrackedSave = () => original(...args).then(resolve, reject);
    });
    document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishTrackedSave === "function");
  const sibling = await page.context().newPage();
  try {
    await sibling.goto("/offline.html");
    await sibling.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.tabLockLost);
    await page.evaluate(() => window.finishTrackedSave());
    expect(await page.evaluate(() => window.editorSave)).toBe(false);
    await expect(page.locator("#playEditorOverlay")).toBeVisible();
    await expect(page.locator("#pe-play")).toHaveValue("Save after lock loss");
    await expect(page.locator(".toast-error")).toContainText("The save may have completed");
    expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Power");
    expect(await page.evaluate(() => plays[0].play)).toBe("Power");
  } finally {
    await sibling.close();
  }
});

test("the editor reports an uncertain committed save without starting later sync work", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
  await page.evaluate(() => workspaceSync.startWorkspaceTabLease());
  await page.locator("#pe-play").fill("Committed call");
  await page.evaluate(() => {
    const original = window._idbSetPlaybookIfUnchanged;
    window._idbSetPlaybookIfUnchanged = async (...args) => {
      await original(...args);
      await new Promise((resolve) => { window.finishCommittedSave = resolve; });
    };
    window.syncRequests = 0;
    window.queueCloudAutoPush = () => { window.syncRequests++; };
    document.addEventListener("workspace-tab-lease-lost", () => { window.tabLockLost = true; });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishCommittedSave === "function");
  const sibling = await page.context().newPage();
  try {
    await sibling.goto("/offline.html");
    await sibling.evaluate(() => navigator.locks.request(
      "bcoffense-workspace-tab-lifetime-v1", { steal: true }, () => {},
    ));
    await page.waitForFunction(() => window.tabLockLost);
    await page.evaluate(() => window.finishCommittedSave());
    expect(await page.evaluate(() => window.editorSave)).toBe(false);
    await expect(page.locator(".toast-error")).toContainText("The save may have completed");
    expect(await page.evaluate(async () => ({
      stored: (await storageManager.getPlaybook())[0].play,
      local: plays[0].play,
      syncRequests: window.syncRequests,
    }))).toEqual({ stored: "Committed call", local: "Power", syncRequests: 0 });
    await expect(page.locator("#pe-play")).toHaveValue("Committed call");
  } finally { await sibling.close(); }
});

test("a failed new-play save keeps the editor and can be retried without a duplicate", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => { closePlayEditor(); addNewPlay(); });
  await page.locator("#pe-play").fill("Retry Call");
  const failed = await page.evaluate(async () => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
    try { return await savePlayEditor(); }
    finally { storageManager.setPlaybook = original; }
  });
  expect(failed).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#pe-play")).toHaveValue("Retry Call");
  await expect(page.locator(".toast-error")).toContainText("Could not confirm the playbook was saved");
  expect(await page.evaluate(() => plays.length)).toBe(1);
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(() => plays.filter((play) => play.play === "Retry Call").length)).toBe(1);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).filter((play) => play.play === "Retry Call").length)).toBe(1);
});

test("a failed pending save does not restore an older draft over newer edits", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("First edit");
  await page.evaluate(() => {
    storageManager.setPlaybook = () => new Promise((resolve) => { window.finishEditorSave = () => resolve(false); });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  await page.evaluate(() => {
    document.getElementById("pe-play").value = "Newer edit";
    document.getElementById("pe-keyPlayerName1").value = "roster:p2";
    document.getElementById("pe-goodVsMan").checked = true;
    window.finishEditorSave();
  });
  expect(await page.evaluate(() => window.editorSave)).toBe(false);
  await expect(page.locator("#pe-play")).toHaveValue("Newer edit");
  await expect(page.locator("#pe-keyPlayerName1")).toHaveValue("roster:p2");
  await expect(page.locator("#pe-goodVsMan")).toBeChecked();
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
});

test("cancelling a pending delete does not replace newer draft edits", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("Before confirmation");
  await page.evaluate(() => {
    window.showConfirm = () => new Promise((resolve) => { window.cancelDelete = () => resolve(false); });
    window.editorDelete = deletePlayFromEditor();
  });
  await page.waitForFunction(() => typeof window.cancelDelete === "function");
  await page.locator("#pe-play").fill("After confirmation opened");
  await page.locator("#pe-keyPlayerName1").selectOption("roster:p2");
  await page.evaluate(async () => { window.cancelDelete(); await window.editorDelete; });
  await expect(page.locator("#pe-play")).toHaveValue("After confirmation opened");
  await expect(page.locator("#pe-keyPlayerName1")).toHaveValue("roster:p2");
  expect(await page.evaluate(() => plays[0].play)).toBe("Power");
});

test("an uncertain completed new-play save keeps its editor and draft visible", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    closePlayEditor();
    addNewPlay();
  });
  await page.locator("#pe-play").fill("Uncertain new call");
  expect(await page.evaluate(async () => {
    const coordinator = window.workspaceTabCoordinator;
    const original = coordinator.trackWorkspaceWriter;
    coordinator.trackWorkspaceWriter = async (operation) => {
      // Restore the normal writer before the editor reaches nested writes.
      coordinator.trackWorkspaceWriter = original;
      await original(operation);
      throw Object.assign(new Error("lost after save"), { code: "BC_TAB_LOCK_LOST" });
    };
    try {
      return await savePlayEditor({ keepOpen: true });
    } finally {
      coordinator.trackWorkspaceWriter = original;
    }
  })).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#pe-play")).toHaveValue("Uncertain new call");
  await expect(page.locator(".toast-error")).toContainText("The save may have completed");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).filter((play) => play.play === "Uncertain new call").length)).toBe(1);
});

test("an uncertain completed delete keeps the draft visible for review", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("Unsaved draft");
  const deleteCommitted = await page.evaluate(async () => {
    const originalConfirm = window.showConfirm;
    const coordinator = window.workspaceTabCoordinator;
    const original = coordinator.trackWorkspaceWriter;
    let completed = false;
    window.showConfirm = async () => true;
    coordinator.trackWorkspaceWriter = async (operation) => {
      // Restore normal tracking before the delete reaches nested writes.
      coordinator.trackWorkspaceWriter = original;
      const result = await original(operation);
      if (result !== true) return result;
      completed = true;
      throw Object.assign(new Error("lost after delete"), { code: "BC_TAB_LOCK_LOST" });
    };
    try {
      // Start the outer write in this call so queued startup work cannot claim the stub.
      await deletePlayFromEditor();
      return completed;
    } finally {
      coordinator.trackWorkspaceWriter = original;
      window.showConfirm = originalConfirm;
    }
  });
  expect(deleteCommitted).toBe(true);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#pe-play")).toHaveValue("Unsaved draft");
  await expect(page.locator(".toast-error")).toContainText("may have completed");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).length)).toBe(0);
});

test("a confirmed save does not close a re-rendered editor", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("Saved before rerender");
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  await page.evaluate(() => {
    _populateEditorForm(plays[0], false);
    document.getElementById("pe-play").value = "New rendered draft";
    window.finishEditorSave();
  });
  expect(await page.evaluate(() => window.editorSave)).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#pe-play")).toHaveValue("New rendered draft");
  await expect(page.locator(".toast-warning")).toContainText("newer editor changes");
});

test("a confirmed save leaves newer editor changes open for review", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("Saved version");
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  await page.evaluate(() => {
    document.getElementById("pe-play").value = "Newer unsaved version";
    window.finishEditorSave();
  });
  expect(await page.evaluate(() => window.editorSave)).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#pe-play")).toHaveValue("Newer unsaved version");
  await expect(page.locator(".toast-warning")).toContainText("newer editor changes");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Saved version");
});

for (const kind of ["diagram", "clip"]) {
  test(`new-play ${kind} preparation cannot be interrupted by save or editor changes`, async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
    await page.evaluate((kind) => {
      closePlayEditor();
      window.attachedMedia = [];
      if (kind === "diagram") {
        window.playImages.compress = () => new Promise((resolve) => {
          window.finishMediaPreparation = () => resolve(new Blob(["diagram"], { type: "image/png" }));
        });
        window.playImages.set = async () => {};
        window.playImages.pushRemote = async (play, blob) => {
          window.attachedMedia.push({ play: play.play, bytes: await blob.text() });
          return { ok: true };
        };
      } else {
        window.playClips.canManage = () => true;
        window.showPrompt = () => new Promise((resolve) => {
          window.finishMediaPreparation = () => resolve("Film");
        });
        window.playClips.upload = async (play, file, label) => {
          window.attachedMedia.push({ play: play.play, bytes: await file.text(), label });
          return { ok: true };
        };
      }
      addNewPlay();
    }, kind);
    await page.locator("#pe-play").fill("New Call");
    await page.locator(kind === "diagram" ? "#peImageFile" : "#peClipFile").setInputFiles({
      name: kind === "diagram" ? "image.png" : "clip.mp4",
      mimeType: kind === "diagram" ? "image/png" : "video/mp4",
      buffer: Buffer.from(kind === "diagram" ? "source" : "video"),
    });
    await page.waitForFunction(() => typeof window.finishMediaPreparation === "function");
    expect(await page.evaluate(async () => {
      const saved = await savePlayEditor();
      closePlayEditor();
      openPlayEditor(0);
      addNewPlay();
      return { saved, count: plays.length };
    })).toEqual({ saved: false, count: 1 });
    await expect(page.locator("#playEditorOverlay")).toBeVisible();
    await expect(page.locator("#pe-play")).toHaveValue("New Call");
    await page.evaluate(() => window.finishMediaPreparation());
    await expect.poll(() => page.evaluate(() => _playEditorPreparingMedia)).toBe(false);
    expect(await page.evaluate(() => savePlayEditor())).toBe(true);
    await expect.poll(() => page.evaluate(() => window.attachedMedia)).toEqual([
      kind === "diagram"
        ? { play: "New Call", bytes: "diagram" }
        : { play: "New Call", bytes: "video", label: "Film" },
    ]);
  });

  test(`new-play ${kind} preparation releases the editor after ${kind === "clip" ? "cancellation" : "failure"}`, async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
    await page.evaluate((kind) => {
      closePlayEditor();
      if (kind === "diagram") {
        window.playImages.compress = async () => { throw new Error("Preparation failed"); };
      } else {
        window.playClips.canManage = () => true;
        window.showPrompt = async () => null;
      }
      addNewPlay();
    }, kind);
    await page.locator("#pe-play").fill("Without media");
    await page.locator(kind === "diagram" ? "#peImageFile" : "#peClipFile").setInputFiles({
      name: kind === "diagram" ? "image.png" : "clip.mp4",
      mimeType: kind === "diagram" ? "image/png" : "video/mp4",
      buffer: Buffer.from("source"),
    });
    await expect.poll(() => page.evaluate(() => _playEditorPreparingMedia)).toBe(false);
    expect(await page.evaluate(() => savePlayEditor())).toBe(true);
    await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  });

  for (const originalEditor of ["new", "existing"]) {
    test(`a late ${kind} file selection from an ${originalEditor} play cannot attach to another editor`, async ({ page }) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
      await page.evaluate(({ kind, originalEditor }) => {
        closePlayEditor();
        window.unexpectedMediaWork = 0;
        window.playImages.compress = async () => { window.unexpectedMediaWork++; return new Blob(["image"]); };
        window.playClips.canManage = () => true;
        window.showPrompt = async () => { window.unexpectedMediaWork++; return "Clip"; };
        if (originalEditor === "new") addNewPlay();
        else openPlayEditor(0);
        window.oldMediaInput = document.getElementById(kind === "diagram" ? "peImageFile" : "peClipFile");
        closePlayEditor();
        addNewPlay();
        const selection = new DataTransfer();
        selection.items.add(new File(["old file"], kind === "diagram" ? "old.png" : "old.mp4"));
        window.oldMediaInput.files = selection.files;
        window.oldMediaInput.dispatchEvent(new Event("change"));
      }, { kind, originalEditor });
      await expect(page.locator(".toast-warning")).toContainText("Keep the original file");
      expect(await page.evaluate(() => ({
        image: Boolean(_pendingPlayEditorImage),
        clips: _pendingPlayEditorClips.length,
        preparing: _playEditorPreparingMedia,
        work: window.unexpectedMediaWork,
      }))).toEqual({ image: false, clips: 0, preparing: false, work: 0 });
    });
  }
}

test("editor navigation waits for the current play to be saved", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    plays.push({ id: "play-2", play: "Next Call" });
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    openPlayEditor(0);
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
  });
  await page.locator("#pe-play").fill("Updated Call");
  await page.evaluate(() => { window.editorNavigation = playEditorNext(); });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  await expect(page.locator("#pe-play")).toHaveValue("Updated Call");
  await page.evaluate(() => window.finishEditorSave());
  await page.evaluate(() => window.editorNavigation);
  await expect(page.locator("#pe-play")).toHaveValue("Next Call");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Updated Call");
});

test("editor navigation keeps its original destination when saving changes sort order", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    plays = [{ id: "a", play: "Alpha" }, { id: "b", play: "Bravo" }, { id: "c", play: "Charlie" }];
    await storageManager.setPlaybook(plays);
    currentSortColumn = "play";
    currentSortDirection = "asc";
    filterPlays();
    openPlayEditor(0);
  });
  await page.locator("#pe-play").fill("Zulu");
  await page.evaluate(() => playEditorNext());
  await expect(page.locator("#pe-play")).toHaveValue("Bravo");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Zulu");
});

test("an orphaned script play cannot be saved as an accidental new play", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    closePlayEditor();
    openPlayEditorForPlay({ id: "missing", seasonMediaIsolated: true, play: "Missing" });
  });
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  await expect(page.locator(".toast-warning")).toContainText("script copy was not added");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.id))).toEqual(["play-1"]);
});

test("cancelling an edited play requires confirmation and protects newer editor changes", async ({ page }) => {
  await page.locator("#pe-notes").fill("Unsaved work");
  await page.evaluate(() => {
    showConfirm = () => new Promise((resolve) => { window.finishDiscard = resolve; });
  });
  await page.locator("#playEditorOverlay [data-action='requestClosePlayEditor']").click();
  await page.waitForFunction(() => typeof window.finishDiscard === "function");
  await page.evaluate(() => window.finishDiscard(false));
  await expect(page.locator("#pe-notes")).toHaveValue("Unsaved work");
  await page.locator("#playEditorOverlay [data-action='requestClosePlayEditor']").click();
  await page.locator("#pe-notes").fill("Newer work");
  await page.evaluate(() => window.finishDiscard(true));
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#pe-notes")).toHaveValue("Newer work");
  await expect(page.locator(".toast-warning")).toContainText("editor or session changed");
  await page.locator("#playEditorOverlay [data-action='requestClosePlayEditor']").click();
  await page.evaluate(() => window.finishDiscard(true));
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
});

test("a session change during a play save does not update the new session's in-memory playbook", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    const originalSave = storageManager.setPlaybook;
    const originalUser = window.getCurrentAuthUser;
    storageManager.setPlaybook = async (...args) => {
      const saved = await originalSave.apply(storageManager, args);
      window.getCurrentAuthUser = () => ({ ...originalUser(), username: "other-coach" });
      return saved;
    };
  });
  await page.locator("#pe-play").fill("Saved before session change");
  expect(await page.evaluate(() => savePlayEditor())).toBe(false);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator(".toast-warning")).toContainText("session changed");
  expect(await page.evaluate(() => plays[0].play)).toBe("Power");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Saved before session change");
});

test("failed editor saves do not navigate or delete the current play", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(async () => {
    plays.push({ id: "play-2", play: "Next Call" });
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    openPlayEditor(0);
    window.originalEditorSave = storageManager.setPlaybook;
    window.originalEditorConfirm = showConfirm;
    storageManager.setPlaybook = async () => false;
    showConfirm = async () => true;
  });
  await page.locator("#pe-play").fill("Unconfirmed Call");
  await page.evaluate(() => playEditorNext());
  await expect(page.locator("#pe-play")).toHaveValue("Unconfirmed Call");
  await expect(page.locator(".toast-error")).toContainText("Could not confirm the playbook was saved");
  await page.evaluate(() => deletePlayFromEditor());
  expect(await page.evaluate(() => plays.map((play) => play.id))).toEqual(["play-1", "play-2"]);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await page.evaluate(() => {
    storageManager.setPlaybook = window.originalEditorSave;
    showConfirm = window.originalEditorConfirm;
  });
});

test("deleting a play waits for the storage commit before closing", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.evaluate(() => {
    showConfirm = async () => true;
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    window.editorDelete = deletePlayFromEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await page.evaluate(() => window.finishEditorSave());
  await page.evaluate(() => window.editorDelete);
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([]);
});

for (const action of ["save", "delete"]) {
  test(`a stale editor cannot ${action} over another tab's saved playbook`, async ({ page }) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await sibling.evaluate(async () => {
        const other = await storageManager.getPlaybook();
        other[0].play = "Other tab";
        if (!await storageManager.setPlaybook(other)) throw new Error("Could not save the competing playbook.");
      });
      await page.locator("#pe-play").fill("My unsaved edit");
      const result = await page.evaluate(async (operation) => {
        const sentinel = JSON.stringify([{ id: "legacy-copy" }]);
        localStorage.setItem(STORAGE_KEYS.PLAYBOOK, sentinel);
        let queued = 0;
        const originalQueue = window.queueCloudAutoPush;
        const originalConfirm = showConfirm;
        window.queueCloudAutoPush = () => { queued += 1; };
        showConfirm = async () => true;
        try {
          if (operation === "save") await savePlayEditor();
          else await deletePlayFromEditor();
          return {
            stored: (await storageManager.getPlaybook())[0].play,
            inMemory: plays[0].play,
            legacy: localStorage.getItem(STORAGE_KEYS.PLAYBOOK),
            queued,
          };
        } finally {
          window.queueCloudAutoPush = originalQueue;
          showConfirm = originalConfirm;
        }
      }, action);
      expect(result).toEqual({
        stored: "Other tab",
        inMemory: "Power",
        legacy: JSON.stringify([{ id: "legacy-copy" }]),
        queued: 0,
      });
      await expect(page.locator("#playEditorOverlay")).toBeVisible();
      await expect(page.locator("#pe-play")).toHaveValue("My unsaved edit");
      await expect(page.locator(".toast-error")).toContainText("The playbook changed while this editor was open");
    } finally {
      await sibling.close();
    }
  });
}

test("simultaneous guarded playbook writes admit only one tab", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated same-origin tabs.");
  const sibling = await page.context().newPage();
  try {
    await sibling.goto("/offline.html");
    await sibling.addScriptTag({ url: "/js/utils.js" });
    await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await sibling.addScriptTag({ url: "/js/storage.js" });
    const expected = await page.evaluate(async () => JSON.stringify(await storageManager.getPlaybook()));
    const attempt = (tab, label) => tab.evaluate(async ({ expectedJson, name }) => {
      const candidate = JSON.parse(expectedJson);
      candidate[0].play = name;
      try {
        return await storageManager.setPlaybook(candidate, { expectedPlaybookJson: expectedJson }) ? "saved" : "failed";
      } catch (error) {
        return error.code;
      }
    }, { expectedJson: expected, name: label });
    const results = await Promise.all([attempt(page, "First"), attempt(sibling, "Second")]);
    expect(results.sort()).toEqual(["BC_PLAYBOOK_WRITE_CONFLICT", "saved"]);
    expect(["First", "Second"]).toContain(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play));
  } finally {
    await sibling.close();
  }
});

test("a post-commit failure reports that the playbook was saved", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("Saved before sync error");
  const result = await page.evaluate(async () => {
    const original = window.queueCloudAutoPush;
    window.queueCloudAutoPush = () => { throw new Error("Sync queue unavailable"); };
    try {
      return {
        saved: await savePlayEditor(),
        stored: (await storageManager.getPlaybook())[0].play,
        inMemory: plays[0].play,
      };
    } finally {
      window.queueCloudAutoPush = original;
    }
  });
  expect(result).toEqual({ saved: false, stored: "Saved before sync error", inMemory: "Power" });
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator(".toast-error")).toContainText("was saved on this device");
});

test("a completed save does not overwrite in-memory changes made while it was pending", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated local storage fixture.");
  await page.locator("#pe-play").fill("Editor change");
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishEditorSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    window.editorSave = savePlayEditor();
  });
  await page.waitForFunction(() => typeof window.finishEditorSave === "function");
  await page.evaluate(() => {
    plays[0].play = "Concurrent local change";
    window.finishEditorSave();
  });
  expect(await page.evaluate(() => window.editorSave)).toBe(false);
  expect(await page.evaluate(() => plays[0].play)).toBe("Concurrent local change");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Editor change");
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator(".toast-warning")).toContainText("local playbook changes occurred during the save");
});

test("clip title and optional Lid and Trash groups work for new uploads and saved film", async ({ page }) => {
  await page.route("**/clips/file?**", (route) => route.fulfill({ contentType: "video/mp4", body: "saved" }));
  await page.evaluate(() => {
    closePlayEditor();
    plays = ["F-Lid", "LID", "Y-Lid", "Trash", "H-Trash", "Solid", "Lid Screen"].map((play, i) =>
      ({ play, id: String(i + 1), mediaId: "film-" + i, formation: "Trips", series: i < 3 ? "Opening" : "" }));
    filteredPlays = plays.slice();
    window.sentFilm = [];
    window.encodedFilm = 0;
    Object.assign(window.playClips, {
      canManage: () => true,
      list: async () => [{ id: "old", label: "Saved film" }],
      listForSig: async (sig) => sig === "film-4" ? [{}, {}, {}] : [],
      prepareSilentVideoUpload: async (file) => {
        window.encodedFilm++;
        return { uploadFile: file };
      },
      uploadPreparedWithRetryForSig: async (sig, prepared, label) => {
        window.sentFilm.push([sig, label, await prepared.uploadFile.text()]);
        return { ok: true };
      },
    });
    openPlayEditor(0);
  });
  await expect(page.locator("[data-clip-copy]")).toBeVisible();
  await page.locator("#peClipFile").setInputFiles({
    name: "F-Lid vs. Bears.mp4", mimeType: "video/mp4", buffer: Buffer.from("new"),
  });
  const modal = page.locator(".custom-modal-overlay.visible");
  await expect(modal.locator(".custom-modal-input")).toHaveValue("F-Lid vs. Bears");
  await modal.locator(".custom-modal-input").fill("Week 2");
  await expect(modal.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await modal.getByLabel(/All Lid/).check();
  await modal.getByLabel(/All Trash/).check();
  await modal.getByLabel(/Series · Opening/).check();
  await modal.getByText("Review 4 additional plays").click();
  await expect(modal.locator(".pb-clip-groups li")).toHaveCount(4);
  await modal.getByRole("button", { name: "Upload" }).click();
  await expect.poll(() => page.evaluate(() => window.sentFilm.slice().sort())).toEqual(
    [0, 1, 2, 3].map((i) => ["film-" + i, "Week 2", "new"]),
  );
  await page.locator("[data-clip-copy]").click();
  await expect(modal.locator(".custom-modal-input")).toHaveValue("Saved film");
  await modal.getByLabel(/All Trash/).check();
  await modal.getByRole("button", { name: "Copy", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.sentFilm.slice(4))).toEqual([["film-3", "Saved film", "saved"]]);
  expect(await page.evaluate(() => window.encodedFilm)).toBe(1);
});

test("pending group film requires a fresh selection after a new play is renamed", async ({ page }) => {
  await page.evaluate(() => {
    closePlayEditor();
    window.playClips.canManage = () => true;
    addNewPlay();
  });
  await page.locator("#pe-play").fill("Power");
  await page.locator("#peClipFile").setInputFiles({
    name: "Power.mov", mimeType: "video/quicktime", buffer: Buffer.from("film"),
  });
  const modal = page.getByRole("dialog", { name: "Add Clip", exact: true });
  await modal.getByLabel(/All Power/).check();
  await modal.getByRole("button", { name: "Add Clip" }).click();
  await expect(page.locator("[data-pending-clip-idx]")).toBeVisible();
  await page.locator("#pe-play").fill("Counter");
  expect(await page.evaluate(() => savePlayEditor())).toBe(false);
  await expect(page.locator("#pe-play")).toHaveValue("Counter");
  expect(await page.evaluate(() => plays.length)).toBe(1);
  await page.locator("[data-pending-clip-remove]").click();
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
});

test("film matching excludes ambiguous media IDs, signals and unrelated gap names", async ({ page }) => {
  expect(await page.evaluate(() => {
    plays = ["A Gap", "B Gap", "A Gap", "A Gap", "A Gap", "A Gap"].map((play, i) => ({
      id: String(i), play, mediaId: ["source", "wrong", "shared", "shared", "signals/other", "correct"][i],
    }));
    return _playEditorClipGroups(plays[0], false).flatMap((g) => g.targets);
  })).toEqual(["correct"]);
});

test("saved film rejects partial video responses and a destination changed during preflight", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const source = plays[0];
    const target = { id: "p2", play: "Power", formation: "Trips" };
    plays.push(target);
    const api = window.playClips;
    let writes = 0;
    const sig = api.sigForPlay(target);
    const clip = {
      label: "Film", targets: [sig],
      review: {
        source: _playEditorClipIdentity(source),
        recipients: [[sig, _playEditorClipRecipient(target)]],
      },
    };
    const saved = { id: "saved", size: 4 };
    const originalFetch = window.fetch;
    try {
      api.uploadPreparedWithRetryForSig = async () => { writes++; return { ok: true }; };
      api.listForSig = async () => { target.play = "Changed"; return []; };
      const video = new Blob(["film"], { type: "video/mp4" });
      window.fetch = async () => new Response(video, { status: 206 });
      const partial = await _uploadPlayEditorClip(source, clip, () => {}, saved).catch((error) => error.message);
      window.fetch = async () => new Response(video);
      const changed = await _uploadPlayEditorClip(source, clip, () => {}, saved);
      return { partial, changed, writes };
    } finally {
      window.fetch = originalFetch;
    }
  });
  expect(result.partial).toContain("complete saved clip");
  expect(result.changed.ok).toBe(false);
  expect(result.writes).toBe(0);
});

test("new play group clips upload to the saved ID and the reviewed play only", async ({ page }) => {
  await page.evaluate(() => {
    closePlayEditor();
    window.groupFilmUploads = [];
    Object.assign(window.playClips, {
      canManage: () => true,
      listForSig: async () => [],
      prepareSilentVideoUpload: async (uploadFile) => ({ uploadFile }),
      uploadPreparedWithRetryForSig: async (sig, prepared, label, options) => {
        options.beforeSend();
        window.groupFilmUploads.push({ sig, label, key: options.idempotencyKey });
        return { ok: true };
      },
    });
    addNewPlay();
  });
  await page.locator("#pe-play").fill("Power");
  await page.locator("#pe-formation").fill("Bunch");
  await page.locator("#peClipFile").setInputFiles({
    name: "Install.mp4", mimeType: "video/mp4", buffer: Buffer.from("film"),
  });
  const modal = page.getByRole("dialog", { name: "Add Clip", exact: true });
  await modal.getByLabel(/All Power/).check();
  await modal.getByRole("button", { name: "Add Clip" }).click();
  await expect(page.locator("[data-pending-clip-idx]")).toBeVisible();
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  await expect.poll(() => page.evaluate(() => window.groupFilmUploads.length)).toBe(2);
  const result = await page.evaluate(() => ({
    uploads: window.groupFilmUploads,
    expected: plays.map((p) => window.playClips.sigForPlay(p)).sort(),
  }));
  expect(result.uploads.map((item) => item.sig).sort()).toEqual(result.expected);
  expect(new Set(result.uploads.map((item) => item.key)).size).toBe(2);
  for (const item of result.uploads) {
    expect(item.key).toMatch(/^group-clip-/);
    expect(item.label).toBe("Install");
  }
});

test("family hashtags toggle multiple memberships and filter staff rows and cards by exact category", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await page.evaluate(async () => {
    closePlayEditor();
    plays = [
      { id: "p1", formation: "Trips Right", play: "F-Lid", playFamily: "Quick game", playSubfamily: "Fast", formationFamily: "Spread", series: "Opener" },
      { id: "p2", formation: "Trips Left", play: "Y-Lid", playFamily: "Lid", playSubfamily: "Boundary" },
      { id: "p3", formation: "Bunch", play: "Mesh", playFamily: "Lid Screen", series: "Lid" },
    ];
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    invalidateFilterCache();
    openPlayEditor(0);
  });
  const editor = page.locator("#playEditorBody");
  const tag = (label) => editor.getByRole("button", { name: label, exact: true });
  await tag("Play Family #Lid").click();
  await tag("Play Subfamily #Boundary").click();
  await tag("Play Subfamily #Fast").click();
  await expect(tag("Play Subfamily #Fast")).toHaveAttribute("aria-pressed", "false");
  await editor.locator("#pe-add-playSubfamily").fill("Boundary, #Fast, #fast");
  await tag("Add Play Subfamily tag").click();
  await expect(tag("Play Subfamily #Fast")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0])).toMatchObject({
    playFamily: "Quick game,Lid", playSubfamily: "Boundary,Fast",
  });
  const first = page.locator("#playbookTable tbody tr[data-idx='0']:visible, #pbCards .pb-card[data-idx='0']:visible").first();
  const chip = (label) => first.getByRole("button", { name: label, exact: true });
  await expect(first.locator(".pb-group-chip")).toHaveCount(6);
  await expect(first.locator(".pb-group-chip").first()).toBeVisible();
  await chip("Play Family #Lid").click();
  await expect(chip("Play Family #Lid")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => filteredPlays.map((p) => p.id))).toEqual(["p1", "p2"]);
  await chip("Play Subfamily #Fast").click();
  await expect(chip("Play Subfamily #Fast")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => filteredPlays.length)).toBe(1);
  await expect(page.locator('#pbActivePills [data-layer="playGroup"].pb-pill')).toHaveCount(2);
  await page.evaluate(() => {
    const state = _captureFilterState();
    clearFilters();
    _pbRestoreCollectionExtraFilters(state);
    filterPlays();
  });
  expect(await page.evaluate(() => filteredPlays.length)).toBe(1);
  await chip("Play Subfamily #Fast").click();
  await expect.poll(() => page.evaluate(() => filteredPlays.length)).toBe(2);
  await page.evaluate(() => clearFilters());
  await expect.poll(() => page.evaluate(() => filteredPlays.length)).toBe(3);
  await page.locator("#searchPlay").fill("#Quick game #Fast");
  await expect.poll(() => page.evaluate(() => filteredPlays.map((p) => p.id))).toEqual(["p1"]);
});

test("formation types normalize aliases and suggest existing calls and tags separately", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await page.evaluate(async () => {
    closePlayEditor();
    plays = [
      { id: "p1", formation: "Ace", play: "Power", formationFamily: "Spread" },
      { id: "p2", formation: "Rocket Right", play: "Mesh", basePlay: "Shallow Cross", formationFamily: "3 X 1", playFamily: "Quick Game" },
    ];
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    invalidateFilterCache();
    openPlayEditor(0);
  });
  const editor = page.locator("#playEditorBody");
  const use = (name) => editor.getByRole("button", { name: "Use " + name, exact: true });
  const concept = editor.locator("#pe-basePlay");
  await concept.fill("Shalow Cross");
  await expect(concept).toHaveValue("Shalow Cross");
  await use("Shallow Cross").click();
  await expect(concept).toHaveValue("Shallow Cross");
  await expect(editor.locator("#pe-playFamily")).toHaveValue("");
  await editor.locator("#pe-formation").fill("Roket");
  await use("Rocket Right").click();
  await expect(editor.locator("#pe-formation")).toHaveValue("Rocket Right");
  await editor.getByRole("button", { name: "Formation Type #Spread" }).click();
  const type = editor.locator("#pe-add-formationFamily");
  await type.fill("Roket");
  await expect(use("Rocket Right")).toHaveCount(0);
  await type.fill("Trps");
  await use("Trips (3x1)").click();
  await expect(editor.locator("#pe-formationFamily")).toHaveValue("Trips (3x1)");
  await type.fill("Trips, 3 × 1, #doubles, 2X2");
  const family = editor.locator("#pe-add-playFamily");
  await family.fill("Run, Quik Gam");
  await use("Quick Game").click();
  await expect(editor.locator("#pe-playFamily")).toHaveValue("Run,Quick Game");
  await family.fill("Run, #quick  GAME, Quick Game, Trips");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  const result = await page.evaluate(async () => {
    const saved = await storageManager.getPlaybook();
    const parsed = ["Formation Family", "Formation Type"].map((header) =>
      parseCSV("Formation,Play," + header + "\nTrips Right,Power,3x1").plays[0]);
    return { saved, parsed, groups: _playEditorClipGroups(saved[0], false) };
  });
  expect(result.saved[0]).toMatchObject({
    formation: "Rocket Right", basePlay: "Shallow Cross", formationFamily: "Trips (3x1),Doubles (2x2)", playFamily: "Run,Quick Game,Trips",
  });
  for (const play of result.parsed) expect(play).toMatchObject({ formation: "Trips Right", formationFamily: "Trips (3x1)" });
  expect(result.groups.filter((g) => g.targets.length)).toHaveLength(2);
  await page.locator("#searchPlay").fill("#3 × 1");
  await expect.poll(() => page.evaluate(() => filteredPlays.length)).toBe(2);
});

test("add multiple tags to one play one at a time and remove only one after reopening", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await page.evaluate(async () => {
    closePlayEditor();
    plays = [{ id: "one", formation: "Ace", play: "Power" }];
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    invalidateFilterCache();
    openPlayEditor(0);
  });
  const editor = page.locator("#playEditorBody");
  const family = editor.locator("#pe-add-playFamily");
  await family.fill("Lid");
  await editor.getByRole("button", { name: "Add Play Family tag" }).click();
  await expect(family).toHaveValue("");
  await family.fill("Trash");
  await family.press("Enter");
  await family.fill("#LID");
  await family.press("Enter");
  await expect(editor.locator(".pb-group-selected [data-group-key=playFamily]")).toHaveCount(2);
  await editor.locator("#pe-add-playSubfamily").fill("Fast, Boundary");
  await editor.locator("#pe-add-series").fill("Opener, Week 1");
  await editor.getByRole("button", { name: "Formation Type #Trips (3x1)" }).click();
  await editor.getByRole("button", { name: "Formation Type #Doubles (2x2)" }).click();
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0])).toMatchObject({
    playFamily: "Lid,Trash", playSubfamily: "Fast,Boundary", series: "Opener,Week 1", formationFamily: "Trips (3x1),Doubles (2x2)",
  });
  await page.evaluate(() => openPlayEditor(0));
  await editor.getByRole("button", { name: "Play Family #Lid", exact: true }).click();
  await family.fill("Screen");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0])).toMatchObject({
    playFamily: "Trash,Screen", playSubfamily: "Fast,Boundary", series: "Opener,Week 1",
  });
});

test("constraint preview shows distinct exact answers without editing saved links", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await page.evaluate(async () => {
    closePlayEditor();
    plays = [
      { id: "source", play: "Power", constraint1: "Power", oppositeId: "mirror" },
      { id: "mirror", play: "Power Left", oppositeId: "source" },
      { id: "answer", play: "Flood", basePlay: "Boot Right" },
      { id: "second", play: "Sail", oneWord: "Boot Right" },
    ];
    await storageManager.setPlaybook(plays);
    filteredPlays = plays.slice();
    invalidatePlaybookRuntimeIndex();
    openPlayEditor(0);
  });
  const preview = page.locator("#peConstraintMatches");
  await expect(preview).toContainText("Power — no matching play");
  await page.locator("#pe-constraint1").fill("boot  RIGHT");
  await expect(preview).toContainText("2 matches · Flood, Sail");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0])).toMatchObject({
    constraint1: "Power", oppositeId: "mirror",
  });
});
