const { expect, test } = require("@playwright/test");
const { writeFile } = require("node:fs/promises");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const practiceName = "Friday Opening Drive, Red Zone Adjustments and Late Game Rehearsal";
const periodName = "Team period for two-minute and backed-up situations";
const opponentName = "North Valley Regional Technical High School";
const note = "If the weak safety rotates late, reset the protection with the center before checking to the boundary.\nConfirm the huddle call with the receiver.";
const call = { id: "text-color-counter", type: "Run", formation: "Trips", personnel: "11", notes: note, preferredDown: "1", preferredFieldPosition: "Lo-RZ",
  play: "Counter with Fly Motion and Weakside Delay to the Boundary on the Second Sound" };
const pass = { id: "text-color-mesh", type: "Pass", formation: "Bunch", personnel: "12", play: "Mesh Sit Post" };
const remainingTypes = ["RPO", "Screen", "Quick", "Play Action", "Movement", "Run Option", "Drop"];
const playbookFixture = [call, pass, ...remainingTypes.map((type, index) => ({
  id: `text-color-type-${index}`, play: `${type} Check`, type, formation: "Trips", personnel: "11",
}))];

test.use({ serviceWorkers: "block", colorScheme: "light", reducedMotion: "reduce", actionTimeout: 5000 });
test.beforeEach(async ({ baseURL, page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses disposable desktop workbench fixtures.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays, { skipCloudAutoPush: true })) throw new Error("Could not seed the text fixture");
    invalidatePlaybookRuntimeIndex();
    populateFilters();
    filterPlays();
  }, playbookFixture);
});

async function setDarkTheme(page) {
  await page.locator(".app-header [data-action='showUpload']:visible").click();
  const setting = page.locator("#darkModeTestToggle");
  await expect(setting).toHaveAttribute("aria-pressed", "false");
  await setting.click();
  await page.locator("#backToAppBtn").click();
  await page.locator("#headerThemeToggleBtn").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
}

function readPaint(element, mode) {
  if (!element.isConnected) return null;
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const fill = (color, opacity = 1) => {
    context.globalAlpha = opacity;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
  };
  const pixels = () => Array.from(context.getImageData(0, 0, 1, 1).data);
  const luminance = (rgba) => rgba.slice(0, 3).reduce((total, channel, index) => {
    const value = channel / 255;
    return total + [0.2126, 0.7152, 0.0722][index] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  }, 0);
  const style = getComputedStyle(element);
  const pseudo = mode === "placeholder" ? getComputedStyle(element, "::placeholder") : null;
  const visiblePaints = [];
  for (let node = mode === "focus" ? element.parentElement : element; node; node = node.parentElement) {
    const { backgroundColor, backgroundImage, opacity } = getComputedStyle(node);
    context.clearRect(0, 0, 1, 1);
    fill(backgroundColor);
    visiblePaints.unshift({ backgroundColor, backgroundImage, opacity });
    if (pixels()[3] === 255) break;
  }
  context.clearRect(0, 0, 1, 1);
  for (const { backgroundColor } of visiblePaints) fill(backgroundColor);
  const background = pixels();
  const foreground = mode === "focus" ? style.outlineColor : (pseudo?.color || style.color);
  fill(foreground, Number(pseudo?.opacity ?? 1));
  const [fore, back] = [luminance(pixels()), luminance(background)];
  return {
    foreground,
    background,
    pseudoOpacity: pseudo?.opacity || null,
    backgroundsSampled: visiblePaints,
    focusVisible: element.matches(":focus-visible"),
    outlineStyle: style.outlineStyle,
    outlineWidth: style.outlineWidth,
    ratio: (Math.max(fore, back) + 0.05) / (Math.min(fore, back) + 0.05),
  };
}

for (const theme of ["light", "dark"]) {
  test(`${theme} desktop workbenches preserve long text and show readable labels and placeholders`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    if (theme === "dark") await setDarkTheme(page);
    const measurements = {};
    const check = async (label, locator, mode = "text") => {
      await expect(locator).toBeVisible();
      let sample;
      await expect.poll(async () => {
        sample = await locator.evaluate(readPaint, mode);
        return Boolean(sample?.foreground);
      }).toBe(true);
      measurements[label] = sample;
      expect.soft(sample.background[3], `${label} opaque background`).toBe(255);
      expect.soft(sample.backgroundsSampled.every(({ backgroundImage, opacity }) => backgroundImage === "none" && opacity === "1"),
        `${label} uses solid colors with a measurable background`).toBe(true);
      expect.soft(sample.ratio, `${theme} ${label} contrast`).toBeGreaterThanOrEqual(mode === "focus" ? 3 : 4.5);
      if (mode === "focus") {
        expect.soft(sample.focusVisible, `${label} keyboard focus`).toBe(true);
        expect.soft(sample.outlineStyle, `${label} keyboard outline`).toBe("solid");
        expect.soft(parseFloat(sample.outlineWidth), `${label} visible outline width`).toBeGreaterThanOrEqual(2);
      }
    };
    const screenshot = (surface) => page.screenshot({ path: info.outputPath(`${theme}-${surface}.png`), animations: "disabled", scale: "css" });

    await goToTab(page, "playbook");
    await page.evaluate((play) => {
      script = [createScriptPlayFromPlaybook(play)];
      ensureCallSheetReady();
      callSheet["2nd-medium"].left = [copyPlayForCallSheet(play)];
      _tdScoutRecs = [{ play }];
      filterPlays();
    }, call);
    const playbook = page.locator("#playbook");
    const search = playbook.locator("#searchPlay");
    await expect(search).toHaveAttribute("placeholder", "Search plays…");
    await check("Playbook search placeholder", search, "placeholder");
    const longCall = playbook.locator(".play-cell strong").first();
    await expect(longCall).toHaveText(call.play);
    await check("Playbook long call", longCall);
    const workflowChips = playbook.locator(".play-cell").first().locator(".pb-wf-chip");
    await expect(workflowChips).toHaveText(["Script", /2nd Down Medium/, "Scout"]);
    await check("Playbook Script workflow chip", workflowChips.nth(0));
    await check("Playbook Call Sheet situation chip", workflowChips.nth(1));
    await check("Playbook Scout workflow chip", workflowChips.nth(2));
    const typeChips = playbook.locator("tbody .play-type-chip");
    await expect(typeChips).toHaveText(playbookFixture.map(({ type }) => type));
    for (const [index, { type }] of playbookFixture.entries()) {
      await check(`Playbook ${type} chip`, typeChips.nth(index));
    }
    const columns = playbook.getByRole("button", { name: "Columns", exact: true });
    await columns.press("Enter");
    await page.keyboard.press("Escape");
    await expect(columns).toBeFocused();
    await check("Playbook Columns focus", columns, "focus");
    await screenshot("playbook");

    await goToTab(page, "script");
    await page.evaluate(({ call, pass, periodName, note }) => {
      script = [{ id: "text-color-period", isSeparator: true, label: periodName, notes: note, color: "#233451" },
        createScriptPlayFromPlaybook(call), createScriptPlayFromPlaybook(pass)];
      document.getElementById("scriptName").value = "";
      renderScript();
    }, { call, pass, periodName, note });
    const scriptPanel = page.locator("#script");
    const practice = scriptPanel.locator("#scriptName");
    await expect(practice).toHaveValue("");
    await check("Practice Title placeholder", practice, "placeholder");
    await practice.fill(practiceName);
    await practice.press("End");
    await expect(practice).toHaveValue(practiceName);
    await check("Long Practice Title", practice);
    const fullCall = scriptPanel.locator("#scriptPlays .full-call").first();
    await expect(fullCall).toContainText(call.play);
    await check("Practice Script long call", fullCall);
    const scriptTypeChips = scriptPanel.locator("#scriptPlays .script-type-chip");
    await expect(scriptTypeChips).toHaveText(["Run", "Pass"]);
    await check("Practice Script Run chip", scriptTypeChips.nth(0));
    await check("Practice Script Pass chip", scriptTypeChips.nth(1));
    const notes = scriptPanel.getByRole("textbox", { name: `Notes for ${periodName}`, exact: true });
    await expect(notes).toHaveValue(note);
    await check("Practice Script period notes", notes);
    await screenshot("practice-script");

    await goToTab(page, "wristband");
    await page.locator('#wristband [data-action="startClassicWristband"][data-arg="2"]').click();
    await page.evaluate(({ call, pass, practiceName }) => {
      const data = createEmptyWristbandCardData();
      data[0] = call;
      data[2] = pass;
      wristbandCards = [{ id: "text-color-card", name: practiceName, data }];
      currentCardIndex = 0;
      refreshWristbandCardView();
    }, { call, pass, practiceName });
    const grid = page.locator("#wristbandGrid");
    const cell = grid.locator('[data-cell-idx="0"]');
    await expect(cell).toHaveAccessibleName(new RegExp(call.play));
    await expect(cell.locator(".cell-play-text")).toContainText(call.play);
    await check("Wristband long call", cell.locator(".cell-play-text"));
    await check("Wristband first row number", grid.getByRole("rowheader", { name: "11", exact: true }));
    await check("Wristband alternate row number", grid.getByRole("rowheader", { name: "13", exact: true }));
    const alternateCall = grid.locator('[data-cell-idx="2"] .cell-play-text');
    await expect(alternateCall).toContainText(pass.play);
    await check("Wristband alternate row call", alternateCall);
    const wristbandTab = page.locator("#cardTabs [aria-selected='true']");
    await expect(wristbandTab).toHaveAccessibleName(new RegExp(practiceName));
    await check("Wristband selected card name", wristbandTab.locator(".card-tab-name"));
    await check("Wristband selected card count", wristbandTab.locator(".card-count"));
    await screenshot("wristband");
    await cell.press("Enter");
    await expect(page.locator("#cellPopupOverlay")).toContainText(call.play);
    await page.keyboard.press("Escape");
    await grid.locator('[data-cell-idx="1"]').press("Enter");
    const wristbandSearch = page.locator("#cellPlaySearch");
    await expect(wristbandSearch).toBeFocused();
    await check("Wristband editor search placeholder", wristbandSearch, "placeholder");
    await page.keyboard.press("Escape");

    await goToTab(page, "callsheet");
    await page.evaluate(({ call, note }) => {
      ensureCallSheetReady();
      callSheet["2nd-medium"].left = [{ ...copyPlayForCallSheet(call), cellNote: note }];
      document.getElementById("callsheetShowCellNotes").checked = true;
      renderCallSheet();
    }, { call, note });
    const sheet = page.locator("#callsheet");
    await sheet.getByRole("button", { name: "Front", exact: true }).click();
    const category = sheet.locator('.callsheet-category[data-category="2nd-medium"]');
    const sheetCall = category.locator(".callsheet-play");
    await expect(sheetCall).toHaveAccessibleName(`${call.formation} ${call.play}`);
    await expect(sheetCall.locator(".play-text")).toContainText(call.play);
    await check("Call Sheet long call", sheetCall.locator(".play-text"));
    await expect(sheetCall.locator(".cs-cell-note")).toHaveText(note.replace(/\n/g, " "));
    await check("Call Sheet note", sheetCall.locator(".cs-cell-note"));
    await screenshot("call-sheet");
    await category.getByRole("button", { name: "Add play to left hash", exact: true }).press("Enter");
    const sheetSearch = page.locator("#callSheetPlaySearch");
    await check("Call Sheet picker search placeholder", sheetSearch, "placeholder");
    await page.keyboard.press("Escape");

    await goToTab(page, "gameplan");
    await page.evaluate((call) => {
      const board = _gpCreateEmptyBoard();
      board.assignments.Run = [call];
      if (!_gpSaveBoards({ [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true })) throw new Error("Could not seed Game Plan text");
      renderGamePlan();
    }, call);
    const plan = page.locator("#gameplan");
    const cardCall = plan.locator(".gp-box-play-call");
    await expect(cardCall).toContainText(call.play);
    await check("Game Plan long call", cardCall);
    const planCount = plan.locator(".gp-cmd-count");
    await expect(planCount).toContainText("1 unique play");
    await check("Game Plan unique play count", planCount);
    const missingOpponent = plan.locator(".gp-header-empty");
    await expect(missingOpponent).toContainText("No opponent");
    await check("Game Plan missing opponent", missingOpponent);
    const planSearch = plan.locator("#gpLibrarySearch");
    await check("Game Plan library search placeholder", planSearch, "placeholder");
    await planSearch.press("End");
    await check("Game Plan library search focus", planSearch, "focus");

    await page.evaluate(() => {
      const board = _gpEnsureBoard();
      // Coverage reads the linked editor records, including after a preference edit.
      board.assignments.Pass = plays.slice(1, 3).map((play) => ({ ...play }));
      for (const play of plays.slice(1, 3)) play.preferredDown = "1";
      invalidatePlaybookRuntimeIndex();
      if (!_gpSaveBoards({ [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true })) throw new Error("Could not seed Game Plan score cases");
      renderGamePlan();
    });
    const scores = [
      ["3rd-short", "empty", "3rd & Short", "0"],
      ["rz", "warn", "Red Zone", "1"],
      ["1st-down", "ok", "1st Down", "3"],
    ];
    for (const [key, state, name, count] of scores) {
      const tile = plan.locator(`.gp-score-tile[data-arg="${key}"]`);
      await expect(tile).toHaveClass(new RegExp(`\\bgp-score-${state}\\b`));
      await expect(tile).toHaveAccessibleName(`${name} ${count}`);
      await check(`Game Plan ${state} score label`, tile.locator(".gp-score-label"));
      await check(`Game Plan ${state} score count`, tile.locator(".gp-score-count"));
    }
    const mediaScore = plan.locator(".gp-score-media-total");
    await expect(mediaScore).toHaveText("Media Score 0");
    await check("Game Plan media score label", mediaScore.locator(".gp-score-label"));
    await check("Game Plan media score count", mediaScore.locator(".gp-score-count"));
    await screenshot("game-plan");

    await page.evaluate((name) => {
      storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentName: name }, { skipCloudAutoPush: true });
      renderGamePlan();
    }, opponentName);
    const opponent = plan.locator(".gp-header-opponent");
    await expect(opponent).toHaveText(`vs ${opponentName}`);
    await check("Game Plan named opponent", opponent);

    await writeFile(info.outputPath("text-color-measurements.json"), JSON.stringify({
      build: process.env.BCOFFENSE_GATE_COMMIT,
      engine: page.context().browser().browserType().name(), browserVersion: page.context().browser().version(),
      viewport: page.viewportSize(), zoom: "100%", theme, role: "admin", measurements,
    }, null, 2) + "\n");
  });
}

for (const theme of ["light", "dark"]) {
  test(`Playbook action and detail contrast on desktop and phone in ${theme} mode`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    if (theme === "dark") await setDarkTheme(page);
    await goToTab(page, "playbook");
    await page.evaluate(() => {
      Object.assign(plays[0], { motion: "Jet", back: "Dot", tempo: "Fast", basePlay: "Counter" });
      script = [createScriptPlayFromPlaybook(plays[0])];
      renderPlaybook();
    });
    const measurements = {};
    const sample = async (group, selector) => {
      const elements = page.locator(selector);
      await expect(elements.first()).toBeVisible();
      const rows = [];
      for (const element of await elements.all()) {
        let paint;
        await expect.poll(async () => {
          paint = await element.evaluate(readPaint, "text");
          return Boolean(paint);
        }).toBe(true);
        const label = await element.evaluate((el) => el.dataset.action || el.textContent.trim() || el.className);
        expect.soft(paint.backgroundsSampled.every((layer) => layer.backgroundImage === "none" && layer.opacity === "1"),
          group + " " + label + " solid colors").toBe(true);
        expect.soft(paint.background[3], group + " " + label + " opaque").toBe(255);
        expect.soft(paint.ratio, group + " " + label).toBeGreaterThanOrEqual(4.5);
        rows.push({ label, ratio: paint.ratio });
      }
      measurements[group] = rows;
    };
    await sample("Toolbar", "#playbook .pb-top-row .btn:visible");
    const first = "#playbookTable tbody tr:first-child ";
    await sample("Row controls", first + ".pb-row-actions button:visible");
    await sample("Details", first + ":is(.col-formation, .col-motion, .col-basePlay, .col-tempo, .pb-usage-pill, .install-star.empty):visible");
    await page.locator(first + ".pb-edit-btn").hover();
    await sample("Edit hover", first + ".pb-edit-btn");
    await page.locator("#pbFilterToggleBtn").click();
    await sample("Transfers", "#pbFilterDrawer .pb-action-btn:visible");
    await page.locator("#pbChipsType .pb-chip").first().click();
    await sample("Selected filter", "#pbChipsType .pb-chip.active");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      clearAllFilters();
      renderPlaybook();
    });
    await expect(page.locator("#pbCards .pb-card")).toHaveCount(playbookFixture.length);
    await sample("Phone controls", "#pbCards .pb-card:first-child :is(.pb-card-action, .pb-card-pill, .pb-card-study-badge):visible");
    await sample("Phone titles", "#pbCards .pb-card-play:visible");
    await sample("Phone workflow", "#pbCards .pb-card-workflow:visible");
    await sample("Phone stats", "#statsBar .stat-item:visible");
    await page.locator("#pbActionSheetToggle").click();
    await sample("Phone actions", "#pbActionSheet .pb-sheet-btn:visible");
    await writeFile(info.outputPath("playbook-ratios.json"), JSON.stringify(measurements, null, 2));
  });
}
