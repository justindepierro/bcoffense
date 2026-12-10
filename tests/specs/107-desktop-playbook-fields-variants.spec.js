const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

const primary = {
  id: "audit-variant-primary", play: "Audit Counter Right", type: "Run", formation: "Ace", personnel: "11",
  lineCall: "Base Line", respQ: "Read the edge", respNotes: "Original rules", playerNotes: "Original player note",
  personnelVariants: [{ id: "audit-heavy", personnel: "21", overrides: { formation: "Wing", playerRules: { respQ: "Keep on read" } } }],
};
const donor = {
  id: "audit-variant-donor", play: "Audit Counter Left", type: "Run", formation: "Trips", personnel: "12",
  lineCall: "Donor Line", respQ: 'Read the "edge"', respH: "Lead outside", respNotes: "Donor rule notes", playerNotes: "Donor player note",
  keyPlayer1: "H", keyPlayerName1: "Sam Rivera", keyPlayerRosterId1: "audit-sam",
};
const alternate = { id: "audit-variant-same", play: "Audit Alternate Counter", type: "Run", formation: "Trips", personnel: "11" };
const presetPackage = "Audit Goal Line";
const roster = [
  { id: "audit-sam", name: "Sam Rivera", number: "10", primaryPosition: "QB" },
  { id: "audit-riley", name: "Sam Rivera", number: "20", primaryPosition: "RB" },
];

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 480 } });

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses an isolated desktop Playbook, personnel packages, and roster.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async ({ playsFixture, roster, presetPackage }) => {
    saveTeamRoster(roster);
    ensureTeamPersonnelPackage(presetPackage);
    plays = playsFixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Playbook fixture did not save.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, { playsFixture: [primary, donor, alternate], roster, presetPackage });
  await goToTab(page, "playbook");
  await openEditor(page);
});

const editor = (page) => page.locator("#playEditorOverlay");
const button = (page, name) => editor(page).getByRole("button", { name, exact: true });
const field = (page, name) => editor(page).locator(`#pe-${name}`);
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const choice = (page, id) => editor(page).locator(`[data-personnel-variant-id="${id}"]`);
const add = (page) => editor(page).getByRole("button", { name: /Add personnel/ });
const picker = (page) => dialog(page, "Choose personnel variant");

async function openEditor(page, call = primary.play) {
  await page.locator("#playbookTable").getByRole("button", { name: `Edit ${call}`, exact: true }).press("Enter");
  await expect(editor(page)).toBeVisible();
}

async function save(page) {
  await button(page, "Save").press("Enter");
  await expect(editor(page)).toBeHidden({ timeout: 4000 });
}

async function discard(page) {
  await button(page, "Cancel").press("Enter");
  await dialog(page, "Discard Play Changes").getByRole("button", { name: "Discard", exact: true }).press("Enter");
  await expect(editor(page)).toBeHidden();
}

async function reloadEditor(page, call) {
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await openEditor(page, call);
}

const savedCall = (page, id = primary.id) => page.evaluate(async (id) => (await storageManager.getPlaybook()).find((play) => play.id === id), id);
const liveVariants = (page) => page.evaluate((id) => plays.find((play) => play.id === id).personnelVariants, primary.id);

test("Add Personnel stays on top, restores focus, and saves an approved package override", async ({ page }, info) => {
  await add(page).click();
  const custom = picker(page).getByRole("textbox", { name: "New personnel label" });
  await expect(custom).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toBeHidden({ timeout: 2500 });
  await expect(editor(page)).toBeVisible();
  await expect(add(page)).toBeFocused();

  await add(page).press("Enter");
  await expect(picker(page).getByRole("button", { name: /Audit Goal Line/ })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await expect(page.locator(".toast.show").filter({ hasText: /^Logged in as / })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("short-personnel-picker.png"), animations: "disabled", scale: "css" });
  const cancel = picker(page).getByRole("button", { name: "Cancel", exact: true });
  const close = picker(page).getByRole("button", { name: "Close", exact: true });
  await cancel.focus();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await close.click();
  await expect(add(page)).toBeFocused();
  await add(page).press("Enter");
  await cancel.press("Enter");
  await expect(add(page)).toBeFocused();
  await add(page).press("Enter");
  await picker(page).getByRole("button", { name: /Audit Goal Line/ }).click();
  const packageChoice = editor(page).getByRole("button", { name: /Audit Goal Line.*Variant/ });
  await expect(packageChoice).toHaveAttribute("aria-pressed", "true");
  await expect(packageChoice).toBeFocused();
  await expect(field(page, "formation")).toHaveValue(primary.formation);
  await expect(field(page, "formation")).toHaveAccessibleName("Formation Inherited");
  await expect(field(page, "personnel")).toHaveAccessibleName("Variant Personnel");
  await expect(field(page, "play")).toBeDisabled();
  await expect(field(page, "keyPlayerName1")).toBeDisabled();
  await field(page, "formation").fill("Bunch");
  await field(page, "respQ").fill("Keep behind the tackle");
  expect(await liveVariants(page)).toEqual(primary.personnelVariants);
  await save(page);

  await reloadEditor(page);
  await packageChoice.press("Enter");
  await expect(field(page, "formation")).toHaveValue("Bunch");
  await expect(field(page, "respQ")).toHaveValue("Keep behind the tackle");
  await expect(field(page, "lineCall")).toHaveValue(primary.lineCall);
  expect(await savedCall(page)).toMatchObject({ formation: primary.formation, respQ: primary.respQ });

  await add(page).press("Enter");
  await custom.fill("Audit Flex Team");
  await custom.press("Enter");
  const customChoice = editor(page).getByRole("button", { name: /Audit Flex Team.*Variant/ });
  await expect(customChoice).toHaveAttribute("aria-pressed", "true");
  await save(page);
  await reloadEditor(page);
  await expect(customChoice).toBeVisible();
  expect(await page.evaluate(() => getTeamPersonnelPackages().map((entry) => entry.personnel))).toContain("Audit Flex Team");
});

test("Rename stages a saved variant while Cancel and Save preserve its permanent identity", async ({ page }) => {
  const id = primary.personnelVariants[0].id;
  const rename = async (text) => {
    await button(page, "Rename").press("Enter");
    const prompt = dialog(page, "Rename Personnel Variant");
    await prompt.getByRole("textbox").fill(text);
    await prompt.getByRole("button", { name: "OK", exact: true }).press("Enter");
    await expect(choice(page, id)).toContainText(text);
  };
  await choice(page, id).press("Enter");
  await rename("Audit Red");
  expect(await liveVariants(page)).toEqual(primary.personnelVariants);
  await discard(page);
  await openEditor(page);
  await expect(choice(page, id)).toContainText("21");
  await choice(page, id).press("Enter");
  await rename("Audit Gold");
  await save(page);
  await reloadEditor(page);
  await expect(choice(page, id)).toContainText("Audit Gold");
  expect((await savedCall(page)).personnelVariants).toEqual([
    { ...primary.personnelVariants[0], personnel: "Audit Gold" },
  ]);
});

test("Reset to base clears only variant overrides and removal applies only on Save", async ({ page }) => {
  const id = primary.personnelVariants[0].id;
  await choice(page, id).press("Enter");
  await expect(field(page, "formation")).toHaveValue("Wing");
  await expect(field(page, "respQ")).toHaveValue("Keep on read");
  await button(page, "Reset to base").press("Enter");
  await expect(field(page, "formation")).toHaveValue(primary.formation);
  await expect(field(page, "respQ")).toHaveValue(primary.respQ);
  expect(await liveVariants(page)).toEqual(primary.personnelVariants);
  await discard(page);
  await openEditor(page);
  await choice(page, id).press("Enter");
  await expect(field(page, "formation")).toHaveValue("Wing");
  await button(page, "Reset to base").press("Enter");
  await save(page);

  await reloadEditor(page);
  expect((await savedCall(page)).personnelVariants).toEqual([{ id, personnel: "21", overrides: {} }]);
  await choice(page, id).press("Enter");
  await button(page, "Remove variant").press("Enter");
  const removal = dialog(page, "Remove Personnel Variant");
  await removal.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(button(page, "Remove variant")).toBeFocused();
  await button(page, "Remove variant").press("Enter");
  await removal.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(choice(page, id)).toHaveCount(0);
  await expect(choice(page, "base")).toHaveAttribute("aria-pressed", "true");
  expect(await liveVariants(page)).toEqual([{ id, personnel: "21", overrides: {} }]);
  await save(page);
  await reloadEditor(page);
  await expect(choice(page, id)).toHaveCount(0);
  await expect(field(page, "formation")).toHaveValue(primary.formation);
  await expect(field(page, "respQ")).toHaveValue(primary.respQ);
});

test("Roster choices and copied responsibilities persist without modifying the donor", async ({ page }) => {
  const keyPlayer = field(page, "keyPlayerName1");
  const lineup = editor(page).getByRole("combobox", { name: `${primary.play} QB template`, exact: true });
  await keyPlayer.selectOption("roster:audit-riley");
  await lineup.selectOption("audit-riley");
  await field(page, "keyPlayer1").fill("H");
  const inherit = editor(page).getByRole("button", { name: /Inherit rules/ });
  await inherit.click();
  const rules = dialog(page, "Inherit rules & responsibilities");
  const search = rules.getByRole("searchbox", { name: "Search rule templates" });
  await expect(search).toBeFocused();
  await search.fill("Nonmatching call");
  await expect(rules).toContainText("No rule-bearing plays match this search");
  await page.keyboard.press("Escape");
  await expect(inherit).toBeFocused();
  await expect(field(page, "respQ")).toHaveValue(primary.respQ);
  await inherit.press("Enter");
  await search.fill("Audit Counter Left");
  await rules.getByRole("button", { name: /Audit Counter Left/ }).click();
  await expect(field(page, "respQ")).toHaveValue(donor.respQ);
  await expect(field(page, "respH")).toHaveValue(donor.respH);
  await expect(field(page, "respNotes")).toHaveValue(donor.respNotes);
  await expect(field(page, "playerNotes")).toHaveValue(donor.playerNotes);
  await expect(keyPlayer).toHaveValue("roster:audit-riley");
  await expect(lineup).toHaveValue("audit-riley");
  expect(await savedCall(page)).toMatchObject({ respQ: primary.respQ, lineCall: primary.lineCall });
  await save(page);

  await reloadEditor(page);
  await expect(keyPlayer).toHaveValue("roster:audit-riley");
  await expect(lineup).toHaveValue("audit-riley");
  await expect(field(page, "respH")).toHaveValue(donor.respH);
  await expect(field(page, "formation")).toHaveValue(primary.formation);
  await expect(field(page, "lineCall")).toHaveValue(primary.lineCall);
  expect(await savedCall(page, donor.id)).toMatchObject(donor);
});

test("Normal editor controls link Opposite and Same As and reopen both relationships", async ({ page }) => {
  let launcher = button(page, "Find opposite…");
  await launcher.press("Enter");
  const oppositePicker = dialog(page, "Find opposite");
  await oppositePicker.getByRole("combobox", { name: "Search plays" }).fill(donor.play);
  await page.keyboard.press("Enter");
  await expect(oppositePicker).toBeHidden();
  await expect(button(page, "Change opposite…")).toBeFocused();
  launcher = button(page, "Add same-as…");
  await launcher.click();
  const samePicker = dialog(page, "Add same-as play");
  await page.keyboard.press("Escape");
  await expect(samePicker).toBeHidden();
  await expect(launcher).toBeFocused();
  await launcher.press("Enter");
  await samePicker.getByRole("combobox", { name: "Search plays" }).fill(alternate.play);
  await page.keyboard.press("Enter");
  await expect(samePicker).toBeHidden();
  await expect(editor(page).locator("#peRelations .pb-rel-chip-text")).toHaveText([
    `${donor.formation} ${donor.play}`, `${alternate.formation} ${alternate.play}`,
  ]);
  await save(page);
  await reloadEditor(page);
  await expect(editor(page).locator("#peRelations .pb-rel-chip-text")).toHaveText([
    `${donor.formation} ${donor.play}`, `${alternate.formation} ${alternate.play}`,
  ]);
  expect(await savedCall(page, donor.id)).toMatchObject({ oppositeId: primary.id });
  expect(await savedCall(page, alternate.id)).toMatchObject({ sameAsIds: [primary.id] });
});
