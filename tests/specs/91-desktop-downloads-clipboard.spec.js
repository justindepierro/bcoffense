const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const filenamePrefix = "Blå-Ridge_vs-Falcons_Week-7";
const date = "2026-12-10";
const firstPeriod = 'Install, "Élan"';
const secondPeriod = "Team – Alerts";
const scriptName = 'Practice: "Élan" / 7?';
const longNote = 'Read "the edge", confirm the weak side, and repeat.\n' + "Check the sideline before calling the next rep. ".repeat(30) + "FINAL ALERT Ω.";
const carriageNote = "Read the right guard\rThen read the tackle";
const power = {
  id: "download-power", formation: 'Trips, "East"', personnel: "11", protection: "Slide",
  play: 'Audit Power, "Crème" 🏈', type: "Run", notes: longNote,
  personnelVariants: [{ id: "download-heavy", personnel: "12", overrides: { formation: "Heavy Ω", protection: "Max" } }],
};
const counter = {
  id: "download-counter", formation: "Wing", personnel: "21", type: "Run",
  play: 'Audit Counter – "Île" & Go', notes: carriageNote,
};

test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page, context, browserName }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses local disposable downloads and a browser clipboard fixture.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date(date + "T15:00:00Z"));
  const checkNativeClipboard = browserName === "chromium";
  if (checkNativeClipboard) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(({ checkNativeClipboard }) => {
    const nativeClipboard = navigator.clipboard;
    window.auditClipboard = { writes: [], reject: false };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(text) {
          if (window.auditClipboard.reject) throw new Error("Clipboard denied");
          if (checkNativeClipboard) await nativeClipboard.writeText(text);
          window.auditClipboard.writes.push(text);
        },
        readText: () => nativeClipboard.readText(),
      },
    });
  }, { checkNativeClipboard });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async (calls) => {
    storageManager.set(STORAGE_KEYS.TEAM_NAME, "Blå: Ridge");
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "download-falcons", name: "Falcons?", plays: [] }]);
    setGameWeek(0, "Week 7");
    plays = calls;
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    populateFilters();
    filterPlays();
  }, [power, counter]);
});

async function downloadText(page, button, info, expectedName) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }), button.click({ timeout: 5000 })]);
  expect(download.suggestedFilename().normalize("NFC")).toBe(expectedName);
  const output = info.outputPath(expectedName);
  await download.saveAs(output);
  expect(await download.failure()).toBeNull();
  return readFile(output, "utf8");
}

// Read record boundaries independently of the app's import path. A newline in
// a quoted field is data, while CR, LF, and CRLF outside quotes end a record.
function csvRecords(csv) {
  const records = [];
  let row = [];
  let field = "";
  let quoted = false;
  const contents = csv.replace(/^\uFEFF/, "");
  for (let index = 0; index < contents.length; index++) {
    const char = contents[index];
    if (char === '"') {
      if (quoted && contents[index + 1] === '"') {
        field += '"';
        index++;
      } else quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\r" || char === "\n")) {
      row.push(field);
      field = "";
      if (char === ",") continue;
      records.push(row);
      row = [];
      if (char === "\r" && contents[index + 1] === "\n") index++;
    } else field += char;
  }
  expect(quoted).toBe(false);
  if (row.length || field) records.push([...row, field]);
  const [headers, ...rows] = records;
  for (const row of rows) expect(row).toHaveLength(headers.length);
  return rows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index]])));
}

const clipboard = (page) => page.evaluate(() => window.auditClipboard.writes);

test("Playbook exports the complete quoted CSV and copies the exact visible name", async ({ page, browserName }, testInfo) => {
  await goToTab(page, "playbook");
  await page.locator("#searchPlay").fill("Audit Power");
  const row = page.locator("#playbookTable tbody tr");
  await expect(row).toHaveCount(1);
  const call = row.locator(".play-cell strong");
  await call.click();
  await expect.poll(() => clipboard(page)).toEqual([power.play]);
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(power.play);
  await page.evaluate(() => { window.auditClipboard.reject = true; });
  await call.click();
  await expect(page.locator(".toast-error")).toContainText(/Clipboard/);
  await expect.poll(() => clipboard(page)).toEqual([power.play]);

  await page.getByRole("button", { name: "Open data management menu", exact: true }).click();
  const csv = await downloadText(page, page.getByRole("menuitem", { name: "Export CSV", exact: true }), testInfo,
    filenamePrefix + "_Export_Playbook_" + date + ".csv");
  expect(csvRecords(csv)).toMatchObject([
    { Play: power.play, Formation: power.formation, Personnel: "11", Notes: longNote },
    { Play: counter.play, Formation: "Wing", Personnel: "21", Notes: carriageNote },
  ]);
  expect(csv).toContain('"Audit Power, ""Crème"" 🏈"');
  expect(csv).toContain('"Read the right guard\rThen read the tackle"');
  await expect(row).toHaveCount(1);
});

async function scriptExports(page) {
  const tools = page.locator("#scriptToolsDrawer");
  if ((await tools.getAttribute("aria-hidden")) === "true") {
    await page.locator("#script .page-actions-open-btn").click();
    await page.locator("#pageActionsSheet").getByRole("button", { name: "Workspace Tools" }).click();
  }
  const menu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: "Export CSV", exact: true }) });
  if (!await menu.isVisible()) await tools.getByRole("button", { name: /More Tools/ }).click();
  await expect(menu).toBeVisible();
  return menu;
}

async function openScriptFixture(page) {
  await goToTab(page, "script");
  await page.evaluate(({ power, counter, firstPeriod, secondPeriod }) => {
    script = [
      { id: "download-install", isSeparator: true, label: firstPeriod, minutes: 7 },
      { ...power, id: "download-rep-power", reps: 2, hash: "L" },
      { id: "download-team", isSeparator: true, label: secondPeriod, minutes: 11 },
      { ...counter, id: "download-rep-counter", hash: "R", scriptCallPrefix: "Check <R>" },
    ];
    renderScript();
  }, { power, counter, firstPeriod, secondPeriod });
  await page.locator("#scriptName").fill(scriptName);
  await page.locator("#scriptDate").fill(date);
}

test("Script downloads complete CSV and plaintext with exact period rows", async ({ page }, testInfo) => {
  await openScriptFixture(page);
  const stem = filenamePrefix + "_Practice-Élan-7_Practice-Script_" + date;
  let menu = await scriptExports(page);
  const csv = await downloadText(page, menu.getByRole("menuitem", { name: "Export CSV", exact: true }), testInfo, stem + ".csv");
  expect(csvRecords(csv)).toMatchObject([
    { Period: firstPeriod, Order: "1", Play: power.play, Reps: "2", Hash: "L", Notes: longNote },
    { Period: secondPeriod, Order: "1", Play: counter.play, Reps: "1", Hash: "R", Notes: carriageNote },
  ]);

  menu = await scriptExports(page);
  const text = await downloadText(page, menu.getByRole("menuitem", { name: "Export Text", exact: true }), testInfo, stem + ".txt");
  expect(text).toContain(scriptName + " — " + date);
  expect(text).toContain("[" + firstPeriod + "] (7 min)");
  expect(text).toContain("[" + secondPeriod + "] (11 min)");
  expect(text).toContain(power.formation + " Slide " + power.play + " [Run] ×2 — " + longNote);
  expect(text).toContain("Check <R> Wing " + counter.play + " [Run] — " + carriageNote);
  expect(text.match(/^  1\./gm)).toHaveLength(2);
});

test("Script clipboard follows the selected period after reordering", async ({ page, browserName }) => {
  await openScriptFixture(page);
  let menu = await scriptExports(page);
  await expect(menu.getByRole("menuitem", { name: "Scout Period Suggestions" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const launcher = page.locator("#scriptToolsDrawer").getByRole("button", { name: /More Tools/ });
  await expect(launcher).toBeFocused();
  menu = await scriptExports(page);
  await menu.getByRole("menuitem", { name: "Copy Period", exact: true }).click({ timeout: 5000 });
  const picker = page.getByRole("dialog", { name: "Copy Period", exact: true });
  await expect(picker).toBeVisible();
  await page.evaluate(() => { script = [...script.slice(2), ...script.slice(0, 2)]; });
  await picker.getByRole("button", { name: secondPeriod, exact: true }).press("Enter");
  const expected = secondPeriod + "\n" + "─".repeat(secondPeriod.length) + "\n1. Check <R> Wing " + counter.play + "  [Run | R]";
  await expect.poll(() => clipboard(page)).toEqual([expected]);
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  await expect(launcher).toBeFocused();

  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  menu = await scriptExports(page);
  await menu.getByRole("menuitem", { name: "Copy Period", exact: true }).click();
  await picker.getByRole("button", { name: firstPeriod, exact: true }).press("Enter");
  await expect(page.locator(".toast-error")).toContainText("Clipboard not available");
  await expect(launcher).toBeFocused();
});

test("Script reports an empty export when there are periods without plays", async ({ page }) => {
  await openScriptFixture(page);
  await page.evaluate(() => {
    script = script.filter((item) => item.isSeparator);
    renderScript();
  });
  const menu = await scriptExports(page);
  let downloaded = false;
  page.on("download", () => { downloaded = true; });
  await menu.getByRole("menuitem", { name: "Export Text", exact: true }).click();
  await expect(page.locator(".toast")).toHaveText("No plays in script to export.");
  expect(downloaded).toBe(false);
});

async function workspaceExport(page, tab) {
  await page.locator("#" + tab + " .page-actions-open-btn").click();
  return page.locator("#pageActionsSheet").getByRole("button", { name: "Export CSV", exact: true });
}

test("Wristband exports every numbered card with its selected personnel version", async ({ page }, testInfo) => {
  await goToTab(page, "wristband");
  await page.evaluate(({ power, counter }) => {
    hydrateWristbandState({
      wristbandType: "classic", wristbandColumns: 3, numberStyle: "letters",
      cards: [
        { id: "download-red", name: 'Red, "Élan"', data: [power, null, null, counter] },
        { id: "download-blue", name: "Blå", data: [counter] },
      ],
      cellStyles: { "0-0": { personnelVariantId: "download-heavy", bgColor: "#fff1b2" } },
    });
    currentCardIndex = 1;
    renderWristbandGrid();
  }, { power, counter });
  await expect(page.locator("#wristbandGrid .num-cell").first()).toHaveText("B11");
  const wb = await workspaceExport(page, "wristband");
  const wristbandCsv = await downloadText(page, wb, testInfo, filenamePrefix + "_Wristband_" + date + ".csv");
  expect(csvRecords(wristbandCsv)).toMatchObject([
    { Card: 'Red, "Élan"', "Cell#": "A11", Formation: "Heavy Ω", Protection: "Max", Play: power.play, Personnel: "12", BgColor: "#fff1b2" },
    { Card: 'Red, "Élan"', "Cell#": "A12", Play: counter.play, Personnel: "21" },
    { Card: "Blå", "Cell#": "B11", Play: counter.play, Personnel: "21" },
  ]);
});

test("Call Sheet exports both hashes and skips layout rows", async ({ page }, testInfo) => {
  await goToTab(page, "callsheet");
  await page.evaluate(({ power, counter }) => {
    callSheet["1st-down"] = { left: [{ ...power, personnelVariantId: "download-heavy" }, { _blank: true }],
      right: [{ _divider: true }, counter] };
    renderCallSheet();
  }, { power, counter });
  const cs = await workspaceExport(page, "callsheet");
  const callSheetCsv = await downloadText(page, cs, testInfo, filenamePrefix + "_Call-Sheet_" + date + ".csv");
  expect(csvRecords(callSheetCsv)).toMatchObject([
    { Category: "1st Down", Side: "L", Formation: power.formation, Protection: "Slide", Play: power.play, Personnel: "11", Notes: longNote },
    { Category: "1st Down", Side: "R", Play: counter.play, Personnel: "21", Notes: carriageNote },
  ]);
  expect(callSheetCsv).toContain('"Read the right guard\rThen read the tackle"');
});
