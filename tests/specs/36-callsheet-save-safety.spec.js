const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
});

test("desktop WebKit category headers and controls retain layout after a reload", async ({ playwright }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop" || process.env.BCOFFENSE_E2E_LOCAL !== "1", "Local desktop WebKit regression.");
  const browser = await playwright.webkit.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1179, height: 780 } });
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "callsheet");
    await page.reload();
    await goToTab(page, "callsheet");
    const categories = await page.locator(".callsheet-category").evaluateAll((items) => items.map((item) => {
      const header = item.querySelector(".category-header");
      const add = item.querySelector('[data-action="openCallSheetPlayPicker"]');
      return {
        headerWidth: header?.getBoundingClientRect().width || 0,
        headerHeight: header?.getBoundingClientRect().height || 0,
        addWidth: add?.getBoundingClientRect().width || 0,
      };
    }));
    expect(categories.length).toBeGreaterThan(0);
    for (const category of categories) {
      expect(category.headerWidth).toBeGreaterThan(0);
      expect(category.headerHeight).toBeGreaterThan(0);
      expect(category.addWidth).toBeGreaterThan(0);
    }
  } finally {
    await browser.close();
  }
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

test("divider prompts cannot edit a replaced or reordered row", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const category = callSheet["2nd-medium"];
    category.left = [{ _divider: true, id: "original", label: "Original" }, { play: "Keep" }];
    saveCallSheet();
    const originalPrompt = window.showPrompt;
    try {
      window.showPrompt = async () => {
        category.left.reverse();
        return "";
      };
      await editCallSheetDivider("2nd-medium|left|0");
      window.showPrompt = async () => {
        category.left.push({ play: "Newer" });
        return "Divider";
      };
      await addCsDivider("2nd-medium:left");
      return { rows: category.left, message: document.querySelector(".toast")?.textContent };
    } finally {
      window.showPrompt = originalPrompt;
    }
  });
  expect(result.rows).toEqual([{ play: "Keep" }, { _divider: true, id: "original", label: "Original" }, { play: "Newer" }]);
  expect(result.message).toContain("changed");
});

test("stale Index Card actions cannot modify or delete another card", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const first = _csNewCard("First");
    const second = _csNewCard("Second");
    first.front.push({ id: "same", label: "First bucket", categoryId: "", hash: "both", family: {} });
    second.front.push({ id: "same", label: "Second bucket", categoryId: "", hash: "both", family: {} });
    callSheetSettings.indexCards = [first, second];
    _csIndexCardId = first.id;
    _csIndexSide = "front";
    saveCallSheetSettings();
    const originalChoice = window.showChoice;
    const originalPrompt = window.showPrompt;
    const originalConfirm = window.showConfirm;
    const originalList = window.showListPicker;
    try {
      window.showChoice = async () => { _csIndexCardId = second.id; return "delete"; };
      await manageCallSheetIndexCardBucket("same");
      _csIndexCardId = first.id;
      window.showPrompt = async () => { _csIndexCardId = second.id; return "Unexpected"; };
      await addCallSheetIndexManualRow("same|writein");
      _csIndexCardId = first.id;
      window.showListPicker = async () => "";
      await _csAddBucket();
      _csIndexCardId = first.id;
      window.showConfirm = async () => { first.name = "Newer"; return true; };
      await deleteCallSheetIndexCard();
      return { cards: safeDeepClone(callSheetSettings.indexCards), message: document.querySelector(".toast")?.textContent };
    } finally {
      window.showChoice = originalChoice;
      window.showPrompt = originalPrompt;
      window.showConfirm = originalConfirm;
      window.showListPicker = originalList;
    }
  });
  expect(result.cards.map((card) => card.name)).toEqual(["Newer", "Second"]);
  expect(result.cards.map((card) => card.front.map((bucket) => bucket.label))).toEqual([["First bucket"], ["Second bucket"]]);
  expect(result.cards[0].front[0].manualRows).toBeUndefined();
  expect(result.message).toContain("changed");
});

test("Index Card cloud recovery stays paused while the protected flow is incomplete", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalFetch = window.fetch;
    let requests = 0;
    window.fetch = () => { requests++; throw new Error("Unexpected recovery request"); };
    try {
      recoverCallSheetIndexCard();
      return { requests, message: document.querySelector(".toast")?.textContent };
    } finally {
      window.fetch = originalFetch;
    }
  });
  expect(result.requests).toBe(0);
  expect(result.message).toContain("temporarily paused");
});

test("recovery pilot origin alone enables the protected flow", async ({ page }) => {
  const result = await page.evaluate(() => {
    const matches = [
      _csIndexRecoveryPilotEnabled("https://bcoffense-recovery-test.pages.dev"),
      _csIndexRecoveryPilotEnabled("http://bcoffense-recovery-test.pages.dev"),
      _csIndexRecoveryPilotEnabled("https://bcoffense-recovery-test.pages.dev:8443"),
      _csIndexRecoveryPilotEnabled("https://bcoffense.pages.dev"),
      _csIndexRecoveryPilotEnabled("https://example-bcoffense-recovery-test.pages.dev"),
    ];
    const originalEnabled = window._csIndexRecoveryPilotEnabled;
    const originalProtected = window._csRecoverCallSheetIndexCardProtected;
    try {
      window._csIndexRecoveryPilotEnabled = () => true;
      window._csRecoverCallSheetIndexCardProtected = () => "protected";
      return { matches, result: recoverCallSheetIndexCard() };
    } finally {
      window._csIndexRecoveryPilotEnabled = originalEnabled;
      window._csRecoverCallSheetIndexCardProtected = originalProtected;
    }
  });
  expect(result.matches).toEqual([true, false, false, false, false]);
  expect(result.result).toBe("protected");
});

for (const mode of ["success", "wrong-conflict", "stale-accepted", "head-changed", "outside-pilot"]) {
  test(`read-only Index Card revision diagnostic ${mode}`, async ({ page }) => {
    const result = await page.evaluate(async (scenario) => {
      const card = _csNewCard("Diagnostic");
      card.front.push({ id: "keep", label: "Keep" });
      callSheetSettings.indexCards = [card];
      _csIndexCardId = card.id;
      const original = {
        enabled: window._csIndexRecoveryPilotEnabled,
        user: window.getCurrentAuthUser,
        fetch: window.fetch,
        modal: window.showModal,
        toast: window.showToast,
      };
      const before = JSON.stringify(callSheetSettings);
      const current = "a".repeat(64);
      const old = "b".repeat(64);
      const requests = [];
      let message = "";
      window._csIndexRecoveryPilotEnabled = () => scenario !== "outside-pilot";
      window.getCurrentAuthUser = () => ({ teamId: "test-team", username: "admin", role: "admin" });
      window.showModal = async (text) => { message = text; };
      window.showToast = (text) => { message = text; };
      window.fetch = async (url, options) => {
        requests.push({ url: String(url), method: options?.method || "GET", headers: options?.headers });
        const query = new URL(String(url), location.origin).searchParams;
        const expected = query.get("expectedRevision");
        let body = { ok: true, workspaceRevision: current, candidates: [{ sourceRevision: old }] };
        let status = 200;
        if (expected === current) body = { ok: true, workspaceRevision: current, card: safeDeepClone(card) };
        if (expected === old) {
          if (scenario === "stale-accepted") body = { ok: true, workspaceRevision: current, card: safeDeepClone(card) };
          else {
            status = 409;
            body = { ok: false, error: scenario === "wrong-conflict" ? "The team or staff session changed." : "The team workspace changed. Search cloud history again." };
          }
        }
        if (scenario === "head-changed" && requests.length === 4) body.workspaceRevision = "c".repeat(64);
        return new Response(JSON.stringify(body), { status });
      };
      try {
        await testCallSheetIndexCardRevision();
        return { requests, message, unchanged: JSON.stringify(callSheetSettings) === before };
      } finally {
        window._csIndexRecoveryPilotEnabled = original.enabled;
        window.getCurrentAuthUser = original.user;
        window.fetch = original.fetch;
        window.showModal = original.modal;
        window.showToast = original.toast;
      }
    }, mode);
    expect(result.unchanged).toBe(true);
    if (mode === "outside-pilot") {
      expect(result.requests).toHaveLength(0);
      expect(result.message).toContain("only in the recovery pilot");
      return;
    }
    expect(result.requests.map((request) => request.method)).toEqual(Array(result.requests.length).fill("GET"));
    expect(result.requests.every((request) => request.headers["X-BC-Expected-Team"] === "test-team" && request.headers["X-BC-Expected-Actor"] === "admin")).toBe(true);
    expect(result.requests).toHaveLength(mode === "success" || mode === "head-changed" ? 4 : 3);
    expect(result.message).toContain(mode === "success" ? "rejected the older revision with HTTP 409" :
      mode === "head-changed" ? "workspace changed during the test" : "unexpected response");
  });
}

test("pilot recovery controls reject other origins and teams before applying", async ({ page }) => {
  const outsideOrigin = await page.evaluate(async () => {
    let applied = false;
    window.getCurrentAuthUser = () => ({ teamId: "recovery-test-team", username: "admin", role: "admin" });
    const message = await window.workspaceSync.protectedIndexCardRecovery("a".repeat(64), () => {
      applied = true;
    }, "after-apply").then(() => "", (error) => error.message);
    return { applied, message };
  });
  expect(outsideOrigin.applied).toBe(false);
  expect(outsideOrigin.message).toContain("only to the isolated pilot administrator");
  const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8").replace(
    'origin === "https://bcoffense-recovery-test.pages.dev"',
    '(origin === "https://bcoffense-recovery-test.pages.dev" || origin === window.location.origin)',
  );
  await page.addScriptTag({ content: source });
  const outsideTeam = await page.evaluate(async () => {
    let applied = false;
    window.getCurrentAuthUser = () => ({ teamId: "another-team", username: "admin", role: "admin" });
    const message = await window.workspaceSync.protectedIndexCardRecovery("a".repeat(64), () => {
      applied = true;
    }, "after-publish").then(() => "", (error) => error.message);
    return { applied, message };
  });
  expect(outsideTeam.applied).toBe(false);
  expect(outsideTeam.message).toContain("only to the isolated pilot administrator");
});

test("pilot recovery control requires confirmation and an unchanged session", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const user = { teamId: "recovery-test-team", username: "admin", role: "admin", loginAt: "first" };
    const card = _csNewCard("Pilot");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    window.getCurrentAuthUser = () => user;
    window._csIndexRecoveryPilotEnabled = () => true;
    const modes = [];
    window._csRecoverCallSheetIndexCardProtected = (mode) => modes.push(mode);
    window.showConfirm = async () => false;
    await testCallSheetIndexCardRecovery("after-apply");
    window.showConfirm = async () => { user.loginAt = "second"; return true; };
    await testCallSheetIndexCardRecovery("after-apply");
    window.showConfirm = async () => true;
    await testCallSheetIndexCardRecovery("after-publish");
    return modes;
  });
  expect(result).toEqual(["after-publish"]);
});

for (const changed of [false, true]) {
  test(`pilot after-apply pause ${changed ? "retains a changed card for review" : "releases an unmodified recovery"}`, async ({ page }) => {
    const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8").replace(
      'origin === "https://bcoffense-recovery-test.pages.dev"',
      '(origin === "https://bcoffense-recovery-test.pages.dev" || origin === window.location.origin)',
    );
    await page.addScriptTag({ content: source });
    await page.evaluate(() => {
      const teamId = "recovery-test-team";
      const revision = "a".repeat(64);
      window.getCurrentAuthUser = () => ({ teamId, username: "admin", role: "admin" });
      window.appStartup.shouldSuppressCloudAutoPush = () => false;
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: teamId, lastWorkspaceRevision: revision,
        workspaceSeasonOrigin: { teamId, seasonId: null },
      });
      const card = _csNewCard("Pilot");
      card.front.push({ id: "current", label: "Current" });
      callSheetSettings.indexCards = [card];
      _csIndexCardId = card.id;
      _csIndexSide = "front";
      storageManager.set(STORAGE_KEYS.CALL_SHEET_SETTINGS, callSheetSettings, { skipCloudAutoPush: true });
      window.showListPicker = async () => "b".repeat(64);
      window.showConfirm = async () => true;
      window.showModal = () => new Promise((resolve) => {
        window.resumePilotRecovery = resolve;
      });
      window.fetch = async (url) => new Response(JSON.stringify(String(url).includes("sourceRevision=")
        ? { ok: true, workspaceRevision: revision, card: { ...card, front: [{ id: "old", label: "Recovered" }] } }
        : { ok: true, workspaceRevision: revision, candidates: [{ sourceRevision: "b".repeat(64), historicalRevisionAt: 1 }] }),
      { status: 200, headers: { "Content-Type": "application/json" } });
      window.pilotRecoveryResult = _csRecoverCallSheetIndexCardProtected("after-apply");
    });
    await page.waitForFunction(() => window.resumePilotRecovery);
    const held = await page.evaluate(async () => ({
      card: callSheetSettings.indexCards[0].front[0].label,
      journal: await storageManager.getPendingWorkspaceSyncLedger("recovery-test-team"),
    }));
    expect(held.card).toBe("Recovered");
    expect(held.journal).toMatchObject({ v: 2, reviewRequired: true });
    expect(held.journal.keys).toContain("callSheetSettings");
    const result = await page.evaluate(async (edit) => {
      if (edit) {
        callSheetSettings.indexCards[0].front[0].label = "Newer";
        saveCallSheetSettings();
      }
      window.resumePilotRecovery();
      await window.pilotRecoveryResult;
      return {
        card: callSheetSettings.indexCards[0].front[0].label,
        journal: await storageManager.getPendingWorkspaceSyncLedger("recovery-test-team"),
      };
    }, changed);
    expect(result.card).toBe(changed ? "Newer" : "Recovered");
    expect(result.journal.reviewRequired).toBe(changed);
  });
}

test("pilot publish pause is armed only for the recovered journal", async ({ page }) => {
  const source = readFileSync(join(__dirname, "../../js/cloud-sync.js"), "utf8")
    .replace('origin === "https://bcoffense-recovery-test.pages.dev"',
      '(origin === "https://bcoffense-recovery-test.pages.dev" || origin === window.location.origin)')
    .replace("  window.openCloudSyncModal = openCloudSyncModal;",
      "  window.inspectPilotPause = () => recoveryPilotPublishPause;\n  window.openCloudSyncModal = openCloudSyncModal;");
  await page.addScriptTag({ content: source });
  const result = await page.evaluate(async () => {
    const teamId = "recovery-test-team";
    const revision = "a".repeat(64);
    window.getCurrentAuthUser = () => ({ teamId, username: "admin", role: "admin" });
    window.appStartup.shouldSuppressCloudAutoPush = () => false;
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
      workspaceTeamId: teamId, lastWorkspaceRevision: revision,
      workspaceSeasonOrigin: { teamId, seasonId: null },
    });
    const card = _csNewCard("Pilot");
    card.front.push({ id: "current", label: "Current" });
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    _csIndexSide = "front";
    storageManager.set(STORAGE_KEYS.CALL_SHEET_SETTINGS, callSheetSettings, { skipCloudAutoPush: true });
    window.showListPicker = async () => "b".repeat(64);
    window.showConfirm = async () => true;
    window.fetch = async (url) => new Response(JSON.stringify(String(url).includes("sourceRevision=")
      ? { ok: true, workspaceRevision: revision, card: { ...card, front: [{ id: "old", label: "Recovered" }] } }
      : { ok: true, workspaceRevision: revision, candidates: [{ sourceRevision: "b".repeat(64), historicalRevisionAt: 1 }] }),
    { status: 200, headers: { "Content-Type": "application/json" } });
    await _csRecoverCallSheetIndexCardProtected("after-publish");
    return {
      pause: window.inspectPilotPause(),
      journal: await storageManager.getPendingWorkspaceSyncLedger(teamId),
    };
  });
  expect(result.journal).toMatchObject({ v: 2, reviewRequired: false });
  expect(result.pause).toMatchObject({ intentId: result.journal.intentId, generation: result.journal.generation });
});

for (const mode of ["success", "concurrent", "save-failure", "linked", "same-content", "auth-change", "library-failure", "library-concurrent"]) {
  test(`Index Card cloud recovery ${mode}`, async ({ page }) => {
    const result = await page.evaluate(async (scenario) => {
      const teamId = `card-recovery-${crypto.randomUUID()}`;
      const revision = "a".repeat(64);
      const user = { teamId, username: "admin", role: "admin" };
      window.getCurrentAuthUser = () => user;
      storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
        workspaceTeamId: teamId, lastWorkspaceRevision: revision,
        workspaceSeasonOrigin: { teamId, seasonId: null },
      });
      const card = _csNewCard("Keep");
      card.front.push({ id: "keep", label: "Current" });
      if (["linked", "library-failure", "library-concurrent"].includes(scenario)) {
        card.libraryId = "library-a";
        card.libraryName = "Keep";
        storageManager.set(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
          id: "library-a", name: "Keep", card: _csSnapshotIndexCard(card),
        }], { skipCloudAutoPush: true });
      }
      callSheetSettings.indexCards = [card];
      _csIndexCardId = card.id;
      _csIndexSide = "front";
      storageManager.set(STORAGE_KEYS.CALL_SHEET_SETTINGS, callSheetSettings, { skipCloudAutoPush: true });
      const originalFetch = window.fetch;
      const originalList = window.showListPicker;
      const originalConfirm = window.showConfirm;
      const originalGet = storageManager.getPendingWorkspaceSyncLedger;
      const originalSet = storageManager.set;
      const originalSuppress = window.appStartup.shouldSuppressCloudAutoPush;
      window.appStartup.shouldSuppressCloudAutoPush = () => false;
      let ledgerReads = 0;
      const requests = [];
      window.showListPicker = async () => "b".repeat(64);
      window.showConfirm = async () => true;
      window.fetch = async (url, options) => {
        requests.push({ url: String(url), method: options?.method || "GET", headers: options?.headers });
        const preview = String(url).includes("sourceRevision=");
        return new Response(JSON.stringify(preview
          ? { ok: true, workspaceRevision: revision, card: scenario === "same-content" ? safeDeepClone(card) : { ...card, libraryId: "historical-link", front: [{ id: "old", label: "Recovered" }] } }
          : { ok: true, workspaceRevision: revision, candidates: [{ sourceRevision: "b".repeat(64), historicalRevisionAt: 1, frontBuckets: 1, backBuckets: 0 }] }),
        { status: 200, headers: { "Content-Type": "application/json" } });
      };
      storageManager.getPendingWorkspaceSyncLedger = function (id) {
        ledgerReads++;
        if (scenario === "concurrent" && ledgerReads === 2) {
          callSheetSettings.indexCards[0].front[0].label = "Newer";
          saveCallSheetSettings();
        }
        if (scenario === "auth-change" && ledgerReads === 2) user.username = "other-admin";
        if (scenario === "library-concurrent" && ledgerReads === 2) {
          originalSet.call(storageManager, STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
            id: "library-a", name: "Newer library", card: _csSnapshotIndexCard(card),
          }], { skipCloudAutoPush: true });
        }
        return originalGet.call(this, id);
      };
      storageManager.set = function (key, value, options) {
        if (scenario === "save-failure" && key === STORAGE_KEYS.CALL_SHEET_SETTINGS) return false;
        if (scenario === "library-failure" && key === STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY) return false;
        return originalSet.call(this, key, value, options);
      };
      try {
        await _csRecoverCallSheetIndexCardProtected();
        await new Promise((resolve) => setTimeout(resolve, 100));
        return {
          card: safeDeepClone(callSheetSettings.indexCards[0]),
          saved: storageManager.get(STORAGE_KEYS.CALL_SHEET_SETTINGS).indexCards[0],
          journal: await originalGet.call(storageManager, teamId),
          library: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, []),
          requests, message: document.querySelector(".toast")?.textContent,
        };
      } finally {
        window.fetch = originalFetch;
        window.showListPicker = originalList;
        window.showConfirm = originalConfirm;
        storageManager.getPendingWorkspaceSyncLedger = originalGet;
        storageManager.set = originalSet;
        window.appStartup.shouldSuppressCloudAutoPush = originalSuppress;
      }
    }, mode);
    expect(result.requests.map((request) => request.method)).toEqual(["GET", "GET"]);
    for (const request of result.requests) {
      expect(request.headers["X-BC-Expected-Actor"]).toBe("admin");
      expect(request.headers["X-BC-Expected-Team"]).toMatch(/^card-recovery-/);
    }
    const success = ["success", "linked", "same-content"].includes(mode);
    expect(result.card.front[0].label).toBe(mode === "concurrent" ? "Newer" : mode === "same-content" ? "Current" : "Recovered");
    expect(result.saved.front[0].label).toBe(["save-failure", "same-content"].includes(mode) ? "Current" : mode === "concurrent" ? "Newer" : "Recovered");
    if (mode === "same-content") {
      expect(result.journal).toBeNull();
    } else {
      expect(result.journal, JSON.stringify(result)).toMatchObject({ v: 2, baseRevision: "a".repeat(64), reviewRequired: !success });
      if (mode !== "save-failure") expect(result.journal.keys).toContain("callSheetSettings");
    }
    if (["linked", "library-failure", "library-concurrent"].includes(mode)) {
      expect(result.card.libraryId).toBe("library-a");
      if (mode === "linked") {
        expect(result.library[0].card.front[0].label).toBe("Recovered");
        expect(result.journal.keys).toContain("callSheetIndexCardLibrary");
      }
      if (mode === "library-concurrent") expect(result.library[0].name).toBe("Newer library");
    } else {
      expect(result.card.libraryId).toBeUndefined();
    }
    expect(result.message.toLowerCase()).toContain(mode === "same-content" ? "already matches" : success ? "recovered" : "review");
  });
}

test("Index Card history selection rejects a newer edit before changing anything", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Before");
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    const originalFetch = window.fetch;
    const originalPicker = window.showListPicker;
    const originalUser = window.getCurrentAuthUser;
    window.getCurrentAuthUser = () => ({ teamId: "team", username: "admin", role: "admin" });
    const requests = [];
    window.fetch = async (url) => {
      requests.push(String(url));
      return new Response(JSON.stringify({ ok: true, workspaceRevision: "a".repeat(64), candidates: [{ sourceRevision: "b".repeat(64) }] }));
    };
    window.showListPicker = async () => { card.name = "Newer"; return "b".repeat(64); };
    try {
      await _csRecoverCallSheetIndexCardProtected();
      return { name: card.name, requests: requests.length, message: document.querySelector(".toast")?.textContent };
    } finally {
      window.fetch = originalFetch;
      window.showListPicker = originalPicker;
      window.getCurrentAuthUser = originalUser;
    }
  });
  expect(result.name).toBe("Newer");
  expect(result.requests).toBe(1);
  expect(result.message).toContain("changed");
});

test("Index Card history selection rejects a newer library edit", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const card = _csNewCard("Before");
    card.libraryId = "library-a";
    callSheetSettings.indexCards = [card];
    _csIndexCardId = card.id;
    storageManager.set(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{ id: "library-a", name: "Before", card: _csSnapshotIndexCard(card) }]);
    const originalFetch = window.fetch;
    const originalPicker = window.showListPicker;
    const originalUser = window.getCurrentAuthUser;
    window.getCurrentAuthUser = () => ({ teamId: "team", username: "admin", role: "admin" });
    let requests = 0;
    window.fetch = async () => {
      requests++;
      return new Response(JSON.stringify({ ok: true, workspaceRevision: "a".repeat(64), candidates: [{ sourceRevision: "b".repeat(64) }] }));
    };
    window.showListPicker = async () => {
      storageManager.set(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{ id: "library-a", name: "Newer", card: _csSnapshotIndexCard(card) }]);
      return "b".repeat(64);
    };
    try {
      await _csRecoverCallSheetIndexCardProtected();
      return { requests, library: _csIndexCardLibrary(), message: document.querySelector(".toast")?.textContent };
    } finally {
      window.fetch = originalFetch;
      window.showListPicker = originalPicker;
      window.getCurrentAuthUser = originalUser;
    }
  });
  expect(result.requests).toBe(1);
  expect(result.library[0].name).toBe("Newer");
  expect(result.message).toContain("changed");
});

test("play menu escapes category names and rejects a replaced call", async ({ page }) => {
  const result = await page.evaluate(() => {
    const original = { play: "Original" };
    callSheet["2nd-medium"].left = [original];
    callSheetSettings.customNames["2nd-long"] = '<img src=x onerror="window.csInjected=1">';
    showPlayContextMenu({ preventDefault() {}, clientX: 20, clientY: 20 }, "2nd-medium", "left", 0);
    const menu = document.querySelector(".cs-context-menu");
    const injected = menu.querySelector("img");
    const name = menu.querySelector('[data-action="copy"][data-cat="2nd-long"]').textContent;
    callSheet["2nd-medium"].left[0] = { play: "Replacement" };
    menu.querySelector('[data-action="clearFormat"]').click();
    return { injected: Boolean(injected), name, play: callSheet["2nd-medium"].left[0], message: document.querySelector(".toast")?.textContent };
  });
  expect(result.injected).toBe(false);
  expect(result.name).toContain("<img");
  expect(result.play).toEqual({ play: "Replacement" });
  expect(result.message).toContain("changed");
});

test("tag editors and Game Plan routing reject newer work", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const play = { play: "Original" };
    callSheet["2nd-medium"].left = [play];
    const originalEditor = window.showCustomTagEditorModal;
    const originalConfirm = window.showConfirm;
    try {
      window.showCustomTagEditorModal = async () => {
        play.cellNote = "Newer note";
        return ["Stale tag"];
      };
      showPlayContextMenu({ preventDefault() {}, clientX: 20, clientY: 20 }, "2nd-medium", "left", 0);
      document.querySelector('.cs-context-menu [data-action="editFormationTags"]').click();
      await Promise.resolve();
      const tagMessage = document.querySelector(".toast")?.textContent;
      window._gpDrawerVisiblePlays = [{ play: "Route", type: "Run" }];
      window.showConfirm = async () => {
        callSheet["2nd-medium"].right.push({ play: "Newer call" });
        return true;
      };
      await autoRouteGameplanDrawerPlays();
      return { play: safeDeepClone(play), right: safeDeepClone(callSheet["2nd-medium"].right), tagMessage, routeMessage: document.querySelector(".toast")?.textContent };
    } finally {
      window.showCustomTagEditorModal = originalEditor;
      window.showConfirm = originalConfirm;
    }
  });
  expect(result.play).toEqual({ play: "Original", cellNote: "Newer note" });
  expect(result.right).toEqual([{ play: "Newer call" }]);
  expect(result.tagMessage).toContain("changed");
  expect(result.routeMessage).toContain("changed");
});

test("save failures remain visible after cell, sort, and layout actions", async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalSet = storageManager.set;
    const failedKeys = new Set([STORAGE_KEYS.CALL_SHEET, STORAGE_KEYS.CALLSHEET_CATEGORY_ORDER]);
    callSheet["2nd-medium"].left = [{ play: "B" }, { play: "A" }];
    saveCallSheet();
    storageManager.set = function (key, value, options) {
      if (failedKeys.has(key)) return false;
      return originalSet.call(this, key, value, options);
    };
    try {
      showPlayContextMenu({ preventDefault() {}, clientX: 20, clientY: 20 }, "2nd-medium", "left", 0);
      document.querySelector(".cs-ctx-note-input").value = "Pressure";
      document.querySelector('.cs-context-menu [data-action="saveNote"]').click();
      const cellMessage = document.querySelector(".toast")?.textContent;
      applyCsSort("2nd-medium");
      const sortMessage = document.querySelector(".toast")?.textContent;
      resetCategoryOrder();
      const layoutMessage = document.querySelector(".toast")?.textContent;
      storageManager.set = originalSet;
      const retried = retryCallSheetWrites();
      return { cellMessage, sortMessage, layoutMessage, retried, pending: hasUnsavedCallSheetWrites() };
    } finally {
      storageManager.set = originalSet;
    }
  });
  expect(result.cellMessage).toContain("could not be saved");
  expect(result.sortMessage).toContain("could not be saved");
  expect(result.layoutMessage).toContain("could not be saved");
  expect(result.retried).toBe(true);
  expect(result.pending).toBe(false);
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
