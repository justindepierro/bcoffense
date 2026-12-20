const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable desktop Script and Wristband library.");

const scriptName = "Wristband Controls Audit";
const selectedBand = "Target Wristband";
const row = (page, call) => page.locator("#scriptPlays .script-item[data-idx]").filter({ hasText: call });
const scriptTools = (page) => page.locator("#script .script-workbench-primary-actions");

async function openNumbers(page) {
  await scriptTools(page).getByRole("button", { name: /Wristband Numbers/ }).press("Enter");
  const numbers = page.getByRole("dialog", { name: "Wristband Numbers", exact: false });
  await expect(numbers).toBeVisible();
  return numbers;
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Script controls only.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate((title) => {
    const call = (id, play, formation) => ({ id, play, formation, type: "Run", personnel: "11" });
    const selected = call("controls-selected", "Band Counter", "Wing");
    const matched = call("controls-matched", "Matched Sweep", "Trips");
    const unrelated = call("controls-unrelated", "Decoy Draw", "Bunch");
    script = [
      { id: "controls-period", isSeparator: true, label: "Existing Period", minutes: 6 },
      { ...matched, id: "controls-matched-row", playbookId: matched.id },
      call("controls-unresolved", "Script Counter", "Doubles"),
    ];
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [
      { id: 410, title: "Decoy Wristband", wristbandType: "classic", wristbandColumns: 2,
        cards: [{ name: "First", data: [unrelated] }, { name: "Second", data: [unrelated] }] },
      { id: 411, title, wristbandType: "classic", wristbandColumns: 2,
        cards: [{ name: "First", data: [matched] }, { name: "Second", data: [selected] }] },
    ], { skipCloudAutoPush: true });
    populateScriptWristbandSelect();
    renderScript();
  }, selectedBand);
  await page.locator("#scriptName").fill(scriptName);
});

test("repair saves the exact wristband number on both records through reload", async ({ page }, info) => {
  let numbers = await openNumbers(page);
  await numbers.getByLabel("Saved wristband:").selectOption({ label: `${selectedBand} · 2 plays` });
  await numbers.getByRole("button", { name: /Show Numbers/ }).press("Enter");
  await expect(row(page, "Matched Sweep").locator(".wb-badge")).toHaveText("#11");
  await expect(row(page, "Script Counter").locator(".wb-badge")).toHaveCount(0);

  numbers = await openNumbers(page);
  await numbers.getByRole("button", { name: /Repair missing number links/ }).press("Enter");
  const repair = page.getByRole("dialog", { name: /Repair missing wristband links/ });
  const choice = repair.getByRole("combobox", { name: "Doubles Script Counter" });
  const saveLinks = repair.getByRole("button", { name: "Save links", exact: true });
  await expect(repair.getByRole("combobox")).toHaveCount(1);
  await saveLinks.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Choose at least one");
  await choice.selectOption({ label: "#51 — Wing Band Counter" });
  await page.screenshot({ path: info.outputPath("script-wristband-link-repair.png"), animations: "disabled" });
  await page.evaluate(() => {
    const write = storageManager.set;
    storageManager.set = function (key, ...values) {
      if (key === STORAGE_KEYS.SAVED_WRISTBANDS) {
        storageManager.set = write;
        return false;
      }
      return write.call(this, key, ...values);
    };
  });
  await saveLinks.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Could not confirm the wristband link save");
  await expect(choice).toHaveValue("51");
  await expect(row(page, "Script Counter").locator(".wb-badge")).toHaveCount(0);

  await saveLinks.press("Enter");
  await expect(repair).toBeHidden();
  await expect(row(page, "Script Counter").locator(".wb-badge")).toHaveText("#51");
  await expect(row(page, "Matched Sweep").locator(".wb-badge")).toHaveText("#11");
  const persisted = await page.evaluate(() => {
    const bands = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    return {
      scriptLink: script.find((play) => play.id === "controls-unresolved").wristbandLinkId || null,
      pickedLink: bands[1].cards[1].data[0].wristbandLinkId || null,
      otherLink: bands[1].cards[0].data[0].wristbandLinkId || null,
      decoyLink: bands[0].cards[1].data[0].wristbandLinkId || null,
    };
  });
  expect(persisted.scriptLink).toBeTruthy();
  expect(persisted).toEqual({ scriptLink: persisted.scriptLink, pickedLink: persisted.scriptLink, otherLink: null, decoyLink: null });
  await scriptTools(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast.show")).toContainText(scriptName);
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "script");
  await scriptTools(page).getByRole("button", { name: "Actions", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Practice Script actions", exact: true })
    .getByRole("button", { name: "Load", exact: true }).press("Enter");
  await page.getByRole("button", { name: new RegExp(scriptName) }).click();
  await expect(row(page, "Script Counter").locator(".wb-badge")).toHaveText("#51");
});

test("adding one card keeps the chosen wristband after the save list reorders", async ({ page }, info) => {
  await page.evaluate(() => {
    const bands = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    const band = bands[1];
    band.cellStyles = { "1-0": { personnelVariantId: "heavy" } };
    band.cards[1].merges = [0];
    band.cards[1].data.push({ id: "hidden", play: "Covered slot" });
    plays = [{
      ...band.cards[1].data[0], play: "New name", type: "Option",
      personnelVariants: [{ id: "heavy", personnel: "12", overrides: { formation: "Heavy" } }],
    }];
    invalidatePlaybookRuntimeIndex();
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, bands, { skipCloudAutoPush: true });
  });
  const loader = page.getByRole("dialog", { name: /Add Wristband Plays/ });
  const select = loader.getByLabel("Select Wristband:");
  const showLoader = async () => {
    const numbers = await openNumbers(page);
    await numbers.getByRole("button", { name: /Need to add plays from a wristband/ }).press("Enter");
    await expect(select).toBeFocused();
  };
  await showLoader();
  await page.keyboard.press("Escape");
  await expect(loader).toBeHidden();
  await expect(scriptTools(page).getByRole("button", { name: /Wristband Numbers/ })).toBeFocused();
  await expect(row(page, "Band Counter")).toHaveCount(0);

  await showLoader();
  await select.selectOption({ label: `${selectedBand} (2 plays)` });
  await expect(loader.getByLabel("Add to:")).toHaveValue("new");
  await loader.getByLabel("Cards to add:").selectOption({ label: "Second · 1 play" });
  await expect(loader.locator("#wbToScriptSummary")).toHaveText("2 cards · 2 active plays");
  await page.evaluate(() => {
    const wristbands = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, wristbands.reverse(), { skipCloudAutoPush: true });
  });
  await page.screenshot({ path: info.outputPath("script-add-wristband-card.png"), animations: "disabled" });
  await loader.getByRole("button", { name: /Load Plays/ }).press("Enter");
  await expect(loader).toBeHidden();
  await expect(row(page, "Band Counter")).toHaveCount(1);
  await expect(row(page, "Decoy Draw")).toHaveCount(0);
  await expect(row(page, "Matched Sweep")).toHaveCount(1);
  expect(await page.evaluate(() => script.map((play) => play.isSeparator ? play.label : getStablePlaySourceId(play))))
    .toEqual(["Existing Period", "controls-matched", "controls-unresolved", selectedBand, "controls-selected"]);
  expect(await page.evaluate(() => script.at(-1))).toMatchObject({
    play: "Band Counter", type: "Option", personnelVariantId: "heavy", personnel: "12", formation: "Heavy",
  });
});

test("a changed saved card needs a new review before it can append to the script", async ({ page }) => {
  const loader = page.getByRole("dialog", { name: /Add Wristband Plays/ });
  const review = async () => {
    const numbers = await openNumbers(page);
    await numbers.getByRole("button", { name: /Need to add plays from a wristband/ }).press("Enter");
    await loader.getByLabel("Select Wristband:").selectOption({ label: `${selectedBand} (2 plays)` });
    await loader.getByLabel("Add to:").selectOption("current");
    await loader.getByLabel("Cards to add:").selectOption({ label: "Second · 1 play" });
  };
  await review();
  await page.evaluate(() => {
    const wristbands = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []);
    const card = wristbands[1].cards[1];
    card.data[0] = { ...card.data[0], id: "controls-new-call", play: "Updated Band Call" };
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, wristbands, { skipCloudAutoPush: true });
  });
  await loader.getByRole("button", { name: /Load Plays/ }).press("Enter");
  await expect(page.locator(".toast.show")).toContainText("This saved wristband changed");
  await expect(loader).toBeVisible();
  await expect(row(page, "Updated Band Call")).toHaveCount(0);
  await loader.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(loader).toBeHidden();

  await review();
  await loader.getByRole("button", { name: /Load Plays/ }).press("Enter");
  await expect(loader).toBeHidden();
  await expect(row(page, "Updated Band Call")).toHaveCount(1);
  expect(await page.evaluate(() => script.map((play) => play.isSeparator ? play.label : getStablePlaySourceId(play))))
    .toEqual(["Existing Period", "controls-matched", "controls-unresolved", "controls-new-call"]);
});

test("Wristband links outrank lookalikes, other packages and earlier cells", async ({ page }) => {
  const numbers = await page.evaluate(() => {
    const play = { id: "a", formation: "Trips", personnel: "11", play: "Power" };
    const other = { ...play, id: "b" };
    const heavy = { ...play, personnelVariantId: "heavy" };
    const linked = { ...play, wristbandLinkId: "chosen" };
    scriptWristband = { wristbandType: "classic", wristbandColumns: 2,
      cards: [{ data: [other, heavy, play, linked] }] };
    const row = { ...play, id: 42, playbookId: "a" };
    return [row, { ...row, scriptPersonnelVariantId: "heavy" }, { ...row, wristbandLinkId: "chosen" },
      { ...row, playbookId: "missing" }].map(findPlayOnWristband);
  });
  expect(numbers).toEqual([13, 12, 14, null]);
});
