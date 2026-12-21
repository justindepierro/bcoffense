const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const namedPractice = "10/11 \"Install\"";
const activeOpponent = "Audit Owls";
const otherOpponent = "Audit Hawks";
const teamName = 'North "A"/West Eagles';
const sample = {
  _id: "print-audit-power", id: "print-audit-power", mediaId: "play:print-audit-power",
  formation: "Trips", play: "Audit Power", type: "Run", personnel: "11", notes: "Keep the landmark.",
};
const artifactTabs = [
  ["Practice Script", "script"], ["Call Sheet", "callsheet"], ["Wristband", "wristband"],
  ["Game Plan", "gameplan"], ["Scouting Report", "tendencies"],
];
const headerPrint = (page) => page.locator(".app-header-actions > [data-action='openPrintStudio']");
const studio = (page) => page.getByRole("dialog", { name: "Print and Export Studio" });
const card = (page, name) => studio(page).locator(".print-studio-card").filter({ has: page.getByRole("heading", { name, exact: true }) });
const studioClose = (page) => studio(page).getByRole("button", { name: "Close print studio" });
const metric = (entry, label) => entry.locator(".print-studio-metric").filter({ has: entry.page().getByText(label, { exact: true }) }).locator("strong");

async function openStudio(page, trigger = headerPrint(page)) {
  await trigger.press("Enter");
  await expect(studioClose(page)).toBeFocused();
  await expect(studio(page).locator(".print-studio-card")).toHaveCount(5);
}

async function seedWorkspace(page, options = {}) {
  await page.evaluate(async ({ sample, namedPractice, activeOpponent, otherOpponent, options }) => {
    if (!options.empty) {
      plays = [sample];
      await storageManager.setPlaybook(plays);
      invalidatePlaybookRuntimeIndex();
      script = [{ id: "studio-period", isSeparator: true, name: "Team", minutes: 10 }, { ...sample, reps: 2 }];
      document.getElementById("scriptName").value = namedPractice;
      document.getElementById("scriptDate").value = "2026-12-10";
      callSheet[CALLSHEET_CATEGORIES[0].id] = { left: [sample], right: [] };
      const cardData = createEmptyWristbandCardData();
      cardData[0] = sample;
      wristbandCards = [{ name: "Studio Wristband", data: cardData }];
    }
    if (options.spacers) {
      callSheet[CALLSHEET_CATEGORIES[0].id] = { left: [{ _divider: true, label: "Divider only" }, { _blank: true }], right: [] };
    }
    if (!options.empty || options.oppEmpty) {
      tendenciesOpponents = [
        { id: "studio-owls", name: activeOpponent, plays: options.oppEmpty ? [] : [
          { _id: "studio-charted-call", week: "8", game: "North match", down: "1", distance: "10",
            defFront: "Odd", defCoverage: "Cover 3", defBlitz: "None", offensePlayType: "Run", notes: "Studio scouting line." },
        ] },
        { id: "studio-hawks", name: otherOpponent, plays: [] },
      ];
      storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, tendenciesOpponents);
      setGameWeek(0, "Week 8");
      tendenciesCurrentOpponent = 1;
    }
    if (!options.empty) {
      _gpUpdateBoard((board) => {
        board.sheetTitle = "Studio Board";
        board.printPreset = options.sevenOnSeven ? "sevenOnSeven" : "";
        board.customBoxes = [{ id: "studio-opening", label: "Studio Opening" }];
        board.boxOrder = ["studio-opening"];
        board.assignments = { "studio-opening": [sample] };
      });
    }
  }, { sample, namedPractice, activeOpponent, otherOpponent, options });
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop staff workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await page.clock.setFixedTime(new Date("2026-12-10T17:00:00Z"));
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
});

test("Print Studio branding and preset changes preserve keyboard focus and Copy Name", async ({ page, context, browserName }, testInfo) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedWorkspace(page);
  await openStudio(page);
  const dialog = studio(page);
  const brand = dialog.getByRole("textbox", { name: "Team name for print branding" });
  const density = dialog.getByRole("combobox", { name: "Print density preset" });
  const columns = dialog.getByRole("combobox", { name: "Print column preset" });
  const apply = dialog.getByRole("button", { name: "Apply Presets" });
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await brand.fill(teamName);
  await brand.press(tab);
  await expect(density).toBeFocused();
  await expect(dialog.locator(".print-studio-preview-brand strong")).toHaveText(Array(5).fill(teamName));
  await expect(dialog.locator(".print-studio-preview-brand span")).toHaveText(Array(5).fill(`Week 8 | vs ${activeOpponent}`));
  await expect(page.locator("#teamSubtitle")).toHaveText(teamName);

  await density.selectOption("compact");
  await expect(density).toBeFocused();
  await density.press(tab);
  await expect(columns).toBeFocused();
  await columns.selectOption("3");
  await expect(columns).toBeFocused();
  await columns.press(tab);
  await expect(apply).toBeFocused();
  await apply.press("Enter");
  await expect(apply).toBeFocused();
  await expect(metric(card(page, "Call Sheet"), "Columns")).toHaveText("3");
  await expect(metric(card(page, "Game Plan"), "Columns")).toHaveText("3");
  await expect(page.locator(".toast")).toContainText("Print Studio presets applied.");
  for (const [title] of artifactTabs) {
    await expect(card(page, title).getByRole("button", { name: "Open", exact: true })).toBeInViewport({ ratio: 1 });
  }
  const wristbandSize = metric(card(page, "Wristband"), "Print Size");
  const sizeWidth = await wristbandSize.evaluate((value) => value.parentElement.offsetWidth);
  const metricsWidth = await card(page, "Wristband").locator(".print-studio-metrics").evaluate((grid) => grid.clientWidth);
  expect(sizeWidth).toBe(metricsWidth);
  await page.screenshot({ path: testInfo.outputPath("print-studio-branded.png"), animations: "disabled", scale: "css" });
  await assertNoHorizontalOverflow(page);

  const expectedScriptName = "North-AWest-Eagles_vs-Audit-Owls_Week-8_1011-Install_Practice-Script_2026-12-10.pdf";
  const script = card(page, "Practice Script");
  const copy = script.getByRole("button", { name: "Copy Name" });
  await expect(script.locator(".print-studio-filename")).toHaveText(expectedScriptName);
  if (browserName === "webkit") {
    await page.evaluate(() => {
      const write = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = async (value) => {
        await write(value);
        document.body.dataset.auditCopiedFilename = value;
      };
    });
  }
  await copy.click();
  await expect(page.locator(".toast")).toContainText("Filename copied.");
  if (browserName === "chromium") {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expectedScriptName);
  } else {
    await expect(page.locator("body")).toHaveAttribute("data-audit-copied-filename", expectedScriptName);
  }
  const editedBrand = `${teamName} Gold`;
  const editedFilename = expectedScriptName.replace("Eagles_", "Eagles-Gold_");
  await brand.fill(editedBrand);
  await copy.click();
  if (browserName === "chromium") {
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(editedFilename);
  } else {
    await expect(page.locator("body")).toHaveAttribute("data-audit-copied-filename", editedFilename);
  }
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException("Denied by this test", "NotAllowedError"));
  });
  const scouting = card(page, "Scouting Report");
  const scoutName = await scouting.locator(".print-studio-filename").textContent();
  await scouting.getByRole("button", { name: "Copy Name" }).press("Enter");
  await expect(page.locator(".toast")).toContainText(scoutName);

  await page.keyboard.press("Escape");
  await expect(headerPrint(page)).toBeFocused();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body.app-ready")).toHaveAttribute("data-auth-role", "admin");
  await headerPrint(page).click();
  await expect(brand).toHaveValue(editedBrand);
  await expect(density).toHaveValue("compact");
  await expect(columns).toHaveValue("3");
});

test("Studio applies Smart and explicit columns to the actual print dialogs", async ({ page }) => {
  await seedWorkspace(page, { sevenOnSeven: true });
  await page.evaluate(() => setCallSheetPrintOptions({ columns: 3, callLayout: "wrap", paperSize: "legal" }));
  await openStudio(page);
  const density = studio(page).getByRole("combobox", { name: "Print density preset" });
  const columns = studio(page).getByRole("combobox", { name: "Print column preset" });
  await density.selectOption("compact");
  await columns.selectOption("auto");
  const apply = studio(page).getByRole("button", { name: "Apply Presets" });
  const deferredPrintScript = /\/js\/gameplan-print\.js(?:\?|$)/;
  await page.route(deferredPrintScript, (route) => route.abort("failed"));
  await apply.press("Enter");
  const presetError = studio(page).getByRole("alert");
  await expect(presetError).toContainText("Game Plan print settings could not load.");
  await expect(apply).toBeFocused();
  await expect(metric(card(page, "Call Sheet"), "Columns")).toHaveText("3");
  await page.unroute(deferredPrintScript);
  await apply.press("Enter");
  await expect(page.locator(".toast")).toContainText("Print Studio presets applied.");
  await expect(presetError).toBeHidden();
  expect(await page.evaluate(() => getScriptDisplayOptions())).toMatchObject({ layoutMode: "compact", printStyle: true });
  await card(page, "Call Sheet").getByRole("button", { name: "Print", exact: true }).press("Enter");
  const sheetPrint = page.getByRole("dialog", { name: "Print Call Sheet" });
  await expect(sheetPrint.getByLabel("Columns", { exact: true })).toHaveValue("4");
  await expect(sheetPrint.getByLabel("Orientation")).toHaveValue("landscape");
  await expect(sheetPrint.getByLabel("Margin", { exact: true })).toHaveValue("tight");
  await expect(sheetPrint.locator("#csPrintPaper")).toHaveValue("legal");
  await expect(sheetPrint.locator("#csPrintCallLayout")).toHaveValue("wrap");
  await sheetPrint.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(sheetPrint).toBeHidden();

  await openStudio(page);
  await density.selectOption("comfortable");
  await columns.selectOption("3");
  await studio(page).getByRole("button", { name: "Apply Presets" }).press("Enter");
  expect(await page.evaluate(() => getScriptDisplayOptions())).toMatchObject({ layoutMode: "detail", printStyle: true });
  await expect(metric(card(page, "Game Plan"), "Columns")).toHaveText("3");
  await card(page, "Game Plan").getByRole("button", { name: "Board Print" }).press("Enter");
  const boardPrint = page.getByRole("dialog", { name: "Print Game Plan Board" });
  await expect(boardPrint.getByLabel("Columns", { exact: true })).toHaveValue("3");
  await expect(boardPrint.getByLabel("Orientation")).toHaveValue("portrait");
  await expect(boardPrint.getByLabel("Show notes")).toBeChecked();
  await expect(boardPrint.locator("#gpPrintDetail")).toBeChecked();
  await boardPrint.getByRole("button", { name: "Close Game Plan print options" }).press("Enter");
  await expect(boardPrint).toBeHidden();
  await expect(headerPrint(page)).toBeFocused();
});

test("Studio reports refused settings and runs one Apply while print options load", async ({ page }, testInfo) => {
  await seedWorkspace(page);
  await openStudio(page);
  const dialog = studio(page);
  const density = dialog.getByLabel("Print density preset");
  const columns = dialog.getByLabel("Print column preset");
  const apply = dialog.locator('[data-action="applyPrintStudioPresets"]');
  const feedback = dialog.getByRole("alert");
  await page.evaluate(() => {
    const write = storageManager.set.bind(storageManager);
    document.body.dataset.auditRejectedPrintKey = STORAGE_KEYS.PRINT_STUDIO_SETTINGS;
    document.body.dataset.auditScriptPresetWrites = "0";
    storageManager.set = (key, value, options) => {
      if (key === STORAGE_KEYS.SCRIPT_DISPLAY_OPTIONS) {
        document.body.dataset.auditScriptPresetWrites = String(Number(document.body.dataset.auditScriptPresetWrites) + 1);
      }
      if (key === document.body.dataset.auditRejectedPrintKey) return false;
      return write(key, value, options);
    };
  });
  await density.focus();
  await density.selectOption("compact");
  await expect(feedback).toContainText("Could not save the print density.");
  await expect(density).toHaveValue("staff");
  await expect(density).toBeFocused();
  await page.evaluate(() => { delete document.body.dataset.auditRejectedPrintKey; });
  await density.selectOption("compact");
  await columns.selectOption("2");
  await expect(feedback).toBeHidden();

  let releasePrintScript;
  const printScriptGate = new Promise((resolve) => { releasePrintScript = resolve; });
  const deferredPrintScript = /\/js\/gameplan-print\.js(?:\?|$)/;
  await page.route(deferredPrintScript, async (route) => {
    await printScriptGate;
    await route.continue();
  });
  await apply.press("Enter");
  try {
    await expect(apply).toHaveText("Applying Presets…");
    await expect(apply).toHaveAttribute("aria-busy", "true");
    await expect(apply).toBeDisabled();
    await expect(apply).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("body")).toHaveAttribute("data-audit-script-preset-writes", "0");
    await page.screenshot({ path: testInfo.outputPath("print-studio-preset-applying.png"), animations: "disabled", scale: "css" });
  } finally {
    releasePrintScript();
  }
  await expect(apply).toBeEnabled();
  await expect(apply).toBeFocused();
  await expect(page.locator("body")).toHaveAttribute("data-audit-script-preset-writes", "1");
  await expect(page.locator(".toast")).toContainText("Print Studio presets applied.");
  await expect(metric(card(page, "Call Sheet"), "Columns")).toHaveText("2");

  await columns.selectOption("3");
  await page.evaluate(() => { document.body.dataset.auditRejectedPrintKey = STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS; });
  await apply.press("Enter");
  await expect(feedback).toHaveText("Could not save the Call Sheet print preset. Retry Apply Presets.");
  await expect(apply).toBeEnabled();
  await expect(apply).toBeFocused();
  await page.evaluate(() => { delete document.body.dataset.auditRejectedPrintKey; });
  await apply.press("Enter");
  await expect(feedback).toBeHidden();
  await expect.poll(() => page.evaluate(() => storageManager.get(STORAGE_KEYS.CALLSHEET_PRINT_OPTIONS)?.columns)).toBe(3);
});

test("Closing Studio during Apply leaves the workbench settings unchanged", async ({ page }) => {
  await seedWorkspace(page);
  await openStudio(page);
  await studio(page).getByLabel("Print density preset").selectOption("compact");
  const initialSettings = await page.evaluate(() => ({
    script: getScriptDisplayOptions(),
    sheet: getCallSheetPrintOptions(),
  }));
  let releasePrintScript;
  const printScriptGate = new Promise((resolve) => { releasePrintScript = resolve; });
  await page.route(/\/js\/gameplan-print\.js(?:\?|$)/, async (route) => {
    await printScriptGate;
    await route.continue();
  });
  const apply = studio(page).locator('[data-action="applyPrintStudioPresets"]');
  await apply.press("Enter");
  try {
    await expect(apply).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(studio(page)).toBeHidden();
    await expect(headerPrint(page)).toBeFocused();
  } finally {
    releasePrintScript();
  }
  await expect.poll(() => page.evaluate(() => typeof _gpPrintOptions)).toBe("object");
  expect(await page.evaluate(() => ({
    script: getScriptDisplayOptions(),
    sheet: getCallSheetPrintOptions(),
  }))).toEqual(initialSettings);
  await expect(page.getByText("Print Studio presets applied.", { exact: true })).toHaveCount(0);
});

test("Studio shows empty guidance and opens every artifact through its real workspace route", async ({ page }, testInfo) => {
  await seedWorkspace(page, { empty: true });
  await openStudio(page);
  const emptyWarnings = [
    ["Practice Script", "No script plays are ready to print.", "Print"],
    ["Call Sheet", "Call sheet is empty.", "Print"],
    ["Wristband", "No wristband plays are filled.", "Print"],
    ["Game Plan", "Game plan has no assigned plays.", "Board Print"],
    ["Scouting Report", "No active opponent is selected on the Dashboard.", "Print"],
  ];
  for (const [title, text, print] of emptyWarnings) {
    const entry = card(page, title);
    await expect(entry.getByText(text)).toBeVisible();
    await expect(entry.getByRole("button", { name: print, exact: true })).toBeDisabled();
    await expect(entry.getByRole("button", { name: "Open", exact: true })).toBeEnabled();
  }
  await page.screenshot({ path: testInfo.outputPath("print-studio-empty.png"), animations: "disabled", scale: "css" });
  for (const [title, tab] of artifactTabs) {
    await card(page, title).getByRole("button", { name: "Open", exact: true }).press("Enter");
    await expect(studio(page)).toBeHidden();
    await expect(page.locator("body")).toHaveAttribute("data-active-tab", tab);
    await expect(page.locator(`#${tab}.active`)).toBeVisible();
    await openStudio(page);
  }
  await studioClose(page).click();
  await expect(studio(page)).toBeHidden();
  await seedWorkspace(page, { empty: true, spacers: true, oppEmpty: true });
  await openStudio(page);
  await expect(card(page, "Scouting Report").getByText("Active opponent has no charted plays.")).toBeVisible();
  await expect(metric(card(page, "Call Sheet"), "Calls")).toHaveText("0");
  await expect(card(page, "Call Sheet").getByRole("button", { name: "Print", exact: true })).toBeDisabled();
  await card(page, "Practice Script").getByRole("button", { name: "Packet", exact: true }).press("Enter");
  const packet = page.getByRole("dialog", { name: "Practice Script Packet" });
  await expect(packet).toContainText("Add at least one play before building a diagram packet.");
  await packet.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(packet).toBeHidden();
});

test("Studio launches populated Script, Wristband and Scout output and exports the named Script", async ({ page }) => {
  await seedWorkspace(page);
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.auditFullPacketTitle = document.title;
      document.body.dataset.auditFullPacketBody = document.getElementById("callSheetPrintContent").textContent;
    };
    new MutationObserver((records) => {
      for (const record of records) {
        for (const frame of record.addedNodes) {
          if (!frame.matches?.("iframe.isolated-print-frame")) continue;
          frame.addEventListener("load", () => {
            frame.contentWindow.print = () => {
              frame.contentWindow.dispatchEvent(new Event("beforeprint"));
              frame.dataset.auditPrintInvoked = "true";
            };
          }, { once: true });
        }
      }
    }).observe(document.body, { childList: true });
  });

  await goToTab(page, "script");
  const actions = page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Actions" });
  await actions.press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Workspace Tools", exact: true }).press("Enter");
  const tools = page.locator("#scriptToolsDrawer.open");
  await expect(tools).toBeVisible();
  const launcher = tools.getByRole("button", { name: "Print Studio", exact: true });
  const integrations = tools.locator('details[data-script-tools-section="integrations"]');
  if (!(await integrations.evaluate((details) => details.open))) await integrations.locator("summary").click();
  await expect(integrations).toHaveJSProperty("open", true);
  await openStudio(page, launcher);
  await page.keyboard.press("Escape");
  await expect(launcher).toBeFocused();
  await openStudio(page, launcher);

  const script = card(page, "Practice Script");
  await script.getByRole("button", { name: "Packet", exact: true }).press("Enter");
  const packet = page.getByRole("dialog", { name: "Diagram packet" });
  await expect(packet.getByRole("textbox", { name: "Packet title" })).toHaveValue(`${namedPractice} Diagram Packet`);
  await expect(packet.getByRole("button", { name: "Build Preview" })).toBeEnabled();
  await packet.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(packet).toBeHidden();
  await openStudio(page, launcher);

  const [exported] = await Promise.all([page.waitForEvent("download"), script.getByRole("button", { name: "CSV", exact: true }).press("Enter")]);
  expect(exported.suggestedFilename()).toContain("Audit-Owls_Week-8_1011-Install_Practice-Script_2026-12-10.csv");
  expect(await readFile(await exported.path(), "utf8")).toContain(sample.play);
  await expect(script.getByRole("button", { name: "CSV", exact: true })).toBeFocused();
  await script.getByRole("button", { name: "Print", exact: true }).press("Enter");
  const preview = page.locator(".print-preview-overlay");
  await expect(preview.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(preview.locator("#ppContent")).toContainText(namedPractice);
  await expect(preview.locator("#ppContent")).toContainText(sample.play);
  await preview.getByRole("button", { name: "Cancel" }).click();
  await expect(preview).toBeHidden();

  await tools.getByRole("button", { name: "Close script tools" }).click();
  await openStudio(page);
  await card(page, "Wristband").getByRole("button", { name: "Print", exact: true }).press("Enter");
  const wristband = page.getByRole("dialog", { name: /wristband print preview/i });
  await expect(wristband).toContainText(sample.play);
  const wristbandClose = wristband.getByRole("button", { name: "Close print preview" });
  await expect(wristbandClose).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(wristband).toBeHidden();
  await expect(headerPrint(page)).toBeFocused();

  await goToTab(page, "wristband");
  const wristbandActions = page.locator('#wristband [data-action="openPageActions"]:visible');
  await wristbandActions.press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expect(wristbandClose).toBeFocused();
  await wristband.getByRole("combobox", { name: "Layout" }).press("Escape");
  await expect(wristband).toBeHidden();
  await expect(wristbandActions).toBeFocused();

  await openStudio(page);
  await card(page, "Game Plan").getByRole("button", { name: "Full Packet" }).press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-audit-full-packet-title", /Audit-Owls.*Game-Plan/);
  await expect(page.locator("body")).toHaveAttribute("data-audit-full-packet-body", /Audit Owls/);

  await openStudio(page);
  await card(page, "Scouting Report").getByRole("button", { name: "Print", exact: true }).press("Enter");
  const frame = page.locator("iframe.isolated-print-frame");
  await expect(frame).toHaveAttribute("data-audit-print-invoked", "true");
  const source = await frame.getAttribute("srcdoc");
  expect(source).toContain("Audit Owls — Scouting Report");
  expect(source).toContain("Studio scouting line.");
  expect(source).not.toContain(otherOpponent);
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
});

test("Studio opens from desktop More, Quick Tools, and Search and restores its launch focus", async ({ page }) => {
  await seedWorkspace(page);
  await goToTab(page, "script");
  const utilities = page.locator("#utilitiesMenuBtn");
  await utilities.press("Enter");
  await openStudio(page, page.getByRole("menuitem", { name: "Print Studio", exact: true }));
  await page.keyboard.press("Escape");
  await expect(utilities).toBeFocused();

  const quickTools = page.locator("#quickToolsFab");
  await quickTools.press("Enter");
  await openStudio(page, page.locator("#quickPrintFab"));
  await page.keyboard.press("Escape");
  await expect(quickTools).toBeFocused();

  const search = page.locator("#commandPaletteBtn");
  await search.press("Enter");
  const command = page.getByRole("searchbox", { name: "Search plays, tabs, and actions" });
  await command.fill("Print and Export Studio");
  await expect(page.getByRole("option", { name: /Print and Export Studio/ })).toBeVisible();
  await openStudio(page, command);
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();

  await page.setViewportSize({ width: 620, height: 800 });
  const more = page.locator("#headerOverflowToggle");
  await more.press("Enter");
  await openStudio(page, page.getByRole("menuitem", { name: "Print & Export" }));
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
});
