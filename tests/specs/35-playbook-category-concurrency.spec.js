const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(async () => {
    plays = [
      { id: "p1", type: "Run", formation: "Trips", play: "Power" },
      { id: "p2", type: "Pass", formation: "Doubles", play: "Mesh" },
    ];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Fixture save failed.");
    filteredPlays = plays.slice();
    await openPlaybookCategoryCleanup();
    setPlaybookCategoryCleanupCategory("2nd-medium");
  });
  await expect(page.locator("#catCleanupList .cat-cleanup-check")).toHaveCount(2);
});

test("bulk category changes commit once and retain the filtered workset", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    window.categoryWrites = 0;
    storageManager.setPlaybook = (data, options) => {
      window.categoryWrites++;
      return original.call(storageManager, data, options);
    };
  });
  await page.locator("#playbookCatCleanupOverlay [data-action='catCleanupCheckAllVisible']").click();
  await expect.poll(() => page.evaluate(() => window.categoryWrites)).toBe(1);
  await expect.poll(() => page.evaluate(() => plays.map((play) => play.preferredDown))).toEqual(["2", "2"]);
  expect(await page.evaluate(async () => (await storageManager.getPlaybook()).map((play) => play.preferredDistance))).toEqual(["Medium", "Medium"]);
  expect(await page.evaluate(() => _catCleanupScopeEntries().map((entry) => entry.play.id).sort())).toEqual(["p1", "p2"]);
  await expect(page.locator("#catCleanupList .cat-cleanup-check:checked")).toHaveCount(2);
  await page.locator("#playbookCatCleanupOverlay [data-action='catCleanupUncheckAllVisible']").click();
  await expect.poll(() => page.evaluate(() => plays.map((play) => play.preferredDown))).toEqual(["", ""]);
  expect(await page.evaluate(() => window.categoryWrites)).toBe(2);
  await expect(page.locator("#catCleanupList .cat-cleanup-check:checked")).toHaveCount(0);
});

for (const action of ["single", "bulk"]) {
  test(`stale ${action} category edits cannot overwrite another tab`, async ({ page }) => {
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
      if (action === "single") await page.locator("#catCleanupList .cat-cleanup-check[data-master-idx='0']").click();
      else await page.locator("#playbookCatCleanupOverlay [data-action='catCleanupCheckAllVisible']").click();
      await expect(page.locator(".toast-error")).toContainText("Category changes were not saved");
      expect(await page.evaluate(async () => ({
        stored: (await storageManager.getPlaybook())[0].play,
        storedDown: (await storageManager.getPlaybook())[0].preferredDown || "",
        localDown: plays[0].preferredDown || "",
      }))).toEqual({ stored: "Other tab", storedDown: "", localDown: "" });
      await expect(page.locator("#catCleanupList .cat-cleanup-check:checked")).toHaveCount(0);
    } finally {
      await sibling.close();
    }
  });
}

test("an unsuccessful single change returns the checkbox to its saved state and allows retry", async ({ page }) => {
  await page.evaluate(() => {
    window.originalCategorySave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  const checkbox = page.locator("#catCleanupList .cat-cleanup-check[data-master-idx='0']");
  await checkbox.click();
  await expect(page.locator(".toast-error")).toContainText("Could not confirm category changes");
  await expect(checkbox).not.toBeChecked();
  expect(await page.evaluate(() => plays[0].preferredDown || "")).toBe("");
  await page.evaluate(() => { storageManager.setPlaybook = window.originalCategorySave; });
  await checkbox.check();
  await expect.poll(() => page.evaluate(() => plays[0].preferredDown)).toBe("2");
  expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].preferredDown)).toBe("2");
});

test("lock loss reports category changes as uncertain rather than retryable failure", async ({ page }) => {
  await page.evaluate(() => {
    storageManager.setPlaybook = async () => {
      const error = new Error("tab lock lost");
      error.code = "BC_TAB_LOCK_LOST";
      throw error;
    };
  });
  await page.locator("#catCleanupList .cat-cleanup-check[data-master-idx='0']").click();
  await expect(page.locator(".toast-error")).toContainText("may have been saved");
  await expect(page.locator("#catCleanupList .cat-cleanup-check[data-master-idx='0']")).not.toBeChecked();
});

test("a pending save holds the cleanup open and preserves concurrent local edits", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishCategorySave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
  });
  await page.locator("#catCleanupList .cat-cleanup-check[data-master-idx='0']").check();
  await page.waitForFunction(() => typeof window.finishCategorySave === "function");
  expect(await page.evaluate(() => document.getElementById("playbookCatCleanupOverlay").inert)).toBe(true);
  await page.evaluate(() => {
    closePlaybookCategoryCleanup();
    plays[0].play = "Local change";
    window.finishCategorySave();
  });
  await expect(page.locator(".toast-warning")).toContainText("Category changes were saved");
  expect(await page.evaluate(async () => ({
    storedDown: (await storageManager.getPlaybook())[0].preferredDown,
    localDown: plays[0].preferredDown || "",
    localPlay: plays[0].play,
  }))).toEqual({ storedDown: "2", localDown: "", localPlay: "Local change" });
  await expect(page.locator("#playbookCatCleanupOverlay")).toBeVisible();
});

test("replaced in-memory play objects are not mistaken for the locked cleanup workset", async ({ page }) => {
  await page.evaluate(() => {
    const original = storageManager.setPlaybook;
    storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
      window.finishCategorySave = () => original.call(storageManager, data, options).then(resolve, reject);
    });
  });
  await page.locator("#catCleanupList .cat-cleanup-check[data-master-idx='0']").check();
  await page.waitForFunction(() => typeof window.finishCategorySave === "function");
  await page.evaluate(() => {
    plays = plays.map((play) => ({ ...play }));
    window.finishCategorySave();
  });
  await expect(page.locator(".toast-warning")).toContainText("Category changes were saved");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook())[0].preferredDown,
    local: plays[0].preferredDown || "",
  }))).toEqual({ stored: "2", local: "" });
});

test("post-commit failure reports saved category changes without showing success", async ({ page }) => {
  await page.evaluate(() => {
    window.queueCloudAutoPush = () => { throw new Error("Sync queue unavailable"); };
  });
  await page.locator("#playbookCatCleanupOverlay [data-action='catCleanupCheckAllVisible']").click();
  await expect(page.locator(".toast-error")).toContainText("saved on this device");
  expect(await page.evaluate(async () => ({
    stored: (await storageManager.getPlaybook()).map((play) => play.preferredDown),
    local: plays.map((play) => play.preferredDown || ""),
  }))).toEqual({ stored: ["2", "2"], local: ["", ""] });
  await expect(page.locator("#catCleanupList .cat-cleanup-check:checked")).toHaveCount(0);
});
