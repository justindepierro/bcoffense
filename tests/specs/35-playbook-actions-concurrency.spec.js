const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  test.skip(testInfo.tags.includes("@chromium-desktop") && testInfo.project.name !== "chromium-desktop", "Requires the desktop Playbook.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    plays = [{ id: "a", play: "Alpha" }, { id: "b", play: "Bravo" }];
    filteredPlays = plays.slice();
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
  });
});

test("desktop collections keep keyboard focus through nested delete and dismissal", { tag: "@chromium-desktop" }, async ({ page }) => {
  const filters = page.locator("#pbFilterToggleBtn");
  await filters.click();
  const drawer = page.locator("#pbFilterDrawer");
  const trigger = drawer.locator("#pbCollectionsTrigger");
  await drawer.getByRole("button", { name: /Save Collection/i }).click();
  const save = page.getByRole("dialog", { name: "Save Collection" });
  await save.locator("input").fill("Audit collection");
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await trigger.click();
  const panel = page.locator("#pbCollectionsPanel");
  const close = panel.getByRole("button", { name: "Close collections" });
  const remove = panel.getByRole("button", { name: "Delete collection Audit collection" });
  await expect(panel).toHaveClass(/open/);
  await expect(panel).not.toHaveAttribute("inert", "");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();

  const confirm = page.getByRole("dialog", { name: "Delete Collection" });
  await remove.click();
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  await expect(drawer).toHaveAttribute("aria-hidden", "false");
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);

  await page.keyboard.press("Enter");
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  await expect(panel).toHaveClass(/open/);
  await expect(drawer).toHaveAttribute("aria-hidden", "false");

  await page.keyboard.press("Escape");
  await expect(panel).not.toHaveClass(/open/);
  await expect(panel).toHaveAttribute("inert", "");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  await expect(drawer).toHaveAttribute("aria-hidden", "false");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveAttribute("aria-hidden", "true");
  await expect(filters).toBeFocused();
});

test("restoring a playbook refreshes counts and available filters", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const restored = [{ id: "restored", play: "Restored Play", type: "Pass", personnel: "11" }];
    if (!await storageManager.setPlaybook(restored)) throw new Error("Fixture save failed.");
    plays = [];
    filteredPlays = [];
    selectedRowIndex = 0;
    invalidateFilterCache();
    updateStatsBar();
    getFilterCache();
    await restoreStoredPlaybookSession(restored);
    return {
      types: getFilterCache().types,
      personnel: getFilterCache().personnels,
      selectedRowIndex,
    };
  });
  expect(result).toEqual({ types: ["Pass"], personnel: ["11"], selectedRowIndex: -1 });
  await expect(page.locator("#statsBar .stat-item--total .stat-count")).toHaveText("1");
});

test("reloading stored workspace data refreshes playbook counts and filters", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const restored = [{ id: "restored", play: "Restored Play", type: "Pass", personnel: "11" }];
    if (!await storageManager.setPlaybook(restored)) throw new Error("Fixture save failed.");
    plays = [];
    filteredPlays = [];
    selectedRowIndex = 0;
    invalidateFilterCache();
    updateStatsBar();
    getFilterCache();
    await reloadAppFromStorage();
    return {
      types: getFilterCache().types,
      personnel: getFilterCache().personnels,
      selectedRowIndex,
    };
  });
  expect(result).toEqual({ types: ["Pass"], personnel: ["11"], selectedRowIndex: -1 });
  await expect(page.locator("#statsBar .stat-item--total .stat-count")).toHaveText("1");
});

test("dark playbook cards retain readable text contrast", async ({ page }) => {
  await page.setViewportSize({ width: 703, height: 597 });
  const colors = await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    filteredPlays = plays.slice();
    renderPlaybook();
    const text = document.querySelector(".pb-card .pb-card-play");
    const textStyle = getComputedStyle(text);
    return {
      background: textStyle.backgroundColor,
      backgroundImage: textStyle.backgroundImage,
      foreground: textStyle.color,
    };
  });
  expect(colors.backgroundImage).toBe("none");
  const luminance = (color) => {
    const channels = color.match(/\d+/g).slice(0, 3).map((channel) => Number(channel) / 255);
    const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const values = [luminance(colors.background), luminance(colors.foreground)].sort((a, b) => b - a);
  expect((values[0] + 0.05) / (values[1] + 0.05)).toBeGreaterThanOrEqual(4.5);
});

test("ready tutorial badges open the viewer from playbook cards", async ({ page }) => {
  await page.setViewportSize({ width: 703, height: 597 });
  await page.evaluate(() => {
    window.playVideos.hasForPlay = (play) => play.id === "a";
    window.openPlaybookTutorialViewer = (index) => { window.tutorialIndex = index; };
    filteredPlays = plays.slice();
    renderPlaybook();
  });
  const cards = page.locator(".pb-card");
  const tutorial = cards.first().getByRole("button", { name: "Watch tutorial video" });
  await expect(tutorial).toBeVisible();
  await expect(tutorial.locator("use")).toHaveAttribute("href", /#books$/);
  await expect(page.locator("#playbookTable .pb-tutorial-badge use").first()).toHaveAttribute("href", /#books$/);
  await expect(cards.nth(1).getByRole("button", { name: "Watch tutorial video" })).toHaveCount(0);
  await tutorial.click();
  await expect.poll(() => page.evaluate(() => window.tutorialIndex)).toBe("0");
});

test("the floating add play button opens the editor only on the playbook", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const viewports = testInfo.project.name === "chromium-desktop"
    ? [{ width: 1280, height: 800 }, { width: 390, height: 844 }]
    : [page.viewportSize()];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const add = page.locator(".quick-tools-add");
    const tools = page.locator("#quickToolsFab");
    if (/ipad/i.test(testInfo.project.name) && !(await tools.isVisible())) {
      await expect(add).toBeHidden();
      continue;
    }
    await expect(add).toBeVisible();
    const addBox = await add.boundingBox();
    const toolsBox = await tools.boundingBox();
    expect(addBox.width).toBeGreaterThanOrEqual(44);
    expect(addBox.height).toBeGreaterThanOrEqual(44);
    expect(addBox.x).toBeGreaterThanOrEqual(0);
    expect(addBox.y).toBeGreaterThanOrEqual(0);
    expect(addBox.x + addBox.width).toBeLessThanOrEqual(toolsBox.x);
    await add.click();
    await expect(page.locator("#playEditorOverlay")).toBeVisible();
    await page.evaluate(() => closePlayEditor());
  }
  await goToTab(page, "script");
  await expect(page.locator(".quick-tools-add")).toBeHidden();
});

test("the playbook toolbar remains compact in a short landscape window", async ({ page }) => {
  await page.setViewportSize({ width: 703, height: 597 });
  await expect(page.locator("body")).toHaveClass(/shell-tablet/);
  const sizes = await page.evaluate(() => ({
    toolbar: document.querySelector(".pb-top-row").getBoundingClientRect().height,
    search: document.querySelector(".pb-search-wrap").getBoundingClientRect().height,
  }));
  expect(sizes.toolbar).toBeLessThan(160);
  expect(sizes.search).toBeLessThan(60);
});

test("sorting keeps the selected play instead of selecting the new row occupant", async ({ page }) => {
  const selected = await page.evaluate(() => {
    selectPlaybookRow(1);
    currentSortColumn = "play";
    currentSortDirection = "desc";
    applyCurrentSort();
    return filteredPlays[selectedRowIndex]?.play;
  });
  expect(selected).toBe("Bravo");
});

test("filtering preserves the selected play when visible and clears it when excluded", async ({ page }) => {
  const result = await page.evaluate(() => {
    selectPlaybookRow(1);
    document.getElementById("searchPlay").value = "Bravo";
    filterPlays();
    const retained = { selectedRowIndex, play: filteredPlays[selectedRowIndex]?.play };
    document.getElementById("searchPlay").value = "Alpha";
    filterPlays();
    return { retained, selectedRowIndex, visible: filteredPlays.map((play) => play.play) };
  });
  expect(result).toEqual({
    retained: { selectedRowIndex: 0, play: "Bravo" },
    selectedRowIndex: -1,
    visible: ["Alpha"],
  });
});

test("loading a saved collection does not select a different play", async ({ page }) => {
  const result = await page.evaluate(() => {
    selectPlaybookRow(0);
    _loadCollectionByKeys({ playKeys: [{ formation: undefined, play: "Bravo" }] });
    return { selectedRowIndex, visible: filteredPlays.map((play) => play.play) };
  });
  expect(result).toEqual({ selectedRowIndex: -1, visible: ["Bravo"] });
});

test("saved collections restore advanced filters after a reload", async ({ page }) => {
  await page.evaluate(async () => {
    document.getElementById("pbUnusedFilter").checked = true;
    playbookMediaFilters.add("hasClips");
    showPrompt = async () => "Advanced collection";
    await savePlayCollection();
  });
  await page.reload();
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const result = await page.evaluate(() => {
    const collections = storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS, []);
    const index = collections.findIndex((item) => item.name === "Advanced collection");
    if (index < 0) throw new Error("Saved collection did not survive reload");
    loadCollection(index);
    return {
      unused: document.getElementById("pbUnusedFilter").checked,
      clips: playbookMediaFilters.has("hasClips"),
      id: collections[index].playKeys[0].sourceId,
    };
  });
  expect(result).toEqual({ unused: true, clips: true, id: "a" });
});

test("collection transfers retain the selected play identity and mark the script dirty", async ({ page }) => {
  const result = await page.evaluate(async () => {
    plays = [
      { id: "a", formation: "Trips", play: "Mesh", personnel: "11" },
      { id: "b", formation: "Trips", play: "Mesh", personnel: "12" },
    ];
    filteredPlays = [plays[1]];
    script = [{ isSeparator: true, id: "period", label: "Team" }];
    showPrompt = async () => "Personnel";
    await savePlayCollection();
    showConfirm = async () => true;
    await sendCollectionToScript(0);
    return {
      playbookId: script[1]?.playbookId,
      personnel: script[1]?.personnel,
      dirty: scriptDirty,
    };
  });
  expect(result).toEqual({ playbookId: "b", personnel: "12", dirty: true });
});

test("saving a filtered play keeps the selected play and persists its edit", async ({ page }) => {
  await page.evaluate(() => {
    document.getElementById("searchPlay").value = "Bravo";
    filterPlays();
    selectPlaybookRow(0);
    openPlayEditor(0);
  });
  await page.locator("#pe-notes").fill("Updated note");
  expect(await page.evaluate(() => savePlayEditor())).toBe(true);
  const result = await page.evaluate(async () => ({
    selected: filteredPlays[selectedRowIndex]?.play,
    saved: (await storageManager.getPlaybook()).find((play) => play.play === "Bravo")?.notes,
  }));
  expect(result).toEqual({ selected: "Bravo", saved: "Updated note" });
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
    showContextMenu = (_event, element) => { menu = element; document.body.appendChild(menu); };
    isAdminUser = () => true;
    openPlayEditor = (index) => { window.openedMenuPlay = filteredPlays[index].play; };
    addToScript = async () => false;
    const messages = [];
    showToast = (message) => messages.push(message);
    _showPlaybookRowContextMenu({}, 0);
    filteredPlays.reverse();
    plays.reverse();
    [...menu.querySelectorAll("button")].find((item) => item.textContent.includes("Edit Play")).click();
    _showPlaybookRowContextMenu({}, 1);
    [...menu.querySelectorAll("button")].find((item) => item.textContent.includes("Add to Script")).click();
    await Promise.resolve();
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

test("optional playbook columns support keyboard entry, sorting, and legacy preferences", { tag: "@chromium-desktop" }, async ({ page }) => {
  await page.evaluate(() => {
    plays = [
      { id: "a", play: "Alpha", personnel: "21", keyPlayer1: "X", keyPlayerName1: "Kai", notes: "Read <Mike>" },
      { id: "b", play: "Bravo", personnel: "11" },
    ];
    filteredPlays = plays.slice();
    storageManager.set(STORAGE_KEYS.COLUMN_VISIBILITY, { formation: false });
    restoreColumnVisibility();
    renderPlaybook();
  });

  const trigger = page.getByRole("button", { name: "Columns", exact: true });
  const menu = page.getByRole("group", { name: "Visible Playbook columns" });
  const heading = (column) => page.locator(`#playbookTable thead th[data-arg="${column}"]`);
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("checkbox", { name: "Play", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("checkbox", { name: "Type", exact: true })).toBeFocused();
  await expect(menu.getByRole("checkbox", { name: "Formation", exact: true })).not.toBeChecked();
  for (const name of ["Personnel", "Key Players", "Notes"]) {
    const checkbox = menu.getByRole("checkbox", { name, exact: true });
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(menu).toBeHidden();

  const rows = page.locator("#playbookTable tbody tr");
  await expect(rows.first().locator(".col-keyPlayers")).toHaveText("X · Kai");
  await expect(rows.first().locator(".col-notes")).toHaveText("Read <Mike>");
  await expect(rows.last().locator(".col-keyPlayers")).toHaveText("-");
  await heading("personnel").click();
  await expect(heading("personnel")).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first().locator(".col-personnel")).toHaveText("11");
  await expect(page.locator("#pbSortPrimary")).toHaveValue("personnel");

  await page.evaluate(() => restoreColumnVisibility());
  await expect(heading("personnel")).toBeVisible();
  await trigger.click();
  await menu.getByRole("button", { name: "Reset Columns" }).click();
  await expect(menu.getByRole("checkbox", { name: "Personnel", exact: true })).not.toBeChecked();
  await expect(menu.getByRole("checkbox", { name: "Formation", exact: true })).toBeChecked();
  await expect(heading("personnel")).toBeHidden();
  await expect(heading("formation")).toBeVisible();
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
