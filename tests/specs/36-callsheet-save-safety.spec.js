const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
});

test("category actions work with a keyboard and preserve collapse state", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Desktop category grid.");
  const category = page.locator('.callsheet-category[data-category="2nd-medium"]');
  const collapse = category.locator('[data-action="toggleCategoryCollapse"]');
  await collapse.focus();
  await page.keyboard.press("Enter");
  await expect(collapse).toHaveAttribute("aria-expanded", "false");
  await expect(collapse).toBeFocused();
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(collapse).toHaveAttribute("aria-expanded", "false");
  await collapse.focus();
  await page.keyboard.press("Space");
  await expect(collapse).toHaveAttribute("aria-expanded", "true");

  const menu = category.locator('[data-action="openCategoryMenu"]');
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".cs-context-menu button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cs-context-menu")).toHaveCount(0);
  await expect(menu).toBeFocused();

  await category.locator('[data-action="openCallSheetPlayPicker"][data-hash="left"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#callSheetPickerOverlay")).toBeVisible();
});

test("failed sheet and settings writes retain recovery and retry the latest edits", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    const failedKeys = new Set([STORAGE_KEYS.CALL_SHEET, STORAGE_KEYS.CALL_SHEET_SETTINGS]);
    storageManager.set(STORAGE_KEYS.CALLSHEET_DRAFT, { timestamp: Date.now(), callSheet: { legacy: { left: [], right: [] } } });
    storageManager.set = function (key, value, options) {
      if (failedKeys.has(key)) return false;
      return originalSet.call(this, key, value, options);
    };
    callSheet["1st-down"].left = [{ play: "First" }];
    const first = saveCallSheet();
    callSheet["1st-down"].left.push({ play: "Latest" });
    saveCallSheet();
    callSheetSettings.customNames["1st-down"] = "Special";
    saveCallSheetSettings();
    failedKeys.delete(STORAGE_KEYS.CALL_SHEET_SETTINGS);
    saveCallSheetSettings();
    const retained = Boolean(storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT, null));
    const pending = hasUnsavedCallSheetWrites();
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    const blockedLogout = logoutAuth();
    return blockedLogout.then((loggedOut) => {
      failedKeys.clear();
      const retried = retryCallSheetWrites();
      storageManager.set = originalSet;
      return {
        first, retained, pending, prevented: event.defaultPrevented, loggedOut, retried,
        saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left.map((play) => play.play),
        setting: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).customNames["1st-down"],
        remaining: hasUnsavedCallSheetWrites(),
      };
    });
  });
  expect(result).toEqual({
    first: false, retained: true, pending: true, prevented: true, loggedOut: false,
    retried: true, saved: ["First", "Latest"], setting: "Special", remaining: false,
  });
  await page.reload();
  await goToTab(page, "callsheet");
  expect(await page.evaluate(() => callSheet["1st-down"].left.map((play) => play.play))).toEqual(["First", "Latest"]);
});

test("failed metadata and linked Index Card library writes remain retryable", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const originalSet = storageManager.set;
    const failures = new Set([STORAGE_KEYS.CALLSHEET_NOTES, STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY]);
    storageManager.set = function (key, value, options) {
      if (failures.has(key)) return false;
      return originalSet.call(this, key, value, options);
    };
    csNotes["1st-down"] = "Review pressure";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    const card = _csNewCard("Friday");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    const input = document.createElement("input");
    input.id = "csIndexLibraryName";
    input.value = "Friday";
    document.body.appendChild(input);
    await saveCallSheetIndexCardToLibrary();
    const pending = hasUnsavedCallSheetWrites();
    const linked = Boolean(card.libraryId);
    failures.clear();
    const retried = retryCallSheetWrites();
    input.remove();
    storageManager.set = originalSet;
    return {
      pending, linked, retried,
      note: storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES)["1st-down"],
      card: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY)[0].name,
      savedLink: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).indexCards[0].libraryId,
    };
  });
  expect(result.pending).toBe(true);
  expect(result.linked).toBe(true);
  expect(result.retried).toBe(true);
  expect(result.note).toBe("Review pressure");
  expect(result.card).toBe("Friday");
  expect(result.savedLink).toBeTruthy();
});

test("failed library save does not claim a current sheet copy was saved", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALLSHEET_TEMPLATES) return false;
      return originalSet.call(this, key, value, options);
    };
    const saved = saveCurrentCallSheet();
    const result = { saved, target: callSheetSettings.activeSavedCallSheetId, message: document.querySelector(".toast")?.textContent };
    storageManager.set = originalSet;
    return result;
  });
  expect(result.saved).toBe(false);
  expect(result.target).toBe("");
  expect(result.message).toContain("Could not save");
});

test("loading a saved sheet preserves draft and retries partial writes", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const template = buildCallSheetTemplate("Saved", { id: "saved-sheet" });
    template.callSheet["1st-down"].left = [{ play: "Loaded" }];
    template.notes = { "1st-down": "New note" };
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [template]);
    storageManager.set(STORAGE_KEYS.CALLSHEET_DRAFT, { timestamp: Date.now(), callSheet: { legacy: { left: [], right: [] } } });
    const originalSet = storageManager.set;
    const originalConfirm = window.showConfirm;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALLSHEET_NOTES) return false;
      return originalSet.call(this, key, value, options);
    };
    window.showConfirm = async () => true;
    await applyCallSheetTemplate(template);
    const retained = Boolean(storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT, null));
    const pending = hasUnsavedCallSheetWrites();
    storageManager.set = originalSet;
    const retried = retryCallSheetWrites();
    window.showConfirm = originalConfirm;
    return { retained, pending, retried, note: storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES)["1st-down"], play: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left[0].play };
  });
  expect(result).toEqual({ retained: true, pending: true, retried: true, note: "New note", play: "Loaded" });
});

test("cancelled category note and rename do not persist", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const id = "1st-down";
    csNotes[id] = "Original";
    storageManager.set(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    switchCallSheetPage("back");
    renderCallSheet();
    editCategoryNote(id);
    const note = document.querySelector(".cs-note-input");
    note.value = "Discarded";
    note.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    note.blur();
    await new Promise(requestAnimationFrame);
    editCategoryName(id);
    const name = document.querySelector(".cs-rename-input");
    name.value = "Discarded name";
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    name.blur();
    return { note: csNotes[id], name: callSheetSettings.customNames[id] || "" };
  });
  expect(result).toEqual({ note: "Original", name: "" });
});

test("category editors do not overwrite newer names or notes", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const id = "1st-down";
    switchCallSheetPage("back");
    renderCallSheet();
    editCategoryNote(id);
    const note = document.querySelector(".cs-note-input");
    note.value = "Old edit";
    csNotes[id] = "New note";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
    note.blur();
    await new Promise(requestAnimationFrame);
    editCategoryName(id);
    const name = document.querySelector(".cs-rename-input");
    name.value = "Old name";
    callSheetSettings.customNames[id] = "New name";
    saveCallSheetSettings();
    name.blur();
    await new Promise(requestAnimationFrame);
    return {
      note: storageManager.get(STORAGE_KEYS.CALLSHEET_NOTES)[id],
      name: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).customNames[id],
    };
  });
  expect(result).toEqual({ note: "New note", name: "New name" });
});

test("a stale load confirmation cannot replace newer edits", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const template = buildCallSheetTemplate("Saved", { id: "saved-sheet" });
    storageManager.set(STORAGE_KEYS.CALLSHEET_TEMPLATES, [template]);
    const originalConfirm = window.showConfirm;
    window.showConfirm = async () => {
      callSheet["1st-down"].left.push({ play: "Newer" });
      saveCallSheet();
      return true;
    };
    await applyCallSheetTemplate(template);
    window.showConfirm = originalConfirm;
    return callSheet["1st-down"].left.map((play) => play.play);
  });
  expect(result).toContain("Newer");
});

test("auto-populate rejects stale confirmations and preserves newer edits", async ({ page }) => {
  const result = await page.evaluate(async () => {
    callSheet["1st-down"].left = [{ play: "Before" }];
    saveCallSheet();
    const originalConfirm = window.showConfirm;
    window.showConfirm = async () => {
      callSheet["1st-down"].left.push({ play: "Newer" });
      saveCallSheet();
      return true;
    };
    try {
      await autoPopulateCallSheet();
      return {
        plays: callSheet["1st-down"].left.map((play) => play.play),
        saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left.map((play) => play.play),
        message: document.querySelector(".toast")?.textContent,
      };
    } finally {
      window.showConfirm = originalConfirm;
    }
  });
  expect(result.plays).toEqual(["Before", "Newer"]);
  expect(result.saved).toEqual(["Before", "Newer"]);
  expect(result.message).toContain("changed");
});

test("auto-populate retains its final Vision result for retry without a success toast", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const originalSet = storageManager.set;
    const originalConfirm = window.showConfirm;
    const originalVision = window.isVisionMode;
    const originalPicture = window.getPlayPicture;
    const originalMatch = window.findMatchingCategories;
    const originalTargets = window.buildPlayerCategoryAutoFillTargets;
    window.showConfirm = async () => true;
    window.isVisionMode = () => true;
    window.getPlayPicture = () => null;
    window.findMatchingCategories = () => ["2nd-medium"];
    window.buildPlayerCategoryAutoFillTargets = () => [];
    plays = Array.from({ length: 14 }, (_, index) => ({ play: `Play ${index}`, formation: "Trips", preferredHash: "left" }));
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
    try {
      await autoPopulateCallSheet();
      const count = callSheet["2nd-medium"].left.length + callSheet["2nd-medium"].right.length;
      const pending = hasUnsavedCallSheetWrites();
      const message = document.querySelector(".toast")?.textContent;
      storageManager.set = originalSet;
      const retried = retryCallSheetWrites();
      const stored = storageManager.get(STORAGE_KEYS.CALL_SHEET)["2nd-medium"];
      return { count, pending, message, retried, savedCount: stored.left.length + stored.right.length };
    } finally {
      storageManager.set = originalSet;
      window.showConfirm = originalConfirm;
      window.isVisionMode = originalVision;
      window.getPlayPicture = originalPicture;
      window.findMatchingCategories = originalMatch;
      window.buildPlayerCategoryAutoFillTargets = originalTargets;
    }
  });
  expect(result.count).toBe(10);
  expect(result.pending).toBe(true);
  expect(result.message).toContain("could not be saved");
  expect(result.retried).toBe(true);
  expect(result.savedCount).toBe(10);
});

test("Vision auto-populate is undone in a single step", async ({ page }) => {
  const result = await page.evaluate(async () => {
    callSheet["2nd-medium"].left = [{ play: "Before" }];
    saveCallSheet();
    const originalConfirm = window.showConfirm;
    const originalVision = window.isVisionMode;
    const originalPicture = window.getPlayPicture;
    const originalMatch = window.findMatchingCategories;
    const originalTargets = window.buildPlayerCategoryAutoFillTargets;
    window.showConfirm = async () => true;
    window.isVisionMode = () => true;
    window.getPlayPicture = () => null;
    window.findMatchingCategories = () => ["2nd-medium"];
    window.buildPlayerCategoryAutoFillTargets = () => [];
    plays = Array.from({ length: 14 }, (_, index) => ({ play: `Play ${index}`, formation: "Trips", preferredHash: "left" }));
    try {
      await autoPopulateCallSheet();
      const count = callSheet["2nd-medium"].left.length;
      undoCallSheet();
      return { count, restored: callSheet["2nd-medium"].left.map((play) => play.play) };
    } finally {
      window.showConfirm = originalConfirm;
      window.isVisionMode = originalVision;
      window.getPlayPicture = originalPicture;
      window.findMatchingCategories = originalMatch;
      window.buildPlayerCategoryAutoFillTargets = originalTargets;
    }
  });
  expect(result).toEqual({ count: 10, restored: ["Before"] });
});

test("clear sheet undo never overwrites newer work", async ({ page }) => {
  await page.evaluate(async () => {
    callSheet["1st-down"] = { left: [{ play: "Before" }], right: [], customName: "Kept" };
    saveCallSheet();
    await clearCallSheet();
    callSheet["1st-down"].left.push({ play: "Newer" });
    saveCallSheet();
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  const result = await page.evaluate(() => ({
    category: callSheet["1st-down"],
    saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"],
    message: document.querySelector(".toast")?.textContent,
  }));
  expect(result.category.left.map((play) => play.play)).toEqual(["Newer"]);
  expect(result.saved).toEqual(result.category);
  expect(result.category.customName).toBe("Kept");
  expect(result.message).toContain("changed");
});

test("clear sheet undo restores the sheet and reports a failed restore", async ({ page }) => {
  await page.evaluate(async () => {
    callSheet["1st-down"] = { left: [{ play: "Before" }], right: [], customName: "Kept" };
    saveCallSheet();
    await clearCallSheet();
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"])).toEqual({
    left: [{ play: "Before" }], right: [], customName: "Kept",
  });
  await page.evaluate(async () => {
    await clearCallSheet();
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
  });
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast")).toContainText("could not be saved");
  expect(await page.evaluate(() => ({
    pending: hasUnsavedCallSheetWrites(),
    plays: callSheet["1st-down"].left.map((play) => play.play),
  }))).toEqual({ pending: true, plays: ["Before"] });
});

test("category clear retains category metadata and can be undone", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["1st-down"] = { left: [{ play: "Before" }], right: [], customName: "Kept" };
    saveCallSheet();
    clearCategory("1st-down");
    const cleared = safeDeepClone(storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"]);
    undoCallSheet();
    return { cleared, restored: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"] };
  });
  expect(result.cleared).toEqual({ left: [], right: [], customName: "Kept" });
  expect(result.restored).toEqual({ left: [{ play: "Before" }], right: [], customName: "Kept" });
});

test("phone category menu edits name and note and saves them", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "iphone", "Phone category cards.");
  const category = page.locator('.cs-mobile-situation-card[data-category="2nd-medium"]');
  await category.locator('[data-action="openCategoryMenu"]').click();
  await page.locator('.cs-context-menu [data-action="editCategoryName"]').click();
  await category.locator(".cs-rename-input").fill("Third and special");
  await category.locator(".cs-rename-input").press("Enter");
  await expect(category.locator("h3")).toHaveText("Third and special");
  await category.locator('[data-action="openCategoryMenu"]').click();
  await page.locator('.cs-context-menu [data-action="editCategoryNote"]').click();
  await category.locator(".cs-note-input").fill("Watch pressure");
  await category.locator(".cs-note-input").press("Enter");
  await expect(category.locator(".cs-mobile-card-title p")).toHaveText("Watch pressure");
  await page.reload();
  await goToTab(page, "callsheet");
  await expect(category.locator("h3")).toHaveText("Third and special");
  await expect(category.locator(".cs-mobile-card-title p")).toHaveText("Watch pressure");
});

test("undo and redo keep failed changes visible until retry", async ({ page }) => {
  const result = await page.evaluate(() => {
    callSheet["1st-down"].left = [{ play: "Before" }];
    saveCallSheet();
    callSheet["1st-down"].left.push({ play: "After" });
    saveCallSheet();
    const originalSet = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
    undoCallSheet();
    const undo = callSheet["1st-down"].left.map((play) => play.play);
    redoCallSheet();
    const redo = callSheet["1st-down"].left.map((play) => play.play);
    const pending = hasUnsavedCallSheetWrites();
    storageManager.set = originalSet;
    const retried = retryCallSheetWrites();
    return { undo, redo, pending, retried, saved: storageManager.get(STORAGE_KEYS.CALL_SHEET)["1st-down"].left.map((play) => play.play) };
  });
  expect(result).toEqual({ undo: ["Before"], redo: ["Before", "After"], pending: true, retried: true, saved: ["Before", "After"] });
});

test("team publish waits for failed local Call Sheet writes", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const originalSet = storageManager.set;
    const originalUser = window.getCurrentAuthUser;
    const teamId = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}).workspaceTeamId || "callsheet-test-team";
    const user = { role: "coach", username: "callsheet-test", teamId };
    window.getCurrentAuthUser = () => user;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.CALL_SHEET) return false;
      return originalSet.call(this, key, value, options);
    };
    callSheet["1st-down"].left.push({ play: "Unsaved" });
    saveCallSheet();
    const published = await window.publishTeamWorkspace({ silent: true });
    const pending = hasUnsavedCallSheetWrites();
    window.getCurrentAuthUser = originalUser;
    storageManager.set = originalSet;
    const retried = retryCallSheetWrites();
    return { published, pending, retried };
  });
  expect(result).toEqual({ published: null, pending: true, retried: true });
});
