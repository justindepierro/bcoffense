const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    plays = [{ id: "p1", type: "Run", personnel: "11", formation: "Trips", play: "Power", basePlay: "Old" }];
    filteredPlays = plays.slice();
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{ cards: [{ data: [{ ...plays[0] }] }] }]);
    showChoice = () => new Promise((resolve) => { window.finishCsvChoice = resolve; });
    showConfirm = () => new Promise((resolve) => { window.finishCsvConfirm = resolve; });
    showModal = async (_message, options) => { window.csvModalTitle = options?.title; };
  });
});

async function startCsv(page) {
  await page.evaluate(() => {
    const file = new File(["PlayType,Personnel,Formation,Play,BasePlay\nRun,11,Trips,Power,New"], "plays.csv", { type: "text/csv" });
    handleFileUpload({ target: { files: [file] } });
  });
}

test("a stale CSV merge leaves the other tab and linked references untouched", async ({ page }) => {
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  const sibling = await page.context().newPage();
  try {
    await sibling.goto("/offline.html");
    await sibling.addScriptTag({ url: "/js/utils.js" });
    await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
    await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
    await sibling.addScriptTag({ url: "/js/storage.js" });
    await sibling.evaluate(async () => {
      const current = await storageManager.getPlaybook();
      current[0].basePlay = "Other tab";
      if (!await storageManager.setPlaybook(current)) throw new Error("Competing save failed.");
    });
    await page.evaluate(() => window.finishCsvChoice("merge"));
    await expect(page.locator(".toast-error")).toContainText("Nothing was imported");
    expect(await page.evaluate(async () => ({
      stored: (await storageManager.getPlaybook())[0].basePlay,
      local: plays[0].basePlay,
      wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
    }))).toEqual({ stored: "Other tab", local: "Old", wristband: "Old" });
  } finally {
    await sibling.close();
  }
});

test("a failed merge does not mutate linked references or claim success", async ({ page }) => {
  await page.evaluate(() => { storageManager.setPlaybook = async () => false; });
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await expect(page.locator(".toast-error")).toContainText("not confirmed saved");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook())[0].basePlay,
    local: plays[0].basePlay,
    wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
    modal: window.csvModalTitle || "",
  }))).toEqual({ stored: "Old", local: "Old", wristband: "Old", modal: "" });
});

test("lock loss reports an uncertain CSV import and leaves linked references unchanged", async ({ page }) => {
  await page.evaluate(() => {
    storageManager.setPlaybook = async () => {
      const error = new Error("tab lock lost");
      error.code = "BC_TAB_LOCK_LOST";
      throw error;
    };
  });
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await expect(page.locator(".toast-error")).toContainText("import may have been saved");
  expect(await page.evaluate(() => ({
    local: plays[0].basePlay,
    wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
    modal: window.csvModalTitle || "",
  }))).toEqual({ local: "Old", wristband: "Old", modal: "" });
});

test("a full replacement rejects a change made during confirmation", async ({ page }) => {
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("replace"));
  await page.waitForFunction(() => typeof window.finishCsvConfirm === "function");
  await page.evaluate(async () => {
    const other = await storageManager.getPlaybook();
    other[0].basePlay = "Other tab";
    if (!await storageManager.setPlaybook(other)) throw new Error("Competing save failed.");
    window.finishCsvConfirm(true);
  });
  await expect(page.locator(".toast-error")).toContainText("Nothing was imported");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].basePlay)).toBe("Other tab");
  expect(await page.evaluate(() => plays[0].basePlay)).toBe("Old");
});

test("a successful merge updates references only after the playbook commit", async ({ page }) => {
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await expect.poll(() => page.evaluate(() => window.csvModalTitle)).toBe("Merge Complete");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook())[0].basePlay,
    local: plays[0].basePlay,
    wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
  }))).toEqual({ stored: "New", local: "New", wristband: "New" });
});

test("smart merge preserves omitted columns and unlinks changed roster names", async ({ page }) => {
  await page.evaluate(async () => {
    Object.assign(plays[0], {
      motion: "Jet", oneWord: "Old word", notes: "Keep notes",
      keyPlayerName1: "Alex", keyPlayerRosterId1: "roster-a",
      keyPlayerName2: "Jordan", keyPlayerRosterId2: "roster-b",
    });
    await storageManager.setPlaybook(plays);
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{ cards: [{ data: [{ ...plays[0] }] }] }]);
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: "s1", name: "Practice", plays: [{ ...plays[0] }] }]);
    storageManager.set(STORAGE_KEYS.CALL_SHEET, { "base-run": { left: [{ ...plays[0] }], right: [] } });
    const csv = "PlayType,Personnel,Formation,Play,BasePlay,OneWord,KeyPlayerName1,KeyPlayerName2\nRun,11,Trips,Power,New,,Taylor,Jordan";
    handleFileUpload({ target: { files: [new File([csv], "plays.csv", { type: "text/csv" })] } });
  });
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await expect.poll(() => page.evaluate(() => window.csvModalTitle)).toBe("Merge Complete");
  const result = await page.evaluate(async () => {
    const values = [
      (await storageManager.getPlaybook())[0],
      storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0],
      getSavedScripts({ repair: false })[0].plays[0],
      storageManager.get(STORAGE_KEYS.CALL_SHEET, null)["base-run"].left[0],
    ];
    return values.map((play) => ({
      base: play.basePlay, motion: play.motion, word: play.oneWord,
      first: play.keyPlayerName1, firstId: play.keyPlayerRosterId1 || "",
      second: play.keyPlayerName2, secondId: play.keyPlayerRosterId2,
    }));
  });
  expect(result).toEqual(Array(4).fill({
    base: "New", motion: "Jet", word: "", first: "Taylor", firstId: "",
    second: "Jordan", secondId: "roster-b",
  }));
  expect((await page.evaluate(() => storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].notes))).toBe("Keep notes");
});

test("positional CSV tracks available fields per valid row", async ({ page }) => {
  const result = await page.evaluate(() => {
    const row = (name, base) => {
      const values = ["Run", "11", "Trips", "", "", "", "", "", "", "", "", name];
      if (base !== undefined) values.push("", "", base);
      return values.join(",");
    };
    const parsed = parseCSV([row("Power"), "invalid,row", row("Counter", "")].join("\n"));
    const existing = [
      { type: "Run", personnel: "11", formation: "Trips", play: "Power", basePlay: "Keep" },
      { type: "Run", personnel: "11", formation: "Trips", play: "Counter", basePlay: "Clear" },
    ];
    const merged = _smartMerge(existing, parsed.plays, parsed.fieldMapping.presentFields).merged;
    return { skipped: parsed.skipped.length, bases: merged.map((play) => play.basePlay) };
  });
  expect(result).toEqual({ skipped: 1, bases: ["Keep", ""] });
});

test("an unreadable linked library is reported as a partial merge", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.get;
    storageManager.get = function (key, fallback, options) {
      if (key === STORAGE_KEYS.SAVED_WRISTBANDS && options?.throwOnError) throw new Error("Unreadable wristbands");
      return original.call(this, key, fallback, options);
    };
  });
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await expect(page.locator(".toast-error")).toContainText("Playbook saved, but some linked");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].basePlay)).toBe("New");
  expect(await page.evaluate(() => window.csvModalTitle || "")).toBe("");
});

test("a confirmed full replacement keeps existing linked play data", async ({ page }) => {
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("replace"));
  await page.waitForFunction(() => typeof window.finishCsvConfirm === "function");
  await page.evaluate(() => window.finishCsvConfirm(true));
  await expect.poll(() => page.evaluate(async () => (await storageManager.getPlaybook())[0].basePlay)).toBe("New");
  expect(await page.evaluate(() => ({
    local: plays[0].basePlay,
    wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
  }))).toEqual({ local: "New", wristband: "Old" });
});

test("a changed team session rejects an import before saving", async ({ page }) => {
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => {
    const user = getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...user, teamId: "another-team" });
    window.finishCsvChoice("merge");
  });
  await expect(page.locator(".toast-error")).toContainText("Nothing was imported");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].basePlay)).toBe("Old");
});

test("a failed linked-reference write reports a partial merge", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.SAVED_WRISTBANDS) return false;
      return original.call(this, key, value, options);
    };
  });
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await expect(page.locator(".toast-error")).toContainText("Playbook saved, but some linked");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook())[0].basePlay,
    local: plays[0].basePlay,
    wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
    modal: window.csvModalTitle || "",
  }))).toEqual({ stored: "New", local: "New", wristband: "Old", modal: "" });
});

test("a merge preserves in-memory changes made while its save is pending", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishCsvSave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
  });
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await page.waitForFunction(() => typeof window.finishCsvSave === "function");
  await page.evaluate(() => {
    plays[0].basePlay = "Concurrent local change";
    window.finishCsvSave();
  });
  await expect(page.locator(".toast-error")).toContainText("playbook was saved");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook())[0].basePlay,
    local: plays[0].basePlay,
    wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
  }))).toEqual({ stored: "New", local: "Concurrent local change", wristband: "Old" });
});

test("a first import can commit into an empty IndexedDB store", async ({ page }) => {
  await page.evaluate(async () => {
    await _idbClearPlaybook();
    localStorage.removeItem(STORAGE_KEYS.PLAYBOOK);
    plays = [];
    filteredPlays = [];
  });
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvConfirm === "function");
  await page.evaluate(() => window.finishCsvConfirm(true));
  await expect.poll(() => page.evaluate(async () => (await storageManager.getPlaybook())?.[0]?.basePlay)).toBe("New");
  expect(await page.evaluate(() => plays[0].basePlay)).toBe("New");
});

test("post-commit failures report that the CSV playbook was saved", async ({ page }) => {
  await page.evaluate(() => {
    window.queueCloudAutoPush = () => { throw new Error("Sync queue unavailable"); };
  });
  await startCsv(page);
  await page.waitForFunction(() => typeof window.finishCsvChoice === "function");
  await page.evaluate(() => window.finishCsvChoice("merge"));
  await expect(page.locator(".toast-error")).toContainText("playbook was saved");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook())[0].basePlay,
    local: plays[0].basePlay,
    wristband: storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, [])[0].cards[0].data[0].basePlay,
  }))).toEqual({ stored: "New", local: "Old", wristband: "Old" });
});
