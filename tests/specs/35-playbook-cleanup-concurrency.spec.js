const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    plays = [
      { id: "p1", type: "Run", formation: "Trips", play: "Power" },
      { id: "p2", type: "Pass", formation: "trips", play: "Mesh" },
    ];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    filteredPlays = plays.slice();
    await openPlaybookSanitize();
    setPlaybookSanitizeField("notes");
  });
  await expect(page.locator("#playbookSanitizeOverlay")).toBeVisible();
});

test("debounced changes are saved together and closing flushes an active input", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    window.cleanupWrites = 0;
    storageManager.setPlaybook = (data, options) => {
      window.cleanupWrites++;
      return original.call(storageManager, data, options);
    };
    for (const [index, value] of [[0, "First"], [1, "Second"]]) {
      const input = document.getElementById(`pbSanitizeInput-${index}`);
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await expect.poll(() => page.evaluate(() => hasUnsavedPlaybookCleanup())).toBe(false);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.notes))).toEqual(["First", "Second"]);
  expect(await page.evaluate(() => window.cleanupWrites)).toBe(1);
  await page.evaluate(() => setPlaybookSanitizeHide(false));
  const input = page.locator("#pbSanitizeInput-0");
  await input.fill("Final edit");
  expect(await page.evaluate(() => hasUnsavedPlaybookCleanup())).toBe(true);
  await page.evaluate(() => closePlaybookSanitize());
  await expect(page.locator("#playbookSanitizeOverlay")).not.toBeVisible();
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Final edit");
});

test("Escape saves the focused cleanup input before releasing the dialog", async ({ page }) => {
  const overlay = page.locator("#playbookSanitizeOverlay");
  await expect(overlay).toHaveAttribute("data-layer-escape", "managed");
  const input = page.locator("#pbSanitizeInput-0");
  await input.fill("Saved by Escape");
  await page.keyboard.press("Escape");
  await expect(overlay).not.toBeVisible();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Saved by Escape");
});

test("Escape keeps cleanup open and locked when its save fails", async ({ page }) => {
  await page.evaluate(() => {
    window.originalCleanupSave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  const overlay = page.locator("#playbookSanitizeOverlay");
  await page.locator("#pbSanitizeInput-0").fill("Retry after Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("Could not confirm");
  await expect(overlay).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  expect(await page.evaluate(() => hasUnsavedPlaybookCleanup())).toBe(true);
  await page.evaluate(() => { storageManager.setPlaybook = window.originalCleanupSave; });
  await page.keyboard.press("Escape");
  await expect(overlay).not.toBeVisible();
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Retry after Escape");
});

test("cleanup cannot switch to relationships until pending field edits save", async ({ page }) => {
  await page.evaluate(() => {
    window.originalCleanupSave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  await page.locator("#pbSanitizeInput-0").fill("Pending note");
  await page.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("Could not confirm");
  await expect(page.locator("#playbookSanitizeField")).toHaveValue("notes");
  await expect(page.locator("#playbookSanitizeRelationFilters")).not.toBeVisible();
  await page.evaluate(() => { storageManager.setPlaybook = window.originalCleanupSave; });
  await page.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await expect(page.locator("#playbookSanitizeRelationFilters")).toBeVisible();
  expect((await page.evaluate(async () => await storageManager.getPlaybook()))[0].notes).toBe("Pending note");
});

test("nested play editor returns to the cleanup layer and keeps its lock", async ({ page }) => {
  const cleanup = page.locator("#playbookSanitizeOverlay");
  const edit = cleanup.locator('[data-action="openPlayEditorFromSanitize"][data-arg="0"]');
  await edit.focus();
  await page.evaluate(async () => {
    _playEditorSaving = true;
    await openPlayEditorFromSanitize("0");
    _playEditorSaving = false;
  });
  await expect(cleanup).toBeVisible();
  await expect(edit).toBeFocused();
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await edit.click();
  const editor = page.locator("#playEditorOverlay");
  await expect(editor).toBeVisible();
  await expect(cleanup).not.toBeVisible();
  expect(await page.evaluate(() => getActiveLayerState().id)).toBe("playEditorOverlay");
  await page.evaluate(() => { _playEditorSaving = true; closePlayEditor(); _playEditorSaving = false; });
  await expect(editor).toBeVisible();
  await expect(cleanup).not.toBeVisible();
  await editor.locator("#pe-play").fill("Unsaved edit");
  await page.keyboard.press("Escape");
  const confirm = page.locator(".custom-modal-overlay.visible").filter({ hasText: "Discard Play Changes" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toBeVisible();
  await expect(cleanup).not.toBeVisible();
  await page.keyboard.press("Escape");
  await confirm.getByRole("button", { name: "Discard" }).click();
  await expect(editor).not.toBeVisible();
  await expect(cleanup).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  await expect(edit).toBeFocused();
  expect(await page.evaluate(() => getActiveLayerState().id)).toBe("playbookSanitizeOverlay");
  await edit.click();
  await editor.locator("#pe-play").fill("Updated Power");
  await editor.getByRole("button", { name: /Save$/, exact: false }).first().click();
  await expect(editor).not.toBeVisible();
  await expect(cleanup).toBeVisible();
  await expect(cleanup.locator("#playbookSanitizeBody")).toContainText("Updated Power");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Updated Power");
  await page.keyboard.press("Escape");
  await expect(cleanup).not.toBeVisible();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("cleanup preserves an existing multi-value select when leaving the field", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    plays[0].preferredDown = "1,2";
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    await openPlaybookSanitize();
    await setPlaybookSanitizeHide(false);
    await setPlaybookSanitizeField("preferredDown");
  });
  await expect(page.locator("#pbSanitizeInput-0")).toHaveValue("1,2");
  await page.locator("#pbSanitizeInput-0").focus();
  await page.evaluate(() => closePlaybookSanitize());
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].preferredDown)).toBe("1,2");
  await page.evaluate(async () => {
    await openPlaybookSanitize();
    await setPlaybookSanitizeHide(false);
    await setPlaybookSanitizeField("preferredDown");
  });
  await page.locator("#pbSanitizeInput-0").selectOption("3");
  await expect.poll(() => page.evaluate(async () => (await storageManager.getPlaybook())[0].preferredDown)).toBe("3");
});

test("bucket cleanup groups each preference and moves only the selected membership", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    Object.assign(plays[0], {
      preferredSituation: "2 Minute|Short Yardage",
      preferredDown: "1,2",
      preferredDistance: "short/SHORT;Long",
      preferredFieldPosition: "Green;Custom Zone",
    });
    plays[1].preferredDown = "1";
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    filteredPlays = [plays[0]];
    await openPlaybookSanitizeFiltered();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  const field = cleanup.locator("#playbookSanitizeField");
  const view = cleanup.getByRole("checkbox", { name: "Bucket view" });
  const bucket = (label) => cleanup.locator(".pb-sanitize-bucket")
    .filter({ has: page.locator("span").and(page.getByText(label, { exact: true })) });
  await expect(view).not.toBeVisible();
  await field.selectOption("preferredSituation");
  await view.check();
  for (const [key, labels] of [
    ["preferredSituation", ["2 Minute", "Short Yardage"]],
    ["preferredDistance", ["Short", "Long"]],
    ["preferredFieldPosition", ["Green", "Custom Zone"]],
    ["preferredDown", ["1", "2"]],
  ]) {
    await field.selectOption(key);
    await expect(bucket("Unassigned")).toHaveAttribute("aria-pressed", "true");
    for (const label of labels) {
      await expect(bucket(label).locator("strong")).toHaveText("1");
    }
  }

  await bucket("1").click();
  const power = cleanup.locator("#pbSanitizeInput-0");
  await expect(power).toHaveValue("1");
  await expect(cleanup.locator("#pbSanitizeInput-1")).toHaveCount(0);
  await page.evaluate(() => { filteredPlays = []; });
  await power.selectOption("3");
  await expect(bucket("1").locator("strong")).toHaveText("0");
  await expect(bucket("2").locator("strong")).toHaveText("1");
  await expect(bucket("3").locator("strong")).toHaveText("1");
  await bucket("3").click();
  await expect(power).toHaveValue("3");

  const filteredOnly = cleanup.getByRole("checkbox", { name: "Only filtered plays" });
  await filteredOnly.uncheck();
  await expect(bucket("1").locator("strong")).toHaveText("1");
  await filteredOnly.check();
  await expect(bucket("1").locator("strong")).toHaveText("0");
  await expect(bucket("3").locator("strong")).toHaveText("0");
  await expect(cleanup.locator(".pb-sanitize-input")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(cleanup).not.toBeVisible();
  const savedDowns = await page.evaluate(async () => (
    (await storageManager.getPlaybook()).map((play) => play.preferredDown)
  ));
  expect(savedDowns).toEqual(["3,2", "1"]);
});

test("bucket cleanup distinguishes blank values from a literal Unassigned and names each play's controls", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    plays[0].play = "Power & Go";
    Object.assign(plays[1], { play: "Power & Go", preferredFieldPosition: "Unassigned" });
    plays.push({ id: "p3", type: "Run", formation: "Bunch", play: "Power & Go", preferredFieldPosition: "Unassigned" });
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    await openPlaybookSanitize();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await expect(cleanup.locator("#pbSanitizeInput-0")).toHaveAccessibleName("Notes for Trips Power & Go");
  await cleanup.locator("#playbookSanitizeField").selectOption("preferredFieldPosition");
  await cleanup.getByRole("checkbox", { name: "Bucket view" }).check();
  const blank = cleanup.getByRole("button", { name: "Unassigned (blank) 1", exact: true });
  const literal = cleanup.getByRole("button", { name: "Unassigned 2", exact: true });
  await expect(blank).toHaveAttribute("aria-pressed", "true");
  await expect(cleanup.getByRole("combobox", { name: "Assign bucket for Trips Power & Go", exact: true })).toHaveValue("");
  await literal.click();
  await expect(literal).toHaveAttribute("aria-pressed", "true");
  await expect(blank).toHaveAttribute("aria-pressed", "false");
  await expect(cleanup.locator(".pb-sanitize-bucket-row")).toHaveCount(2);
  for (const call of ["trips Power & Go", "Bunch Power & Go"]) {
    await expect(cleanup.getByRole("combobox", { name: `Change bucket for ${call}`, exact: true })).toHaveValue("Unassigned");
    await expect(cleanup.getByRole("checkbox", { name: `Select ${call}`, exact: true })).toBeVisible();
    await expect(cleanup.getByRole("button", { name: `Open full play editor for ${call}`, exact: true })).toBeVisible();
  }
});

test("bucket cleanup keeps search and the first play in view on a narrow phone", async ({ page }, testInfo) => {
  test.skip(!["phone-narrow", "webkit-iphone"].includes(testInfo.project.name), "Narrow phone layout.");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    plays[0].preferredFieldPosition = "Custom Field Position for Late Two-Minute Situations";
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    await openPlaybookSanitize();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("preferredFieldPosition");
  await cleanup.getByRole("checkbox", { name: "Bucket view" }).check();
  const search = cleanup.getByRole("searchbox", { name: "Find plays" });
  const active = cleanup.locator('.pb-sanitize-bucket[aria-pressed="true"]');
  await expect(active).toHaveAccessibleName("Unassigned 1");
  await expect(active).toBeInViewport({ ratio: 0.99 });
  await expect(search).toBeInViewport({ ratio: 0.99 });
  await expect(cleanup.locator("#pbSanitizeCall-1")).toBeInViewport({ ratio: 0.99 });
  const custom = cleanup.getByRole("button", { name: "Custom Field Position for Late Two-Minute Situations 1", exact: true });
  await custom.click();
  await expect(custom).toBeFocused();
  await expect(custom).toBeInViewport({ ratio: 0.99 });
  await expect(search).toBeInViewport({ ratio: 0.99 });
  await expect(cleanup.locator("#pbSanitizeCall-0")).toBeInViewport({ ratio: 0.99 });
});

test("bucket bulk moves and adds only the selected plays in one guarded save each", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    plays[0].preferredDown = "1,2";
    plays[1].preferredDown = "1";
    plays.push({ id: "p3", type: "Run", formation: "Trips", play: "Power Read", preferredDown: "1,3" });
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    filteredPlays = plays.slice();
    const original = storageManager.setPlaybook;
    window.bucketWriteGuards = [];
    storageManager.setPlaybook = (data, options) => {
      window.bucketWriteGuards.push(typeof options?.expectedPlaybookJson === "string");
      return original.call(storageManager, data, options);
    };
    await openPlaybookSanitize();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  const bucket = (label) => cleanup.locator(".pb-sanitize-bucket")
    .filter({ has: page.locator("span").and(page.getByText(label, { exact: true })) });
  const moveConfirm = page.getByRole("dialog", { name: "Move Plays", exact: true });
  const addConfirm = page.getByRole("dialog", { name: "Add Plays", exact: true });
  const find = cleanup.getByRole("searchbox", { name: "Find plays" });
  const select = (call) => cleanup.getByRole("checkbox", { name: `Select ${call}`, exact: true });
  const dest = cleanup.getByRole("combobox", { name: "Destination bucket" });
  const savedDowns = () => page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.preferredDown));

  await cleanup.locator("#playbookSanitizeField").selectOption("preferredDown");
  await cleanup.getByRole("checkbox", { name: "Bucket view" }).check();
  await bucket("1").click();
  await expect(cleanup.getByText("Also in 2", { exact: true })).toBeVisible();
  await select("trips Mesh").check();
  await find.fill("power");
  await expect(select("trips Mesh")).toHaveCount(0);
  await cleanup.getByRole("checkbox", { name: "Select shown" }).check();
  await expect(select("Trips Power")).toBeChecked();
  await expect(select("Trips Power Read")).toBeChecked();
  await find.clear();
  await expect(select("trips Mesh")).not.toBeChecked();
  await dest.selectOption("3");
  await cleanup.getByRole("button", { name: "Move selected" }).click();
  await expect(moveConfirm).toContainText("Move 2 plays");
  await moveConfirm.getByRole("button", { name: "Move Plays" }).click();
  await expect.poll(savedDowns).toEqual(["3,2", "1", "3"]);
  expect(await page.evaluate(() => window.bucketWriteGuards)).toEqual([true]);

  await bucket("3").click();
  await select("Trips Power").check();
  await dest.selectOption("4");
  await cleanup.getByRole("button", { name: "Add selected" }).click();
  await expect(addConfirm).toContainText("Add 1 play");
  await addConfirm.getByRole("button", { name: "Add Plays" }).click();
  await expect.poll(savedDowns).toEqual(["3,2,4", "1", "3"]);
  expect(await page.evaluate(() => window.bucketWriteGuards)).toEqual([true, true]);
});

test("bucket bulk moves keep a newer stored playbook intact on conflict", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    plays[0].preferredDown = "1,2";
    plays[1].preferredDown = "1";
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    await openPlaybookSanitize();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  const confirm = page.getByRole("dialog", { name: "Move Plays", exact: true });
  await cleanup.locator("#playbookSanitizeField").selectOption("preferredDown");
  await cleanup.getByRole("checkbox", { name: "Bucket view" }).check();
  await cleanup.locator(".pb-sanitize-bucket").filter({
    has: page.locator("span").and(page.getByText("1", { exact: true })),
  }).click();
  await cleanup.getByRole("checkbox", { name: "Select shown" }).check();
  await cleanup.getByRole("combobox", { name: "Destination bucket" }).selectOption("3");
  await cleanup.getByRole("button", { name: "Move selected" }).click();
  await expect(confirm).toBeVisible();
  await page.evaluate(async () => {
    const stored = await storageManager.getPlaybook();
    stored[0].preferredDown = "4,2";
    if (!await storageManager.setPlaybook(stored)) throw new Error("Competing write failed.");
  });
  await confirm.getByRole("button", { name: "Move Plays" }).click();
  await expect(cleanup.locator("#playbookSanitizeSaveNotice")).toContainText("changed in another tab");
  await expect(cleanup.locator("#playbookSanitizeReviewDownload")).toBeVisible();
  expect(await page.evaluate(async () => ({
    persisted: (await storageManager.getPlaybook()).map((play) => play.preferredDown),
    held: plays.map((play) => play.preferredDown),
  }))).toEqual({ persisted: ["4,2", "1"], held: ["3,2", "3"] });
});

test("changing a key player name in cleanup clears its old roster link", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    saveTeamRoster([{ id: "roster-a", name: "Alex", primaryPosition: "RB" }]);
    Object.assign(plays[0], { keyPlayerName1: "Alex", keyPlayerRosterId1: "roster-a" });
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    await openPlaybookSanitize();
    await setPlaybookSanitizeHide(false);
    await setPlaybookSanitizeField("keyPlayerName1");
  });
  await page.locator("#pbSanitizeInput-0").fill("Taylor");
  await page.locator("#pbSanitizeInput-0").dispatchEvent("change");
  await expect.poll(() => page.evaluate(() => hasUnsavedPlaybookCleanup())).toBe(false);
  expect(await page.evaluate(async () => {
    const play = (await storageManager.getPlaybook())[0];
    return { name: play.keyPlayerName1, id: play.keyPlayerRosterId1 || "" };
  })).toEqual({ name: "Taylor", id: "" });
  await page.evaluate(async () => { await closePlaybookSanitize(); filteredPlays = plays.slice(); openPlayEditor(0); });
  await expect(page.locator("#pe-keyPlayerName1 option:checked")).toHaveText("Taylor (not linked)");
});

test("key player cleanup shows the existing assignments for each play", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    saveTeamRoster([{ id: "roster-a", name: "Alex", primaryPosition: "RB" }]);
    Object.assign(plays[0], { keyPlayer1: "RB", keyPlayerRosterId1: "roster-a", keyPlayer3: "TE" });
    Object.assign(plays[1], { keyPlayerName3: "Avery <Jr.>" });
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    await openPlaybookSanitize();
  });

  const field = page.locator("#playbookSanitizeField");
  const firstSummary = page.locator("#pbSanitizeKeyPlayers-0");
  const secondSummary = page.locator("#pbSanitizeKeyPlayers-1");
  await field.selectOption("keyPlayer2");
  await expect(firstSummary).toBeVisible();
  await expect(firstSummary).toContainText("Already assigned");
  await expect(firstSummary).toContainText("Player 1 · Alex · RB");
  await expect(firstSummary).toContainText("Player 3 · TE");
  await expect(secondSummary).toContainText("Player 3 · Avery <Jr.>");
  await expect(secondSummary).not.toContainText("Alex");

  await field.selectOption("keyPlayerName2");
  const input = page.locator("#pbSanitizeInput-0");
  await expect(input).toHaveAccessibleDescription(/Already assigned.*Alex.*TE/);
  await page.getByLabel("Hide plays already filled in").uncheck();
  await input.fill("Avery <Jr.>");
  await input.press("Tab");
  await expect(firstSummary).toContainText("Player 2 · Avery <Jr.>");
  await expect.poll(() => page.evaluate(() => hasUnsavedPlaybookCleanup())).toBe(false);

  await field.selectOption("notes");
  await expect(firstSummary).toHaveCount(0);
});

test("bulk name cleanup unlinks changed names but keeps unchanged roster links", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    Object.assign(plays[0], { keyPlayerName1: "Alex", keyPlayerRosterId1: "roster-a" });
    Object.assign(plays[1], { keyPlayerName1: "alex", keyPlayerRosterId1: "roster-b" });
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    await openPlaybookSanitizeFocused("keyPlayerName1", ["Alex", "alex"]);
    document.getElementById("pbSanitizeMergeTarget").value = "Alex";
    showConfirm = async () => true;
    await applySanitizeFocusedMerge();
  });
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => ({
    name: play.keyPlayerName1, id: play.keyPlayerRosterId1 || "",
  })))).toEqual([{ name: "Alex", id: "roster-a" }, { name: "Alex", id: "" }]);
});

test("stale cleanup preserves edits for review without overwriting another tab", async ({ page }) => {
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
      if (!await storageManager.setPlaybook(other)) throw new Error("Competing save failed.");
    });
    const input = page.locator("#pbSanitizeInput-0");
    await input.fill("My cleanup note");
    await input.dispatchEvent("change");
    await expect(page.locator(".toast-error").last()).toContainText("Cleanup changes were not saved");
    expect(await page.evaluate(async () => ({
      stored: (await storageManager.getPlaybook())[0].play,
      savedNotes: (await storageManager.getPlaybook())[0].notes || "",
      localNotes: plays[0].notes,
      pending: hasUnsavedPlaybookCleanup(),
      unloadBlocked: !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    }))).toEqual({ stored: "Other tab", savedNotes: "", localNotes: "My cleanup note", pending: true, unloadBlocked: true });
    await page.evaluate(() => closePlaybookSanitize());
    await expect(page.locator("#playbookSanitizeOverlay")).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#playbookSanitizeReviewDownload").click();
    const download = await downloadPromise;
    const review = JSON.parse(await readFile(await download.path(), "utf8"));
    expect(review.kind).toBe("bcoffense-playbook-cleanup-review");
    expect(review.originalPlaybook[0].notes).toBeUndefined();
    expect(review.localPlaybook[0].notes).toBe("My cleanup note");
  } finally {
    await sibling.close();
  }
});

test("a failed autosave retains changes and Done retries before closing", async ({ page }) => {
  await page.evaluate(() => {
    window.originalCleanupSave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  const input = page.locator("#pbSanitizeInput-0");
  await input.fill("Retry this");
  await input.dispatchEvent("change");
  await expect(page.locator(".toast-error").last()).toContainText("Could not confirm cleanup changes");
  await expect(page.locator("#pbSanitizeInput-0")).toHaveValue("Retry this");
  expect(await page.evaluate(() => hasUnsavedPlaybookCleanup())).toBe(true);
  await page.evaluate(() => { storageManager.setPlaybook = window.originalCleanupSave; });
  await page.evaluate(() => closePlaybookSanitize());
  await expect(page.locator("#playbookSanitizeOverlay")).not.toBeVisible();
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Retry this");
});

test("an uncertain lock-loss save keeps cleanup changes in review instead of retrying", async ({ page }) => {
  await page.evaluate(() => {
    window.cleanupAttempts = 0;
    storageManager.setPlaybook = async () => {
      window.cleanupAttempts++;
      const error = new Error("tab lock lost");
      error.code = "BC_TAB_LOCK_LOST";
      throw error;
    };
  });
  const input = page.locator("#pbSanitizeInput-0");
  await input.fill("Keep for review");
  await input.dispatchEvent("change");
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("may have been saved");
  await page.evaluate(() => closePlaybookSanitize());
  await expect(page.locator("#playbookSanitizeOverlay")).toBeVisible();
  await expect(page.locator("#playbookSanitizeReviewDownload")).toBeVisible();
  expect(await page.evaluate(() => ({ attempts: window.cleanupAttempts, pending: hasUnsavedPlaybookCleanup() })))
    .toEqual({ attempts: 1, pending: true });
});

test("changes made in memory during a save are held for review", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishCleanupSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
    const input = document.getElementById("pbSanitizeInput-0");
    input.value = "Cleanup";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(() => typeof window.finishCleanupSave === "function");
  await page.evaluate(() => {
    plays[0].play = "Concurrent local change";
    window.finishCleanupSave();
  });
  await expect(page.locator(".toast-error").last()).toContainText("Cleanup changes were saved");
  expect(await page.evaluate(async () => ({
    storedPlay: (await storageManager.getPlaybook())[0].play,
    savedNotes: (await storageManager.getPlaybook())[0].notes,
    localPlay: plays[0].play,
    pending: hasUnsavedPlaybookCleanup(),
  }))).toEqual({ storedPlay: "Power", savedNotes: "Cleanup", localPlay: "Concurrent local change", pending: true });
});

test("uncommitted input is included in review when local data changes during the debounce", async ({ page }) => {
  await page.evaluate(() => {
    const first = document.getElementById("pbSanitizeInput-0");
    first.value = "First edit";
    first.dispatchEvent(new Event("change", { bubbles: true }));
    plays[0].play = "Concurrent local change";
    const second = document.getElementById("pbSanitizeInput-1");
    second.value = "Still typed";
    second.focus();
    second.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("held for review");
  await expect(page.locator("#pbSanitizeInput-1")).toHaveValue("Still typed");
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#playbookSanitizeReviewDownload").click();
  const download = await downloadPromise;
  const review = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(review.localPlaybook[0].notes).toBe("First edit");
  expect(review.visibleInputs.find((entry) => entry.masterIndex === 1).value).toBe("Still typed");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].play)).toBe("Power");
});

test("boolean cleanup changes and suggestion acceptance use confirmed saves", async ({ page }) => {
  await page.evaluate(() => setPlaybookSanitizeField("goodVsMan"));
  await page.locator("#pbSanitizeInput-0").selectOption("true");
  await expect.poll(() => page.evaluate(async () => (await storageManager.getPlaybook())[0].goodVsMan)).toBe(true);
  await page.evaluate(() => {
    setPlaybookSanitizeField("formation");
    setPlaybookSanitizeHide(false);
    const input = document.getElementById("pbSanitizeInput-0");
    input.value = "TRIPS";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.evaluate(() => applySanitizeSuggestion("0|Trips"));
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].formation)).toBe("Trips");
  expect(await page.evaluate(() => hasUnsavedPlaybookCleanup())).toBe(false);
});

test("focused bulk merge reports success only after persistence", async ({ page }) => {
  await page.evaluate(async () => {
    await openPlaybookSanitizeFocused("formation", ["Trips", "trips"]);
    document.getElementById("pbSanitizeMergeTarget").value = "Trips";
    showConfirm = async () => true;
    window.originalCleanupSave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  await page.evaluate(() => applySanitizeFocusedMerge());
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("Could not confirm");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook()).map((play) => play.formation),
    local: plays.map((play) => play.formation),
    pending: hasUnsavedPlaybookCleanup(),
  }))).toEqual({ stored: ["Trips", "trips"], local: ["Trips", "Trips"], pending: true });
  await page.evaluate(() => { storageManager.setPlaybook = window.originalCleanupSave; });
  await page.evaluate(() => closePlaybookSanitize());
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.formation))).toEqual(["Trips", "Trips"]);
});

test("standardization saves on success and holds a stale bulk update for review", async ({ page }) => {
  await page.evaluate(async () => {
    await setPlaybookSanitizeField("formation");
    showConfirm = async () => true;
    document.getElementById("pbSanitizeStandardizeTarget-0").value = "Trips";
    await applySanitizeStandardizeGroup("0");
  });
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.formation))).toEqual(["Trips", "Trips"]);
  await page.evaluate(async () => {
    plays[1].formation = "trips";
    await storageManager.setPlaybook(plays);
    await setPlaybookSanitizeField("formation");
    document.getElementById("pbSanitizeStandardizeTarget-0").value = "Trips";
    const external = await storageManager.getPlaybook();
    external[0].play = "Other tab";
    await storageManager.setPlaybook(external);
    await applySanitizeStandardizeGroup("0");
  });
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("changed in another tab");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => [play.play, play.formation]))).toEqual([["Other tab", "Trips"], ["Mesh", "trips"]]);
  expect(await page.evaluate(() => plays.map((play) => play.formation))).toEqual(["Trips", "Trips"]);
});

test("review download is refused after a session change", async ({ page }) => {
  await page.evaluate(() => {
    const input = document.getElementById("pbSanitizeInput-0");
    input.value = "Private edit";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    _pbPlaybookWriteSession = () => "another-session";
  });
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("team session changed");
  await page.locator("#playbookSanitizeReviewDownload").click();
  await expect(page.locator(".toast-error").last()).toContainText("Could not download");
});

test("post-commit processing errors are held for review rather than retried", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = async (data, options) => {
      await original.call(storageManager, data, options);
      const error = new Error("Post-save failure");
      error.code = "BC_PLAYBOOK_POST_SAVE_FAILED";
      throw error;
    };
    const input = document.getElementById("pbSanitizeInput-0");
    input.value = "Already saved";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("saved on this device");
  await page.evaluate(() => closePlaybookSanitize());
  await expect(page.locator("#playbookSanitizeOverlay")).toBeVisible();
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Already saved");
});

test("switching cleanup views flushes pending edits and holds the view on conflict", async ({ page }) => {
  await page.evaluate(async () => {
    const input = document.getElementById("pbSanitizeInput-0");
    input.value = "Save before switching";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await openPlaybookSanitizeFocused("formation", ["Trips", "trips"]);
  });
  await expect(page.locator("#pbSanitizeMergeTarget")).toBeVisible();
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Save before switching");
  await page.evaluate(async () => {
    setPlaybookSanitizeField("notes");
    setPlaybookSanitizeHide(false);
    const external = await storageManager.getPlaybook();
    external[0].play = "Other tab";
    await storageManager.setPlaybook(external);
    const input = document.getElementById("pbSanitizeInput-0");
    input.value = "Do not lose";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await openPlaybookSanitizeFocused("formation", ["Trips", "trips"]);
  });
  await expect(page.locator("#playbookSanitizeSaveNotice")).toContainText("changed in another tab");
  await expect(page.locator("#playbookSanitizeField")).toHaveValue("notes");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Save before switching");
  expect(await page.locator("#pbSanitizeInput-0").inputValue()).toBe("Do not lose");
});

test("changing the hide-completed toggle keeps its requested value after flushing", async ({ page }) => {
  await page.evaluate(async () => {
    const input = document.getElementById("pbSanitizeInput-0");
    input.value = "Pending edit";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const toggle = document.getElementById("playbookSanitizeHideToggle");
    toggle.checked = false;
    await setPlaybookSanitizeHide({ target: toggle });
  });
  await expect(page.locator("#playbookSanitizeHideToggle")).not.toBeChecked();
  await expect(page.locator("#pbSanitizeInput-0")).toHaveValue("Pending edit");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].notes)).toBe("Pending edit");
});

test("focused bulk merge checks for changes while confirmation is open", async ({ page }) => {
  await page.evaluate(() => {
    openPlaybookSanitizeFocused("formation", ["Trips", "trips"]);
    showConfirm = () => new Promise((resolve) => { window.confirmCleanup = resolve; });
    window.cleanupMerge = applySanitizeFocusedMerge();
  });
  await page.waitForFunction(() => typeof window.confirmCleanup === "function");
  await page.evaluate(() => {
    plays[0].notes = "Concurrent local change";
    window.confirmCleanup(true);
  });
  await page.evaluate(() => window.cleanupMerge);
  await expect(page.locator(".toast-error").last()).toContainText("changed during confirmation");
  expect(await page.evaluate(() => plays.map((play) => play.formation))).toEqual(["Trips", "trips"]);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.formation))).toEqual(["Trips", "trips"]);
});

test("families and series persist, survive CSV and offer shared film across different calls", async ({ page }) => {
  const cleanup = page.locator("#playbookSanitizeOverlay");
  const fields = {
    formationFamily: "Spread", playFamily: "Lid / Trash", playSubfamily: "First install", series: "Opening drive",
  };
  for (const [field, value] of Object.entries(fields)) {
    await cleanup.locator("#playbookSanitizeField").selectOption(field);
    await cleanup.locator("#pbSanitizeBucketSelectShown").check();
    await cleanup.locator("#pbSanitizeBucketDestination").fill(value);
    await cleanup.getByRole("button", { name: "Assign selected" }).click();
    await page.getByRole("dialog", { name: "Assign Plays" }).getByRole("button", { name: "Assign Plays" }).click();
    await expect(cleanup.getByRole("button", { name: value + " 2" })).toBeVisible();
  }
  await cleanup.getByRole("button", { name: "Opening drive 2" }).click();
  await cleanup.locator("#pbSanitizeSelect-0").check();
  await cleanup.locator("#pbSanitizeBucketDestination").fill("Red zone");
  await cleanup.getByRole("button", { name: "Add selected" }).click();
  await page.getByRole("dialog", { name: "Add Plays" }).getByRole("button", { name: "Add Plays" }).click();
  await expect(cleanup.getByRole("button", { name: "Red zone 1" })).toBeVisible();
  const result = await page.evaluate(async () => {
    const saved = await storageManager.getPlaybook();
    const csv = [_CSV_HEADERS.join(","), ...saved.map((p) => _CSV_KEYS.map((key) => _csvEscape(p[key])).join(","))].join("\n");
    return { parsed: parseCSV(csv).plays, groups: _playEditorClipGroups(saved[0], false) };
  });
  expect(result.parsed[0]).toMatchObject({ ...fields, series: "Opening drive,Red zone" });
  expect(result.parsed[1]).toMatchObject(fields);
  expect(result.groups.map((g) => g.targets)).toEqual(Array(4).fill(["play:p2"]));
});

test("tag formations adds mirrored and linked formations across buckets within the filtered set", async ({ page }) => {
  await page.evaluate(async () => {
    await closePlaybookSanitize();
    plays = [
      { id: "a", formation: "Trips Right", play: "Power", formationFamily: "Spread" },
      { id: "b", formation: "trips  right", play: "Counter" },
      { id: "c", formation: "Trips Left", play: "Power", formationFamily: "Wide" },
      { id: "d", formation: "Ace", play: "Power", oppositeId: "e" },
      { id: "e", formation: "Deuce", play: "Counter", oppositeId: "d", formationFamily: "Wide" },
      { id: "f", formation: "Bunch", play: "Zone" },
      { id: "g", formation: "Trips Left", play: "Outside scope" },
    ];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    filteredPlays = plays.slice(0, 6);
    await openPlaybookSanitizeFiltered();
  });
  await page.locator("#playbookSanitizeField").selectOption("formationFamily");
  const panel = page.locator("#pbFormationPicker");
  await panel.getByText("Tag formations", { exact: true }).click();
  await panel.getByLabel("Formation type", { exact: true }).fill("Trps");
  await panel.getByRole("button", { name: "Use Trips (3x1)" }).click();
  await expect(panel.locator("#pbFormationFamily")).toHaveValue("Trips (3x1)");
  await panel.getByLabel("Formation type", { exact: true }).fill("wide");
  await panel.getByLabel("Find formations").fill("Trps");
  const check = (name) => panel.getByRole("checkbox", { name, exact: true });
  await check("Trips Right").check();
  await panel.getByLabel("Find formations").fill("Ace");
  await check("Ace").check();
  await panel.getByRole("button", { name: "Add opposites" }).click();
  await expect(check("Trips Left")).toBeChecked();
  await expect(check("Deuce")).toBeChecked();
  await expect(panel.getByRole("status")).toHaveText("4 selected");
  await expect(panel.getByRole("button", { name: "Add opposites" })).toBeDisabled();
  await panel.getByRole("button", { name: "Review tags" }).click();
  const confirm = page.getByRole("dialog", { name: "Tag Formations", exact: true });
  await expect(confirm).toContainText("3 plays in the filtered set");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(check("Ace")).toBeChecked();
  expect(await page.evaluate(() => plays[1].formationFamily)).toBeUndefined();
  await panel.getByRole("button", { name: "Review tags" }).click();
  await confirm.getByRole("button", { name: "Apply tags" }).click();
  await expect(page.locator('.pb-sanitize-bucket[aria-pressed="true"]')).toHaveAccessibleName("Wide 5");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((p) => p.formationFamily || "")))
    .toEqual(["Spread,Wide", "Wide", "Wide", "Wide", "Wide", "", ""]);
});

test("tag formations rejects a changed playbook during confirmation", async ({ page }) => {
  await page.locator("#playbookSanitizeField").selectOption("formationFamily");
  await page.locator("#playbookSanitizeBucketViewToggle").uncheck();
  const panel = page.locator("#pbFormationPicker");
  await panel.locator("summary").click();
  await panel.locator("#pbFormationFamily").fill("New family");
  await panel.getByRole("checkbox", { name: "Trips" }).check();
  await panel.getByRole("button", { name: "Review tags" }).click();
  const confirm = page.getByRole("dialog", { name: "Tag Formations", exact: true });
  await expect(confirm).toContainText("2 plays");
  await page.evaluate(() => { plays[1].formation = "Empty"; });
  await confirm.getByRole("button", { name: "Apply tags" }).click();
  await expect(page.locator(".toast-warning").filter({ hasText: "selection changed" })).toBeVisible();
  expect(await page.evaluate(() => plays.some((p) => p.formationFamily))).toBe(false);
});
