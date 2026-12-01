const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    plays = [{ id: "a", play: "Alpha" }, { id: "b", play: "Bravo" }];
    filteredPlays = plays.slice();
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
  });
});

test("Add to Week keeps the chosen play across playbook reordering", async ({ page }) => {
  await page.evaluate(() => {
    script = [{ isSeparator: true, id: "period", label: "Team" }];
    showListPicker = () => new Promise((resolve) => { window.finishWeekPicker = resolve; });
    window.weekAction = addPlayToWeek(0);
    plays.reverse();
    window.finishWeekPicker("script");
  });
  await page.evaluate(() => window.weekAction);
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator).map((row) => row.play))).toEqual(["Alpha"]);
});

test("adding to script rejects a changed period or source play while the picker is open", async ({ page }) => {
  await page.evaluate(() => {
    script = [
      { isSeparator: true, id: "p1", label: "First" },
      { isSeparator: true, id: "p2", label: "Second" },
    ];
    showListPicker = () => new Promise((resolve) => { window.finishPeriodPicker = resolve; });
    window.addAction = addToScript(0);
    script.reverse();
    window.finishPeriodPicker(0);
  });
  expect(await page.evaluate(() => window.addAction)).toBe(false);
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator).length)).toBe(0);
  await expect(page.locator(".toast-warning")).toContainText("script changed");
  await page.evaluate(() => {
    window.addAction = addToScript(0);
    plays[0].play = "Changed";
    window.finishPeriodPicker(0);
  });
  expect(await page.evaluate(() => window.addAction)).toBe(false);
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator).length)).toBe(0);
});

test("bulk Add to Week chooses a period once and adds the original filtered set", async ({ page }) => {
  await page.evaluate(() => {
    script = [
      { isSeparator: true, id: "p1", label: "First" },
      { isSeparator: true, id: "p2", label: "Second" },
    ];
    window.pickerCalls = 0;
    showListPicker = async (_message, _choices, options) => {
      window.pickerCalls++;
      return options.title === "Add All Filtered to Week" ? "script" : 1;
    };
  });
  await page.evaluate(() => bulkAddFilteredToWeek());
  expect(await page.evaluate(() => ({
    calls: window.pickerCalls,
    rows: script.map((row) => row.label || row.play),
    dirty: scriptDirty,
  }))).toEqual({ calls: 2, rows: ["First", "Second", "Alpha", "Bravo"], dirty: true });
  await expect(page.locator(".toast")).toContainText("2 plays added to Script");
});

test("bulk Add to Week leaves the script alone when the filtered set changes", async ({ page }) => {
  await page.evaluate(() => {
    script = [{ isSeparator: true, id: "p1", label: "First" }];
    showListPicker = () => new Promise((resolve) => { window.finishBulkPicker = resolve; });
    window.bulkAction = bulkAddFilteredToWeek();
    filteredPlays.pop();
    window.finishBulkPicker("script");
  });
  await page.evaluate(() => window.bulkAction);
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator).length)).toBe(0);
  await expect(page.locator(".toast-warning")).toContainText("filtered plays or session changed");
});

test("cancelling bulk period selection does not add plays or report success", async ({ page }) => {
  await page.evaluate(() => {
    script = [{ isSeparator: true, id: "p1", label: "First" }, { isSeparator: true, id: "p2", label: "Second" }];
    showListPicker = async (_message, _choices, options) => options.title === "Add All Filtered to Week" ? "script" : null;
  });
  await page.evaluate(() => bulkAddFilteredToWeek());
  expect(await page.evaluate(() => script.filter((row) => !row.isSeparator).length)).toBe(0);
  await expect(page.locator(".toast-success")).toHaveCount(0);
});

test("row menu resolves the selected play after list changes and does not claim cancelled additions", async ({ page }) => {
  const result = await page.evaluate(async () => {
    let menu;
    showContextMenu = (_event, items) => { menu = items; };
    isAdminUser = () => true;
    openPlayEditor = (index) => { window.openedMenuPlay = filteredPlays[index].play; };
    addToScript = async () => false;
    const messages = [];
    showToast = (message) => messages.push(message);
    _showPlaybookRowContextMenu({}, 0);
    filteredPlays.reverse();
    plays.reverse();
    menu.find((item) => item.label.includes("Edit Play")).action();
    await menu.find((item) => item.label.includes("Add to Script")).action();
    return { opened: window.openedMenuPlay, messages };
  });
  expect(result).toEqual({ opened: "Alpha", messages: [] });
});

test("column changes and resets do not claim success when storage fails", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.COLUMN_VISIBILITY) return false;
      return original.call(this, key, value, options);
    };
    const checkbox = document.querySelector('#columnMenu input[data-arg="formation"]');
    checkbox.checked = false;
    toggleColumn("formation");
  });
  expect(await page.evaluate(() => ({
    checked: document.querySelector('#columnMenu input[data-arg="formation"]').checked,
    visible: columnVisibility.formation,
  }))).toEqual({ checked: true, visible: true });
  await expect(page.locator(".toast-error")).toContainText("column preference");
  await page.evaluate(() => {
    columnVisibility.formation = false;
    storageManager.remove = () => { throw new Error("remove failed"); };
    resetColumnVisibility();
  });
  expect(await page.evaluate(() => columnVisibility.formation)).toBe(false);
  await expect(page.locator(".toast-error").last()).toContainText("columns were reset");
});

test("column changes survive restoration and reset removes the preference", async ({ page }) => {
  await page.evaluate(() => toggleColumn("formation"));
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.COLUMN_VISIBILITY, {}).formation)).toBe(false);
  await page.evaluate(() => {
    columnVisibility.formation = true;
    restoreColumnVisibility();
  });
  expect(await page.evaluate(() => columnVisibility.formation)).toBe(false);
  await page.evaluate(() => resetColumnVisibility());
  expect(await page.evaluate(() => ({
    stored: storageManager.get(STORAGE_KEYS.COLUMN_VISIBILITY, null),
    visible: columnVisibility.formation,
  }))).toEqual({ stored: null, visible: true });
});

test("late like responses cannot overwrite a different play's workflow state", async ({ page }) => {
  await page.evaluate(() => {
    window.likeRequests = [];
    const originalFetch = window.fetch;
    window.fetch = (url, options) => {
      if (!String(url).includes("/like")) return originalFetch(url, options);
      return new Promise((resolve) => { window.likeRequests.push({ resolve, method: options?.method || "GET" }); });
    };
    window.firstLikeLoad = _wfLoadLikeState(plays[0]);
    window.secondLikeLoad = _wfLoadLikeState(plays[1]);
    window.likeRequests[1].resolve({ ok: true, json: async () => ({ ok: true, liked: false, count: 2 }) });
  });
  await page.evaluate(() => window.secondLikeLoad);
  await expect(page.locator("#pbWfLikeBtn")).toHaveAttribute("aria-pressed", "false");
  await page.evaluate(() => {
    window.likeRequests[0].resolve({ ok: true, json: async () => ({ ok: true, liked: true, count: 9 }) });
  });
  await page.evaluate(() => window.firstLikeLoad);
  expect(await page.locator("#pbWfLikeCount").textContent()).toBe("2");
  await page.evaluate(() => {
    window.likeAction = togglePlayLike();
    window.newLikeLoad = _wfLoadLikeState(plays[0]);
    window.likeRequests[3].resolve({ ok: true, json: async () => ({ ok: true, liked: false, count: 4 }) });
  });
  await page.evaluate(() => window.newLikeLoad);
  await page.evaluate(() => {
    window.likeRequests[2].resolve({ ok: true, json: async () => ({ ok: true, liked: true, count: 3 }) });
  });
  await page.evaluate(() => window.likeAction);
  await expect(page.locator("#pbWfLikeBtn")).toHaveAttribute("aria-pressed", "false");
  expect(await page.locator("#pbWfLikeCount").textContent()).toBe("4");
});

test("a failed like update reverts its optimistic change", async ({ page }) => {
  await page.evaluate(async () => {
    window.fetch = async (_url, options) => options?.method === "POST"
      ? { ok: false, json: async () => ({ ok: false, error: "Like rejected" }) }
      : { ok: true, json: async () => ({ ok: true, liked: false, count: 2 }) };
    await _wfLoadLikeState(plays[0]);
    await togglePlayLike();
  });
  await expect(page.locator("#pbWfLikeBtn")).toHaveAttribute("aria-pressed", "false");
  expect(await page.locator("#pbWfLikeCount").textContent()).toBe("2");
  await expect(page.locator(".toast-error")).toContainText("Like rejected");
});

test("reopening a play waits for its pending like before reloading status", async ({ page }) => {
  await page.evaluate(async () => {
    window.likeRequests = [];
    window.fetch = (_url, options) => new Promise((resolve) => {
      window.likeRequests.push({ resolve, method: options?.method || "GET" });
    });
    window.firstLoad = _wfLoadLikeState(plays[0]);
    window.likeRequests[0].resolve({ ok: true, json: async () => ({ ok: true, liked: false, count: 0 }) });
    await window.firstLoad;
    window.likeAction = togglePlayLike();
    window.reopenLoad = _wfLoadLikeState(plays[0]);
  });
  expect(await page.evaluate(() => window.likeRequests.length)).toBe(2);
  expect(await page.locator("#pbWfLikeBtn").isDisabled()).toBe(true);
  await page.evaluate(() => window.likeRequests[1].resolve({ ok: true, json: async () => ({ ok: true, liked: true, count: 1 }) }));
  await page.evaluate(() => window.likeAction);
  await page.waitForFunction(() => window.likeRequests.length === 3);
  await page.evaluate(() => window.likeRequests[2].resolve({ ok: true, json: async () => ({ ok: true, liked: true, count: 1 }) }));
  await page.evaluate(() => window.reopenLoad);
  await expect(page.locator("#pbWfLikeBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator("#pbWfLikeCount").textContent()).toBe("1");
});
