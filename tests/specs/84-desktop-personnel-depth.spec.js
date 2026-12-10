const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

const roster = [
  { id: "depth-riley", name: "Riley Arc", number: "12" },
  { id: "depth-avery", name: "Avery Bend", number: "22" },
  { id: "depth-jordan", name: "Jordan Edge", number: "32" },
  { id: "depth-sam", name: "Sam Hill", number: "42" },
];
const calls = [
  { id: "depth-power", personnel: "11", formation: "Trips", type: "Run", play: "Depth Power" },
  { id: "depth-counter", personnel: "12", formation: "Pro", type: "Run", play: "Depth Counter" },
];
const [riley, avery, jordan, sam] = roster.map(({ id }) => id);

test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses disposable desktop roster, playbook, and settings data.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async ({ roster, calls }) => {
    saveTeamRoster(roster);
    plays = calls;
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    populateFilters();
    filterPlays();
  }, { roster, calls });
});

async function openPersonnel(page) {
  await page.locator('.header-action-btn[data-action="showUpload"]').click();
  await page.locator('[data-action="setTeamSettingsSurface"][data-arg="personnel"]').click();
  await expect(page.locator(".team-settings-shell")).toHaveAttribute("data-team-settings-surface", "personnel");
}

function card(page, name, type = "personnel package") {
  const toggle = page.getByRole("button", { name: new RegExp("^(Expand|Collapse) " + name + " " + type + "$") });
  return page.locator(".team-package-card").filter({ has: toggle });
}

async function expandCard(section) {
  const toggle = section.locator(".team-package-toggle");
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.press("Enter");
}

function depthSlot(section, slotKey) {
  return section.locator(".team-package-slot").filter({ has: section.page().locator('select[data-slot="' + slotKey + '"]') });
}

const depthValues = (slot) => slot.locator("select").evaluateAll((choices) => choices.map((choice) => choice.value));
const expectDepth = (slot, players) => expect.poll(() => depthValues(slot)).toEqual(players);

test("Personnel depth edits keep a starter, move backups by keyboard and pointer, and recover failed writes", async ({ page }, testInfo) => {
  await openPersonnel(page);
  const status = page.locator("#teamSettingsSaveStatus");
  const name = page.getByRole("textbox", { name: "Personnel label", exact: true });
  const addPackage = page.getByRole("button", { name: "Add Package", exact: true });
  await page.evaluate(() => {
    const set = storageManager.set;
    window.personnelWriteFails = true;
    storageManager.set = function (key, value, options) {
      if (window.personnelWriteFails && key === STORAGE_KEYS.TEAM_PERSONNEL_PACKAGES) return false;
      return set.call(this, key, value, options);
    };
  });
  const rejectWrites = (reject) => page.evaluate((reject) => { window.personnelWriteFails = reject; }, reject);
  await name.fill("Scout Tight");
  await addPackage.press("Enter");
  await expect(name).toHaveValue("Scout Tight");
  await expect(status).toHaveText("Could not save changes");
  await expect(card(page, "Scout Tight")).toHaveCount(0);
  await rejectWrites(false);
  await addPackage.press("Enter");
  const group = card(page, "Scout Tight");
  const qb = depthSlot(group, "qb");
  const starter = qb.locator('[data-field="teamPackageSlot"][data-depth-index="0"]');
  const addSub = qb.locator(".team-slot-sub-add");
  const handle = (index) => qb.locator('[data-field="teamDepthReorder"][data-depth-index="' + index + '"]');
  await expect(addSub).toBeDisabled();
  await expect(handle(0)).toBeDisabled();
  await starter.selectOption(riley);
  await expect(addSub).toBeEnabled();
  await addSub.press("Enter");
  await expectDepth(qb, [riley, avery]);
  await expect(addSub).toBeFocused();
  await addSub.press("Enter");
  await expectDepth(qb, [riley, avery, jordan]);
  await handle(2).press("ArrowUp");
  await expectDepth(qb, [riley, jordan, avery]);
  await expect(handle(1)).toBeFocused();
  await handle(1).press("ArrowUp");
  await expectDepth(qb, [jordan, riley, avery]);
  await expect(handle(0)).toBeFocused();

  await handle(0).dragTo(handle(2));
  await expectDepth(qb, [riley, avery, jordan]);
  await starter.selectOption(avery);
  await expectDepth(qb, [riley, avery, jordan]);
  await expect(page.locator(".toast-warning").filter({ hasText: /already assigned here/ })).toBeVisible();

  await rejectWrites(true);
  await starter.focus();
  await starter.selectOption(sam);
  await expectDepth(qb, [riley, avery, jordan]);
  await expect(starter).toBeFocused();
  await expect(status).toHaveText("Could not save changes");
  await handle(2).press("ArrowUp");
  await expectDepth(qb, [riley, avery, jordan]);
  await expect(handle(2)).toBeFocused();
  const removeSecondSub = qb.getByRole("button", { name: "Remove QB sub 2", exact: true });
  await removeSecondSub.press("Enter");
  await expectDepth(qb, [riley, avery, jordan]);
  await group.getByRole("button", { name: "Remove Scout Tight package", exact: true }).press("Enter");
  await expectDepth(qb, [riley, avery, jordan]);
  await expect(status).toHaveText("Could not save changes");
  await rejectWrites(false);
  await removeSecondSub.press("Enter");
  await expectDepth(qb, [riley, avery]);
  await expect(addSub).toBeFocused();
  await starter.selectOption("");
  await expectDepth(qb, [avery]);

  const label = qb.getByRole("textbox", { name: "Scout Tight QB label", exact: true });
  await label.fill('Q"&');
  await label.press("Tab");
  await expect(starter).toHaveAccessibleName('Scout Tight Q"& starter');
  await page.reload();
  await openPersonnel(page);
  await expect(label).toHaveValue('Q"&');
  await expectDepth(qb, [avery]);
  const playbookPackage = card(page, "11");
  await expandCard(playbookPackage);
  await expect(playbookPackage.getByRole("textbox", { name: "Personnel package name" })).toHaveAttribute("readonly", "");
  await expect(playbookPackage.getByRole("button", { name: "Remove 11 package" })).toHaveCount(0);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("personnel-depth-settings.png"), animations: "disabled", scale: "css" });
});

async function showWorkspaces(page) {
  await page.locator("#backToAppBtn").click();
}

test("Reopened Script, Playbook, and Wristband use saved package and sub package choices", async ({ page }, testInfo) => {
  await openPersonnel(page);
  const package11 = card(page, "11");
  await expandCard(package11);
  const qb = depthSlot(package11, "qb");
  await qb.getByRole("combobox", { name: "11 QB starter", exact: true }).selectOption(riley);
  await qb.getByRole("button", { name: "Add QB sub", exact: true }).press("Enter");
  await expectDepth(qb, [riley, avery]);
  const runningBack = depthSlot(package11, "rb").getByRole("combobox", { name: "11 RB starter", exact: true });
  await runningBack.focus();
  await runningBack.selectOption(sam);
  await expect(runningBack).toBeFocused();
  const label = qb.getByRole("textbox", { name: "11 QB label", exact: true });
  await label.fill('Q"&');
  await label.press("Tab");
  await expect(qb.getByRole("combobox", { name: '11 Q"& starter', exact: true })).toBeVisible();

  const subName = page.locator("#teamSwapGroupNameInput");
  const subScope = page.locator("#teamSwapGroupPersonnelInput");
  const addSubPackage = page.getByRole("button", { name: "Add Sub Package", exact: true });
  for (const [name, scope] of [["Goal line", "11"], ["All game", ""], ["Heavy personnel", "12"]]) {
    await subName.fill(name);
    await subScope.fill(scope);
    await addSubPackage.press("Enter");
    await expect(card(page, name, "sub package")).toBeVisible();
  }
  const goalLine = card(page, "Goal line", "sub package");
  const goalQB = depthSlot(goalLine, "qb");
  const goalStarter = goalQB.getByRole("combobox", { name: 'Goal line Q"& starter', exact: true });
  await goalStarter.selectOption(jordan);
  await page.evaluate(() => {
    const set = storageManager.set;
    storageManager.set = function (key, value, options) {
      if (key === STORAGE_KEYS.TEAM_SWAP_GROUPS) {
        storageManager.set = set;
        return false;
      }
      return set.call(this, key, value, options);
    };
  });
  await goalStarter.selectOption(sam);
  await expect(goalStarter).toHaveValue(jordan);
  await expect(page.locator("#teamSettingsSaveStatus")).toHaveText("Could not save changes");
  await goalQB.getByRole("button", { name: 'Add Q"& sub', exact: true }).press("Enter");
  await goalQB.getByRole("combobox", { name: 'Goal line Q"& sub 1', exact: true }).selectOption(sam);
  await expectDepth(goalQB, [jordan, sam]);

  const customName = page.getByRole("textbox", { name: "Personnel label", exact: true });
  await customName.fill("Travel Group");
  await page.getByRole("button", { name: "Add Package", exact: true }).press("Enter");
  await showWorkspaces(page);

  async function openPlaybookPicker() {
    await goToTab(page, "playbook");
    await page.getByRole("button", { name: "Edit Depth Power", exact: true }).press("Enter");
    const editor = page.locator("#playEditorOverlay");
    await expect(editor.getByRole("combobox", { name: 'Depth Power Q"& template', exact: true })).toBeVisible();
    await editor.getByRole("button", { name: /Add personnel/ }).press("Enter");
    return page.getByRole("dialog", { name: "Choose personnel variant", exact: true });
  }
  const picker = await openPlaybookPicker();
  await expect(picker.getByRole("button", { name: /Travel Group/ })).toBeVisible();
  await picker.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await page.keyboard.press("Escape");

  await goToTab(page, "script");
  await page.locator("#scriptControlsMode").selectOption("advanced");
  const library = page.locator("#scriptPlayRail");
  if (!await library.isVisible()) await page.locator("#scriptPlayRailToggle").click();
  for (const { play } of calls) {
    await library.locator(".script-library-row").filter({ hasText: play }).getByRole("checkbox").check();
  }
  await library.locator("#addSelectedBtn").click();
  const lineup = (play) => page.locator("#scriptPlays .script-item").filter({ hasText: play }).locator(".script-player-assignment-details");
  const power = lineup("Depth Power");
  const counter = lineup("Depth Counter");
  await expect(power.locator("summary")).toBeVisible();
  await power.locator("summary").press("Enter");
  const subPicker = power.getByRole("combobox", { name: /Sub package for .*Depth Power/ });
  const scriptQB = power.locator('select[data-slot="qb"]');
  const scriptRB = power.locator('select[data-slot="rb"]');
  const scriptBackups = () => power.locator('button[data-action="promoteScriptDepthPlayer"][data-slot="qb"]').evaluateAll((buttons) =>
    buttons.map((button) => button.dataset.playerId));
  await expect(scriptQB).toHaveAccessibleName(/Q"& player$/);
  await expect(scriptQB).toHaveValue(riley);
  await expect(scriptRB).toHaveValue(sam);
  expect(await scriptBackups()).toEqual([avery]);
  await expect(subPicker.locator("option")).toHaveText(["Base lineup", "Goal line (11)", "All game"]);
  await subPicker.focus();
  await subPicker.selectOption({ label: "Goal line (11)" });
  await expect(subPicker).toBeFocused();
  await expect(scriptQB).toHaveValue(jordan);
  await expect(scriptRB).toHaveValue(sam);
  expect(await scriptBackups()).toEqual([sam, riley, avery]);
  await power.getByRole("button", { name: /Promote .*Riley Arc.*starter/ }).press("Enter");
  await expect(scriptQB).toBeFocused();
  await expect(scriptQB).toHaveValue(riley);
  await power.getByRole("button", { name: /Reset player overrides/ }).press("Enter");
  await expect(subPicker).toHaveValue("");
  expect(await scriptBackups()).toEqual([avery]);
  await subPicker.selectOption({ label: "Goal line (11)" });
  await counter.locator("summary").press("Enter");
  await expect(counter.getByRole("combobox", { name: /Sub package for .*Depth Counter/ }).locator("option"))
    .toHaveText(["Base lineup", "All game", "Heavy personnel (12)"]);
  await page.screenshot({ path: testInfo.outputPath("personnel-script-lineup.png"), animations: "disabled", scale: "css" });

  async function openWristbandFilters() {
    await goToTab(page, "wristband");
    const classic = page.locator('#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]');
    if (await classic.isVisible()) await classic.click();
    const pane = page.locator("#wbLibraryPane");
    if (!await pane.isVisible()) await page.locator("#wbLibraryRailToggle").click();
    const expanded = pane.locator("#toggleWbFiltersBtn");
    if (await pane.locator("#wbFiltersContainer").evaluate((node) => node.classList.contains("collapsed"))) await expanded.click();
    const personnel = pane.getByRole("button", { name: "Toggle personnel filters", exact: true });
    if (await personnel.getAttribute("aria-expanded") === "false") await personnel.click();
    return pane.locator("#wbPersonnelFilters");
  }
  const filters = await openWristbandFilters();
  await expect(filters.getByRole("checkbox", { name: "Travel Group", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Choose a Play", exact: true }).press("Enter");
  await expect(page.locator("#cellPopupOverlay")).toBeVisible();
  await expect(page.locator('#wbPersonnelOptions option[value="Travel Group"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("#cellPopupOverlay")).toBeHidden();
  await openPersonnel(page);
  const custom = card(page, "Travel Group");
  const customLabel = custom.getByRole("textbox", { name: "Personnel package name", exact: true });
  await customLabel.fill("Travel Revised");
  await customLabel.press("Tab");
  await showWorkspaces(page);
  await openPlaybookPicker();
  await expect(picker.getByRole("button", { name: /Travel Revised/ })).toBeVisible();
  await expect(picker.getByRole("button", { name: /Travel Group/ })).toHaveCount(0);
  await picker.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await page.keyboard.press("Escape");
  await openWristbandFilters();
  await expect(filters.getByRole("checkbox", { name: "Travel Revised", exact: true })).toBeVisible();
  await expect(filters.getByRole("checkbox", { name: "Travel Group", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Choose a Play", exact: true }).press("Enter");
  await expect(page.locator('#wbPersonnelOptions option[value="Travel Revised"]')).toHaveCount(1);
  await expect(page.locator('#wbPersonnelOptions option[value="Travel Group"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openPersonnel(page);
  await card(page, "Travel Revised").getByRole("button", { name: "Remove Travel Revised package", exact: true }).press("Enter");
  await expect(card(page, "Travel Revised")).toHaveCount(0);
  await goalLine.getByRole("button", { name: "Remove Goal line sub package", exact: true }).press("Enter");
  await expect(goalLine).toHaveCount(0);
  await showWorkspaces(page);
  await goToTab(page, "script");
  if (await power.getAttribute("open") === null) await power.locator("summary").press("Enter");
  await expect(subPicker.locator("option")).toHaveText(["Base lineup", "Missing sub package", "All game"]);
  await expect(scriptQB).toHaveValue(riley);
  await openWristbandFilters();
  await expect(filters.getByRole("checkbox", { name: "Travel Revised", exact: true })).toHaveCount(0);
  await assertNoHorizontalOverflow(page);
});
