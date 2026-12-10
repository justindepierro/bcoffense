const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable Playbook, Script, and Wristband fixtures.");

const calls = [
  { id: "audit-zulu", play: "Zulu Counter", type: "Run", personnel: "11", formation: "Trips", basePlay: "Counter", tempo: "Huddle", oneWord: "Wolf", preferredSituation: "Openers", preferredDown: "1st", preferredDistance: "Short", preferredHash: "Left", preferredFieldPosition: "Backed Up" },
  { id: "audit-beta", play: "Beta Mesh", type: "Pass", personnel: "10", formation: "Doubles", basePlay: "Mesh", tempo: "Slow", preferredSituation: "Red Zone", preferredDown: "3rd", preferredDistance: "Long", preferredHash: "Right", preferredFieldPosition: "High Red Zone" },
  { id: "audit-alpha", play: "Alpha Counter", type: "run", personnel: "11", formation: "Trips", basePlay: "Counter", tempo: "Fast", oneWord: "Rebel", preferredSituation: "Red Zone", preferredDown: "3rd", preferredDistance: "Short", preferredHash: "Right", preferredFieldPosition: "High Red Zone", personnelVariants: [{ id: "audit-alpha-heavy", personnel: "22", overrides: { formation: "Heavy" } }] },
  { id: "audit-delta", play: "Delta Sweep", type: "Run", personnel: "22", formation: "Wing", basePlay: "Sweep", tempo: "Fast", oneWord: "Beaver", preferredSituation: "Red Zone", preferredDown: "1st", preferredDistance: "Short", preferredHash: "Left", preferredFieldPosition: "Fringe" },
  { id: "audit-echo", play: "Echo Counter", type: "Run", personnel: "11", formation: "Trips", basePlay: "Counter", tempo: "Fast", oneWord: "Crunch", preferredSituation: "Openers", preferredDown: "3rd", preferredDistance: "Long", preferredHash: "Right", preferredFieldPosition: "Backed Up" },
];
const originalOrder = calls.map((play) => play.play);
const playbookRows = (page) => page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
const playbookDrawer = (page) => page.locator("#pbFilterDrawer");
const scriptLibrary = (page) => page.locator("#scriptPlayRail");
const wristbandLibrary = (page) => page.locator("#wbLibraryPane");

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop workbench only.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await page.evaluate(async (fixtures) => {
    plays = fixtures;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed the audit Playbook");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, calls);
});

async function openScriptLibrary(page) {
  await goToTab(page, "script");
  const library = scriptLibrary(page);
  if (!await library.isVisible()) await page.locator("#scriptPlayRailToggle").press("Enter");
  await expect(library).toBeVisible();
  const toggle = library.locator("#toggleFiltersBtn");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.press("Enter");
  return library;
}

async function startWristband(page) {
  await goToTab(page, "wristband");
  const classic = page.locator('#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]');
  if (await classic.isVisible()) await classic.press("Enter");
  const library = wristbandLibrary(page);
  await expect(library).toBeVisible();
  return library;
}

async function expectLibrary(library, listSelector, countSelector, expected) {
  await expect(library.locator(listSelector)).toHaveText(expected);
  await expect(library.locator(countSelector)).toHaveText(String(expected.length));
}

test("Playbook sort resets to source order and restores a two-field preset after reload", async ({ page }, info) => {
  await goToTab(page, "playbook");
  await expect(playbookRows(page)).toHaveText(originalOrder);
  const filters = page.getByRole("button", { name: "Filter the playbook", exact: true });
  await filters.press("Enter");
  const drawer = playbookDrawer(page);
  const primary = drawer.getByRole("combobox", { name: "Sort by", exact: true });
  const secondary = drawer.getByRole("combobox", { name: "then", exact: true });
  const direction = drawer.locator("#pbSortSecondaryDir");
  await primary.selectOption("formation");
  await secondary.selectOption("play");
  await expect(playbookRows(page)).toHaveText(["Beta Mesh", "Alpha Counter", "Echo Counter", "Zulu Counter", "Delta Sweep"]);
  await direction.press("Enter");
  await expect(direction).toHaveAccessibleName("Sort secondary field: descending");
  await expect(direction).toHaveText("▼");
  await expect(direction).toHaveCSS("transform", "none");
  const { offset, gap } = await drawer.evaluate((element) => {
    const select = element.querySelector("#pbSortSecondary").getBoundingClientRect();
    const button = element.querySelector("#pbSortSecondaryDir").getBoundingClientRect();
    return {
      offset: Math.abs(select.y + select.height / 2 - button.y - button.height / 2),
      gap: button.left - select.right,
    };
  });
  expect(offset).toBeLessThan(1);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(16);
  const sorted = ["Beta Mesh", "Zulu Counter", "Echo Counter", "Alpha Counter", "Delta Sweep"];
  await expect(playbookRows(page)).toHaveText(sorted);
  await drawer.getByRole("button", { name: "Save current sort as a preset" }).press("Enter");
  const prompt = page.getByRole("dialog", { name: "Save Sort Preset", exact: true });
  await prompt.getByRole("textbox").fill("Formation with descending calls");
  await prompt.getByRole("button", { name: "OK", exact: true }).press("Enter");
  const preset = drawer.getByRole("combobox", { name: "Select a saved sort preset" });
  await expect(preset).toHaveValue("Formation with descending calls");
  await primary.selectOption("");
  await expect(playbookRows(page)).toHaveText(["Zulu Counter", "Echo Counter", "Delta Sweep", "Beta Mesh", "Alpha Counter"]);
  await expect(page.locator('#playbookTable th[data-arg="play"]')).toHaveAttribute("aria-sort", "descending");
  await secondary.selectOption("");
  await expect(playbookRows(page)).toHaveText(originalOrder);
  await expect(page.locator('#playbookTable th[data-arg="play"]')).toHaveAttribute("aria-sort", "none");

  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await expect(playbookRows(page)).toHaveText(originalOrder);
  await filters.press("Enter");
  await preset.selectOption("Formation with descending calls");
  await drawer.getByRole("button", { name: "Load selected sort preset" }).press("Enter");
  await expect(primary).toHaveValue("formation");
  await expect(secondary).toHaveValue("play");
  await expect(direction).toHaveAccessibleName("Sort secondary field: descending");
  await expect(playbookRows(page)).toHaveText(sorted);
  await page.screenshot({ path: info.outputPath("playbook-two-field-sort-restored.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await page.locator("#searchPlay").fill("Not Any Fixture Play");
  await expect(page.locator("#playCount")).toHaveText("Showing 0 of 5 plays");
  await expect(page.getByText("No plays match your filters.")).toBeVisible();
  await page.getByRole("button", { name: /Clear All Filters/ }).press("Enter");
  await expect(page.locator("#playCount")).toHaveText("Showing 5 of 5 plays");
  await expect(playbookRows(page)).toHaveText(originalOrder);
});

test("Playbook Vision pictures combine with each other and intersect personnel", async ({ page }) => {
  await goToTab(page, "playbook");
  const filters = page.getByRole("button", { name: "Filter the playbook", exact: true });
  await filters.press("Enter");
  const pictures = page.locator("#pbChipsPictureRow");
  await expect(pictures).toBeHidden();
  await page.keyboard.press("Escape");
  const vision = page.getByRole("button", { name: "Vision", exact: true });
  await vision.press("Enter");
  await expect(vision).toHaveAttribute("aria-pressed", "true");
  await filters.press("Enter");
  for (const [label, call] of [
    ["Wide Zone", "Zulu Counter"], ["Pullers/Counter", "Alpha Counter"],
    ["Downhill/ISO", "Delta Sweep"], ["Anti-front", "Echo Counter"],
  ]) {
    const picture = pictures.getByRole("button", { name: label, exact: true });
    await picture.press("Enter");
    await expect(picture).toHaveAttribute("aria-pressed", "true");
    await expect(playbookRows(page)).toHaveText([call]);
    await expect(page.locator("#playCount")).toHaveText("Showing 1 of 5 plays");
    await picture.press("Enter");
  }
  await pictures.getByRole("button", { name: "Wide Zone" }).press("Enter");
  await pictures.getByRole("button", { name: "Pullers/Counter" }).press("Enter");
  await expect(playbookRows(page)).toHaveText(["Zulu Counter", "Alpha Counter"]);
  await playbookDrawer(page).locator("#pbChipsPersonnel").getByRole("button", { name: "22", exact: true }).press("Enter");
  await expect(playbookRows(page)).toHaveText(["Alpha Counter"]);
  await expect(page.locator("#pbFilterCount")).toHaveText("3");
  await playbookDrawer(page).getByRole("button", { name: /Clear All/ }).press("Enter");
  await expect(playbookRows(page)).toHaveText(originalOrder);
  await expect(page.locator("#pbFilterCount")).toBeHidden();
});

test("Playbook Type facet groups case variants and preserves a literal collection selection", async ({ page }) => {
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    storageManager.set(STORAGE_KEYS.PLAY_COLLECTIONS, [{
      name: "Legacy literal Run selection",
      count: 1,
      filterState: { activeTypes: ["run"] },
    }]);
    updateCollectionsBadge();
  });
  const filters = page.getByRole("button", { name: "Filter the playbook", exact: true });
  const drawer = playbookDrawer(page);
  const types = drawer.locator("#pbChipsType");
  const run = types.getByRole("button", { name: "Run", exact: true });
  const activeRunPill = drawer.getByRole("button", { name: "Remove Run filter", exact: true });
  const runRows = ["Zulu Counter", "Alpha Counter", "Delta Sweep", "Echo Counter"];
  await filters.press("Enter");
  await expect(types.getByRole("button")).toHaveText(["Pass", "Run"]);
  await run.press("Enter");
  await expect(run).toBeFocused();
  await expect(run).toHaveAttribute("aria-pressed", "true");
  await expect(playbookRows(page)).toHaveText(runRows);
  await expect(page.locator("#pbFilterCount")).toHaveText("1");
  await activeRunPill.press("Enter");
  await expect(run).toHaveAttribute("aria-pressed", "false");
  await expect(playbookRows(page)).toHaveText(originalOrder);

  await drawer.locator("#pbCollectionsTrigger").press("Enter");
  const collections = page.getByRole("dialog", { name: "Saved collections", exact: true });
  const loadLegacy = collections.getByRole("button", { name: "Load collection Legacy literal Run selection filters", exact: true });
  await loadLegacy.press("Enter");
  await collections.getByRole("button", { name: "Close collections", exact: true }).press("Enter");
  await expect(playbookRows(page)).toHaveText(["Alpha Counter"]);
  await expect(run).toHaveAttribute("aria-pressed", "mixed");
  await activeRunPill.press("Enter");
  await expect(playbookRows(page)).toHaveText(originalOrder);
  await drawer.locator("#pbCollectionsTrigger").press("Enter");
  await loadLegacy.press("Enter");
  await collections.getByRole("button", { name: "Close collections", exact: true }).press("Enter");
  await expect(run).toHaveAttribute("aria-pressed", "mixed");
  await run.press("Enter");
  await expect(run).toHaveAttribute("aria-pressed", "true");
  await expect(playbookRows(page)).toHaveText(runRows);
  await run.press("Enter");
  await expect(run).toHaveAttribute("aria-pressed", "false");
  await expect(playbookRows(page)).toHaveText(originalOrder);
  await drawer.locator("#pbCollectionsTrigger").press("Enter");
  await loadLegacy.press("Enter");
  await collections.getByRole("button", { name: "Close collections", exact: true }).press("Enter");
  await page.evaluate(() => {
    plays = plays.filter((play) => play.type !== "run");
    invalidatePlaybookRuntimeIndex();
    populateFilters();
    filterPlays();
  });
  await expect(playbookRows(page)).toHaveCount(0);
  await expect(run).toHaveAttribute("aria-pressed", "mixed");
  await activeRunPill.press("Enter");
  await expect(run).toHaveAttribute("aria-pressed", "false");
  await expect(playbookRows(page)).toHaveText(originalOrder.filter((name) => name !== "Alpha Counter"));
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.PLAY_COLLECTIONS)[0].filterState.activeTypes)).toEqual(["run"]);
});

test("Script advanced keyboard filters produce exact counts and restore a saved practice view", async ({ page }, info) => {
  let library = await openScriptLibrary(page);
  const rows = "#availablePlays .script-library-row .play-name";
  const checks = [
    ["Play Type", "scriptTypeFilters", "Run", [/Zulu/, /Alpha/, /Delta/, /Echo/]],
    ["Personnel", "scriptPersonnelFilters", "22", [/Heavy Alpha/, /Delta/]],
    ["Situation", "scriptSituationFilters", "Red zone", [/Beta/, /Alpha/, /Delta/]],
    ["Down", "scriptDownFilters", "3rd", [/Beta/, /Alpha/, /Echo/]],
    ["Distance", "scriptDistanceFilters", "Short", [/Zulu/, /Alpha/, /Delta/]],
    ["Hash", "scriptHashFilters", "Right", [/Beta/, /Alpha/, /Echo/]],
    ["Field Position", "scriptFieldPosFilters", "High red zone", [/Beta/, /Alpha/]],
  ];
  for (const [name, id, option, expected] of checks) {
    const group = library.getByRole("button", { name: new RegExp(`^Toggle ${name} filters$`, "i") });
    await group.press("Enter");
    await expect(group).toHaveAttribute("aria-expanded", "true");
    const checkbox = library.locator(`#${id}`).getByRole("checkbox", { name: option, exact: true });
    await checkbox.press("Space");
    await expect(library.locator("#activeFilterCount")).toHaveText("1");
    await expectLibrary(library, rows, "#availablePlayCount", expected);
    await checkbox.press("Space");
    await expect(library.locator("#activeFilterCount")).toBeHidden();
  }
  for (const [, id, option] of checks) {
    await library.locator(`#${id}`).getByRole("checkbox", { name: option, exact: true }).press("Space");
  }
  await library.getByRole("combobox", { name: "Formation", exact: true }).selectOption("Heavy");
  await library.getByRole("combobox", { name: "Base play", exact: true }).selectOption("Counter");
  const search = () => library.locator("#scriptSearchPlay");
  await search().fill("formation:Heavy");
  await expectLibrary(library, rows, "#availablePlayCount", [/Heavy Alpha Counter/]);
  await expect(library.locator("#activeFilterCount")).toHaveText("10");

  const savedTitle = "Filter Audit Practice";
  await page.evaluate(() => {
    script = [{ isSeparator: true, id: "audit-filter-team", label: "Team" }, { ...plays[2], reps: 1 }];
    renderScript();
  });
  await page.getByRole("textbox", { name: "Practice Title" }).fill(savedTitle);
  const toolbar = page.getByRole("group", { name: "Primary script actions" });
  await toolbar.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(page.locator(".toast")).toContainText(`"${savedTitle}" saved`);
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await toolbar.getByRole("button", { name: "Actions", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Practice Script actions", exact: true }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Load practice script", exact: true }).getByRole("button", { name: /^Filter Audit Practice/ }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Practice Title" })).toHaveValue(savedTitle);
  library = await openScriptLibrary(page);
  await expect(search()).toHaveValue("formation:Heavy");
  await expect(library.locator("#activeFilterCount")).toHaveText("10");
  await expectLibrary(library, rows, "#availablePlayCount", [/Heavy Alpha Counter/]);
  await search().fill("formation:missing");
  await expectLibrary(library, rows, "#availablePlayCount", []);
  await expect(library.getByText("No plays match the current filters.")).toBeVisible();
  await expect(library.locator("#selectAllAvailable")).toBeDisabled();
  await page.screenshot({ path: info.outputPath("script-no-match-reset.png"), animations: "disabled", scale: "css" });
  await library.getByRole("button", { name: "Reset Filters", exact: true }).press("Enter");
  await expect(search()).toHaveValue("");
  await expect(library.locator("#activeFilterCount")).toBeHidden();
  await expectLibrary(library, rows, "#availablePlayCount", originalOrder.map((name) => new RegExp(name)));
});

test("Wristband legacy type and combined filters preserve exact counts, clear, and reload", async ({ page }, info) => {
  let library = await startWristband(page);
  const rows = ".wb-library-row .play-name";
  const apply = (expected) => expectLibrary(library, rows, "#wbPlayCount", expected.map((name) => new RegExp(name)));
  await apply(originalOrder);
  await library.getByRole("button", { name: "Filters", exact: true }).press("Enter");
  const type = () => library.getByRole("combobox", { name: "Play type" });
  await type().selectOption("Run");
  await apply(["Zulu Counter", "Alpha Counter", "Delta Sweep", "Echo Counter"]);
  await library.getByRole("button", { name: "Toggle personnel filters" }).press("Enter");
  await library.getByRole("checkbox", { name: "22", exact: true }).press("Space");
  await apply(["Alpha Counter", "Delta Sweep"]);
  await library.getByRole("checkbox", { name: "11", exact: true }).press("Space");
  await apply(["Zulu Counter", "Alpha Counter", "Delta Sweep", "Echo Counter"]);
  await library.getByRole("button", { name: "Toggle tempo filters" }).press("Enter");
  await library.getByRole("checkbox", { name: "Fast", exact: true }).press("Space");
  await apply(["Alpha Counter", "Delta Sweep", "Echo Counter"]);
  const search = () => library.getByRole("textbox", { name: "Search available plays" });
  await search().fill("  counter  ");
  await apply(["Alpha Counter", "Echo Counter"]);
  await expect(library.locator("#wbActiveFilterCount")).toHaveText("5");
  await expect(library.locator("#wbLibraryStatus")).toHaveText("2 plays available");
  await library.getByRole("button", { name: "Pinned", exact: true }).press("Enter");
  await apply([]);
  await expect(library.getByText("No plays match the current search and filters.")).toBeVisible();
  await page.screenshot({ path: info.outputPath("wristband-zero-matches.png"), animations: "disabled", scale: "css" });
  await library.getByRole("button", { name: "Clear Filters", exact: true }).press("Enter");
  await expect(library.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(library.locator("#wbActiveFilterCount")).toBeHidden();
  await expect(search()).toHaveValue("");
  await apply(originalOrder);

  await library.getByRole("button", { name: "Add Alpha Counter to next empty cell" }).press("Enter");
  await library.getByRole("button", { name: "Off Card", exact: true }).press("Enter");
  await apply(["Zulu Counter", "Beta Mesh", "Delta Sweep", "Echo Counter"]);
  await type().selectOption("Pass");
  await apply(["Beta Mesh"]);
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  library = await startWristband(page);
  await expect(library.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(library.locator("#wbActiveFilterCount")).toBeHidden();
  await apply(originalOrder);
});
