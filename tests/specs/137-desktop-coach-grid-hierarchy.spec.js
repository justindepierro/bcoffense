const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const calls = [
  ["Wide Zone Read with Bluff and Orbit Return", "Run", "Trips", "11", "Wide Zone"],
  ["Counter GT", "Run", "Wing Tight", "21", "Counter"],
  ["Mesh Rail", "Pass", "Doubles", "11", "Mesh"],
  ["Power Pass", "Pass", "Bunch", "12", "Power"],
  ["Walkout Bubble", "RPO", "Trips", "11", "Bubble"],
  ["Quick Tunnel", "Screen", "Doubles", "10", "Tunnel"],
  ["Duo Lead", "Run", "Ace", "12", "Duo"],
  ["Sprint Flood", "Pass", "Wing", "11", "Flood"],
].map(([play, type, formation, personnel, basePlay], index) => ({
  id: `hierarchy-audit-${index + 1}`, play, type, formation, personnel, basePlay,
  preferredDown: "1", preferredDistance: "Medium", preferredHash: "Left",
}));

const tabs = [
  { id: "script", command: ".script-workbench-controls", content: "#scriptPlays .full-call", selected: "#scriptPlays .bulk-select-cb:checked", icon: "bolt" },
  { id: "playbook", command: ".pb-top-row", content: "#playbookTable tbody .play-cell strong", selected: "#playbookTable tbody tr.selected", icon: "columns-2" },
  { id: "callsheet", command: ".cs-toolbar", content: '.callsheet-category[data-category="2nd-medium"] .play-text', selected: "#callsheetFrontBtn.active", icon: "bolt" },
  { id: "gameplan", command: ".gp-cmd-bar", content: '.gp-box[data-box-id="Run"] .gp-box-play-call', icon: "bolt" },
  { id: "wristband", command: ".wb-cmd-bar", content: '#wristbandGrid [data-cell-idx="0"]', selected: '[role="tablist"] [role="tab"][aria-selected="true"]', icon: "bolt" },
];

test.use({ serviceWorkers: "block", colorScheme: "light", actionTimeout: 8000 });

async function openDarkMode(page) {
  await page.locator(".app-header [data-action='showUpload']:visible").click();
  const setting = page.locator("#darkModeTestToggle");
  await expect(setting).toHaveAttribute("aria-pressed", "false");
  await setting.click();
  await expect(setting).toHaveAttribute("aria-pressed", "true");
  await page.locator("#backToAppBtn").click();
  await page.locator("#headerThemeToggleBtn").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
}

async function prepareWorkbenches(page) {
  await page.evaluate(async (records) => {
    plays = records;
    if (!await storageManager.setPlaybook(plays, { skipCloudAutoPush: true })) throw new Error("Could not seed audit calls.");
    invalidatePlaybookRuntimeIndex();
    populateFilters();
    filterPlays();
  }, calls);

  await goToTab(page, "script");
  await page.evaluate(() => {
    script = [
      { id: "hierarchy-inside", isSeparator: true, label: "Inside Run", minutes: 8 },
      ...plays.slice(0, 4).map((play) => createScriptPlayFromPlaybook(play)),
      { id: "hierarchy-team", isSeparator: true, label: "Team Install", minutes: 12 },
      ...plays.slice(4).map((play) => createScriptPlayFromPlaybook(play)),
    ];
    renderScript();
  });
  await page.getByRole("textbox", { name: "Practice Title" }).fill("Thursday Team Install");
  await page.locator("#scriptPlays .bulk-select-cb").first().check();

  await goToTab(page, "playbook");
  const firstRow = page.locator("#playbookTable tbody tr[data-idx]").first();
  await firstRow.locator(".col-type").click();
  await expect(firstRow).toHaveClass(/\bselected\b/);

  await goToTab(page, "callsheet");
  await page.evaluate(() => {
    ensureCallSheetReady();
    callSheet["2nd-medium"].left = plays.slice(0, 4).map((play) => copyPlayForCallSheet(play));
    callSheet["2nd-medium"].right = plays.slice(4).map((play) => copyPlayForCallSheet(play));
    renderCallSheet();
  });
  await page.locator("#callsheetFrontBtn").click();

  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    const board = _gpCreateEmptyBoard();
    board.sheetTitle = "Thursday Team Install and Opening Drive";
    board.assignments.Run = [plays[0], plays[1], plays[6]];
    board.assignments.Pass = [plays[2], plays[3], plays[7]];
    board.assignments.Screen = [plays[4], plays[5]];
    if (!_gpSaveBoards({ [_gpActiveOpponentKey()]: board }, { skipCloudAutoPush: true })) throw new Error("Could not seed audit board.");
    renderGamePlan();
  });

  await goToTab(page, "wristband");
  await page.locator("#wbTypeChoice").getByRole("button", { name: /3-Column Wristband/ }).click();
  await page.evaluate(() => {
    const opening = createEmptyWristbandCardData();
    const closing = createEmptyWristbandCardData();
    plays.slice(0, 4).forEach((play, index) => { opening[index] = play; });
    plays.slice(4).forEach((play, index) => { closing[index] = play; });
    wristbandCards = [
      { id: "hierarchy-opening", name: "Opening Drive", data: opening },
      { id: "hierarchy-closing", name: "Closing Drive", data: closing },
    ];
    currentCardIndex = 1;
    cellCustomizations = {};
    refreshWristbandCardView();
  });
  const cards = page.getByRole("tablist", { name: "Wristband cards" });
  await cards.getByRole("tab", { name: /^Opening Drive/ }).click();
  await expect(cards.getByRole("tab", { name: /^Opening Drive/ })).toHaveAttribute("aria-selected", "true");
}

function readCommandGeometry(element) {
  const box = element.getBoundingClientRect();
  const controls = [...element.querySelectorAll("button, input, select")].filter((control) => control.getClientRects().length);
  const boardTitle = element.querySelector(".gp-cmd-title");
  const boardKicker = element.querySelector(".gp-cmd-kicker");
  return {
    left: Math.round(box.left),
    top: Math.round(box.top),
    height: Math.round(box.height),
    width: Math.round(box.width),
    boardTitleGap: boardTitle ? Math.round(boardTitle.getBoundingClientRect().left - boardKicker.getBoundingClientRect().right) : null,
    controls: controls.map((control) => {
      const bounds = control.getBoundingClientRect();
      const style = getComputedStyle(control);
      const label = control.getAttribute("aria-label") || (control.tagName === "SELECT" ? control.selectedOptions[0]?.textContent : control.textContent.trim()) || control.title || control.id;
      return {
        label,
        action: control.dataset.action || null,
        width: Math.round(bounds.width),
        top: Math.round(bounds.top - box.top),
        bottom: Math.round(bounds.bottom - box.top),
        height: Math.round(bounds.height),
        radius: style.borderTopLeftRadius,
        primary: control.classList.contains("btn-primary"),
        icon: control.querySelector("svg.communication-icon use")?.getAttribute("href")?.split("#").pop() || null,
        inside: bounds.left >= box.left - 1 && bounds.right <= box.right + 1 && bounds.top >= box.top - 1 && bounds.bottom <= box.bottom + 1,
      };
    }),
  };
}

for (const width of [1180, 1440]) {
  test(`Coach Grid populated workbenches keep their primary controls in view at ${width}px`, async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses disposable desktop staff workbenches.");
    await page.setViewportSize({ width, height: 900 });
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await prepareWorkbenches(page);
    const matrix = {};
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") await openDarkMode(page);
      for (const view of tabs) {
        await goToTab(page, view.id);
        const panel = page.locator(`#${view.id}.panel.active`);
        const command = panel.locator(view.command);
        const call = panel.locator(view.content).first();
        await expect(command).toBeVisible();
        await expect(call).toBeInViewport();
        if (view.selected) await expect(panel.locator(view.selected).first()).toBeVisible();
        const geometry = await command.evaluate(readCommandGeometry);
        matrix[`${theme}-${view.id}`] = geometry;
        expect(geometry.controls.map((control) => control.icon), `${theme} ${view.id} shared toolbar icon`).toContain(view.icon);
        const overflow = geometry.controls.filter((control) => !control.inside).map((control) => control.label);
        expect.soft(overflow, `${width}px ${theme} ${view.id} controls inside command strip`).toEqual([]);
        if (view.id === "playbook" || view.id === "callsheet") {
          const centers = geometry.controls.map((control) => (control.top + control.bottom) / 2);
          expect.soft(Math.max(...centers) - Math.min(...centers), `${width}px ${theme} ${view.id} command alignment`).toBeLessThanOrEqual(2);
        }
        if (view.id === "gameplan") {
          expect.soft(geometry.boardTitleGap, `${width}px ${theme} Game Plan title sits beside its label`).toBeLessThanOrEqual(10);
          expect.soft(geometry.height, `${width}px ${theme} compact Game Plan header`).toBeLessThanOrEqual(80);
          const health = geometry.controls.find((control) => control.action === "openGamePlanHealthDetail");
          expect.soft(health?.width, `${width}px ${theme} Game Plan health stays compact`).toBeLessThanOrEqual(160);
        }
        await page.mouse.move(4, 4);
        await page.screenshot({ path: testInfo.outputPath(`${theme}-${width}-${view.id}.png`), animations: "disabled", scale: "css" });
      }
    }
    await testInfo.attach("command strip geometry", { body: JSON.stringify(matrix, null, 2), contentType: "application/json" });
  });
}
