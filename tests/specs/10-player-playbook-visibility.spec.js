// @ts-check
const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse } = require("./helpers");

const VISIBILITY_PLAYS = [
  {
    id: "visible-current-buck",
    type: "Run",
    personnel: "11",
    formation: "Trips Rt",
    play: "Current Buck",
    basePlay: "Buck",
    protection: "Zone",
    tempo: "Fast",
  },
  {
    id: "hidden-old-vault",
    type: "Pass",
    personnel: "10",
    formation: "Doubles",
    play: "Old Vault",
    basePlay: "Archive",
    protection: "Half Slide",
    tempo: "Check",
    playerHidden: true,
  },
];

async function seedVisibilityPlaybook(page) {
  await page.evaluate(async (samplePlays) => {
    const seeded = samplePlays.map((play) => ({ ...play }));
    if (typeof storageManager !== "undefined" && typeof STORAGE_KEYS !== "undefined") {
      if (typeof storageManager.setPlaybook === "function") {
        await storageManager.setPlaybook(seeded);
      }
      storageManager.set(STORAGE_KEYS.FIRST_USE_DISMISSED, true);
      storageManager.set(STORAGE_KEYS.LAST_ACTIVE_TAB, "playbook");
    }
    if (typeof plays !== "undefined") plays = seeded.map((play) => ({ ...play }));
    if (typeof filteredPlays !== "undefined") filteredPlays = plays.slice();
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    if (typeof populateFilters === "function") populateFilters();
    if (typeof filterPlays === "function") filterPlays();
    if (typeof showTab === "function") showTab("playbook");
  }, VISIBILITY_PLAYS);
}

test.describe("player playbook visibility", () => {
  test("coaches can hide plays and players do not see hidden plays", async ({ page }) => {
    await login(page, { role: "coach", username: "coach", password: "password" });
    await dismissFirstUse(page);
    await seedVisibilityPlaybook(page);
    await goToTab(page, "playbook");

    await expect(page.locator("#playbook")).toContainText("Current Buck");
    await expect(page.locator("#playbook")).toContainText("Old Vault");

    const hiddenRowToggle = page
      .locator("#playbookTable tbody tr", { hasText: "Old Vault" })
      .locator(".pb-player-visibility-btn.is-hidden");
    await expect(hiddenRowToggle).toHaveCount(1);
    await expect(hiddenRowToggle).toHaveAttribute("title", /Show this play to players/);

    await page.evaluate(async () => {
      if (typeof logoutAuth === "function") await logoutAuth();
    });
    await login(page, { role: "player", username: "player", password: "password" });
    await seedVisibilityPlaybook(page);
    await goToTab(page, "playbook");

    await expect(page.locator("#playbook")).toContainText("Current Buck");
    await expect(page.locator("#playbook")).not.toContainText("Old Vault");
    await expect(page.locator(".pb-card", { hasText: "Old Vault" })).toHaveCount(0);

    const visibleNames = await page.evaluate(() =>
      Array.isArray(filteredPlays) ? filteredPlays.map((play) => play.play) : [],
    );
    expect(visibleNames).toEqual(["Current Buck"]);
  });
});

test.describe("player visibility persistence", () => {
      test.beforeEach(async ({ page }) => {
        test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
        await login(page, { role: "coach", username: "coach" });
        await dismissFirstUse(page);
        await seedVisibilityPlaybook(page);
        await goToTab(page, "playbook");
      });

      test("waits for the write and prevents a second visibility change while saving", async ({ page }) => {
        await page.evaluate(() => {
          const original = storageManager.setPlaybook;
          storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
            window.finishVisibilitySave = () => original.call(storageManager, data, options).then(resolve, reject);
          });
        });
        const button = page.locator("#playbookTable tbody tr", { hasText: "Current Buck" }).locator(".pb-player-visibility-btn");
        await button.dispatchEvent("click");
        await page.waitForFunction(() => typeof window.finishVisibilitySave === "function");
        expect(await page.evaluate(() => isPlayHiddenFromPlayers(plays[0]))).toBe(false);
        await button.dispatchEvent("click");
        await expect(page.locator(".toast-warning")).toContainText("still saving");
        await page.evaluate(() => window.finishVisibilitySave());
        await expect.poll(() => page.evaluate(() => isPlayHiddenFromPlayers(plays[0]))).toBe(true);
        expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].playerHidden)).toBe(true);
        await expect(page.locator("#playbookTable tbody tr", { hasText: "Current Buck" }).locator(".pb-player-visibility-btn")).toHaveClass(/is-hidden/);
      });

      test("rejects a stale tab without changing the saved or displayed playbook", async ({ page }) => {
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
          expect(await page.evaluate(() => togglePlayPlayerVisibility(0))).toBe(false);
          await expect(page.locator(".toast-error")).toContainText("Player visibility was not changed");
          expect(await page.evaluate(async () => ({
            stored: (await storageManager.getPlaybook())[0].play,
            storedHidden: isPlayHiddenFromPlayers((await storageManager.getPlaybook())[0]),
            local: plays[0].play,
            localHidden: isPlayHiddenFromPlayers(plays[0]),
          }))).toEqual({ stored: "Other tab", storedHidden: false, local: "Current Buck", localHidden: false });
        } finally {
          await sibling.close();
        }
      });

      test("a failed save can be retried without reversing the requested change", async ({ page }) => {
        const result = await page.evaluate(async () => {
          const original = storageManager.setPlaybook;
          storageManager.setPlaybook = async () => false;
          const failed = await togglePlayPlayerVisibility(0);
          const localAfterFailure = isPlayHiddenFromPlayers(plays[0]);
          storageManager.setPlaybook = original;
          return { failed, localAfterFailure, retried: await togglePlayPlayerVisibility(0) };
        });
        expect(result).toEqual({ failed: false, localAfterFailure: false, retried: true });
        expect(await page.evaluate(async () => (await storageManager.getPlaybook())[0].playerHidden)).toBe(true);
      });

      test("preserves concurrent local changes and reports a committed save", async ({ page }) => {
        await page.evaluate(() => {
          const original = storageManager.setPlaybook;
          storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
            window.finishVisibilitySave = () => original.call(storageManager, data, options).then(resolve, reject);
          });
          window.visibilitySave = togglePlayPlayerVisibility(0);
        });
        await page.waitForFunction(() => typeof window.finishVisibilitySave === "function");
        await page.evaluate(() => {
          plays[0].play = "Local change";
          window.finishVisibilitySave();
        });
        expect(await page.evaluate(() => window.visibilitySave)).toBe(false);
        expect(await page.evaluate(async () => ({
          stored: (await storageManager.getPlaybook())[0].playerHidden,
          local: plays[0].play,
          localHidden: isPlayHiddenFromPlayers(plays[0]),
        }))).toEqual({ stored: true, local: "Local change", localHidden: false });
        await expect(page.locator(".toast-warning")).toContainText("visibility was saved");
      });

      test("reports post-commit failures without claiming the change failed", async ({ page }) => {
        const result = await page.evaluate(async () => {
          const original = window.queueCloudAutoPush;
          window.queueCloudAutoPush = () => { throw new Error("Sync queue unavailable"); };
          try {
            return {
              result: await togglePlayPlayerVisibility(0),
              stored: (await storageManager.getPlaybook())[0].playerHidden,
              local: isPlayHiddenFromPlayers(plays[0]),
            };
          } finally {
            window.queueCloudAutoPush = original;
          }
        });
        expect(result).toEqual({ result: false, stored: true, local: false });
        await expect(page.locator(".toast-error")).toContainText("saved on this device");
      });

      test("reports an uncertain visibility save after lock loss", async ({ page }) => {
        await page.evaluate(() => {
          storageManager.setPlaybook = async () => {
            const error = new Error("tab lock lost");
            error.code = "BC_TAB_LOCK_LOST";
            throw error;
          };
        });
        expect(await page.evaluate(() => togglePlayPlayerVisibility(0))).toBe(false);
        await expect(page.locator(".toast-error")).toContainText("may have been saved");
        expect(await page.evaluate(() => isPlayHiddenFromPlayers(plays[0]))).toBe(false);
      });
});
