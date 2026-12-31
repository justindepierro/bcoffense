const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 7000 });

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Requires an isolated desktop coach workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await page.addInitScript(() => { window.print = () => { window.dispatchEvent(new Event("beforeprint")); window.auditPrintRequested = true; }; });
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
});

async function openAction(page, tab, name) {
  await page.locator(`#${tab} [data-action="openPageActions"]:visible`).first().press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name }).press("Enter");
}

async function printDocument(page) {
  const frame = page.locator("iframe.isolated-print-frame");
  await expect(frame).toHaveCount(1);
  await expect.poll(() => frame.evaluate((element) => element.contentWindow.auditPrintRequested)).toBe(true);
  return frame;
}

async function endPrint(frame) {
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
}

test("Playbook Print syncs Wristband formatting and prints the filtered styled calls", async ({ page }, info) => {
  const sharedOptions = {
    ShowEmoji: true, UseSquares: true, UnderEmoji: true, BoldShifts: true, RedShifts: true, ItalicMotions: true,
    RedMotions: false, RemoveVowels: true, ForceUppercase: true, ShowLineCall: true, HighlightHuddle: true, HighlightCandy: true,
  };
  await goToTab(page, "wristband");
  await openAction(page, "wristband", /^Display Options\b/);
  const wristband = page.getByRole("dialog", { name: "Display Options", exact: true });
  for (const [option, checked] of Object.entries(sharedOptions)) {
    await wristband.locator(`#wb${option}`).setChecked(checked);
  }
  await wristband.getByRole("checkbox", { name: "Line Call Only", exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(wristband).toBeHidden();

  await goToTab(page, "playbook");
  await page.evaluate(() => {
    const call = { type: "Run", personnel: "Blue", under: "Under", shift: "Shift", motion: "Orbit", lineCall: "Check Alert" };
    plays = [
      { ...call, id: "sync-huddle", formation: "Trips", play: "Print Counter", tempo: "Huddle" },
      { ...call, id: "sync-candy", formation: "Ace", play: "Print Sweep", tempo: "Candy" },
      { ...call, id: "sync-excluded", formation: "Wing", play: "Excluded Call" },
    ];
    invalidateFilterCache();
    filterPlays();
  });
  await page.locator("#searchPlay").fill("Print");
  await expect(page.locator("#playbookTable tbody tr[data-idx]")).toHaveCount(2);
  await page.locator("#pbFilterToggleBtn").press("Enter");
  await page.locator("#pbPrintOptionsTrigger").press("Enter");
  const print = page.locator("#pbPrintPanel");
  await expect(print).toHaveClass(/open/);
  await print.getByRole("button", { name: "All", exact: true }).press("Enter");
  for (const option of Object.keys(sharedOptions).filter((option) => option !== "RedMotions")) {
    await print.locator(`#pb${option}`).uncheck();
  }
  await print.getByRole("button", { name: "Sync from Wristband", exact: true }).press("Enter");
  for (const [option, checked] of Object.entries(sharedOptions)) {
    await expect(print.locator(`#pb${option}`)).toBeChecked({ checked });
  }
  await page.screenshot({ path: info.outputPath("playbook-synced-options.png"), animations: "disabled", scale: "css" });
  await print.getByRole("button", { name: "Print", exact: true }).press("Enter");

  const frame = await printDocument(page);
  const paper = frame.contentFrame().locator(".playbook-print");
  const calls = paper.locator(".pb-print-call");
  await expect(calls).toHaveText(["🟦 🍑 AC SHFT ORBT PRNT SWP [CHCK LRT]", "🟦 🍑 TRPS SHFT ORBT PRNT CNTR [CHCK LRT]"]);
  await expect(calls.locator(".text-danger > b")).toHaveText(["SHFT", "SHFT"]);
  await expect(calls.locator("i")).toHaveText(["ORBT", "ORBT"]);
  await expect(calls.locator(".text-danger i")).toHaveCount(0);
  const items = paper.locator(".pb-print-item");
  await expect(items.first()).toHaveCSS("background-color", "rgb(248, 187, 217)");
  await expect(items.last()).toHaveCSS("background-color", "rgb(255, 245, 157)");
  await endPrint(frame);
  await expect(print).toHaveClass(/open/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#pbPrintOptionsTrigger")).toBeFocused();
});

test("Advanced Practice Script Packet selects printable practices and combines exact chosen content", async ({ page }, info) => {
  await goToTab(page, "script");
  await page.evaluate(() => {
    const period = (id, label, minutes) => ({ id, isSeparator: true, label, minutes });
    const play = (id, formation, name) => ({ id, formation, play: name, personnel: "11" });
    script = [period("current-install", "Install", 8), play("current-power", "Trips", "Current Power"), play("current-sweep", "Ace", "Current Sweep")];
    const saved = [
      { id: "thursday-practice", name: "Thursday Team", date: "2026-12-10", plays: [period("team", "Team", 12), play("team-mesh", "Doubles", "Saved Mesh")] },
      { id: "friday-practice", name: "Friday Walkthrough", date: "2026-12-11", plays: [period("walkthrough", "Walkthrough", 5), play("friday-boot", "Wing", "Unselected Boot")] },
      { id: "empty-practice", name: "Empty Practice", date: "2026-12-12", plays: [period("empty", "Empty Period", 5)] },
      { id: "deleted-practice", name: "Deleted Practice", date: "2026-12-13", deletedAt: "2026-12-09T10:00:00Z", plays: [play("deleted-call", "Bunch", "Deleted Counter")] },
    ];
    if (!storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, saved, { skipCloudAutoPush: true })) throw new Error("Could not seed saved practices.");
    renderScript();
  });
  await page.getByRole("textbox", { name: "Practice Title" }).fill("Current Install");
  await page.locator("#scriptDate").fill("2026-12-09");
  await page.evaluate(() => loadSavedScriptsList());
  await openAction(page, "script", "Workspace Tools");
  const tools = page.getByRole("dialog", { name: "Workspace tools" });
  const panel = tools.locator("#fullDaySection");
  await expect(panel).toBeVisible();
  const previewButton = panel.getByRole("button", { name: "Preview Packet", exact: true });
  const summary = panel.locator("#scriptPacketSelectionSummary");
  const selectAll = panel.getByRole("button", { name: "Select All", exact: true });
  const clear = panel.getByRole("button", { name: "Clear", exact: true });
  const current = panel.getByRole("checkbox", { name: /Current Install/ });
  const thursday = panel.getByRole("checkbox", { name: /Thursday Team/ });
  const friday = panel.getByRole("checkbox", { name: /Friday Walkthrough/ });
  const empty = panel.getByRole("checkbox", { name: /Empty Practice/ });
  await expect(current).toBeChecked();
  await expect(empty).toBeDisabled();
  await selectAll.press("Enter");
  await expect(summary).toHaveText("3 scripts • 4 plays • 3 periods");
  await expect(thursday).toBeChecked();
  await expect(friday).toBeChecked();
  await expect(empty).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: /Deleted Practice/ })).toHaveCount(0);

  await clear.press("Enter");
  await expect(panel.locator("input[type=checkbox]:checked")).toHaveCount(0);
  await expect(summary).toHaveText("Select at least one script");
  await expect(previewButton).toBeDisabled();
  await page.screenshot({ path: info.outputPath("practice-packet-clear.png"), animations: "disabled", scale: "css" });

  // Set a distinguishable title in the single-practice route, then use the advanced field.
  await tools.locator('details[data-script-tools-section="output"] summary').press("Enter");
  await tools.getByRole("button", { name: "Print Packet", exact: true }).press("Enter");
  const setup = page.getByRole("dialog", { name: "Diagram packet" });
  await expect(setup.getByRole("textbox", { name: "Packet title" })).toHaveValue("Current Install Diagram Packet");
  await page.keyboard.press("Escape");
  await current.check();
  await thursday.check();
  await expect(summary).toHaveText("2 scripts • 3 plays • 2 periods");
  const title = "Week 15 · Install & Team";
  await panel.getByRole("textbox", { name: "Packet title" }).fill(title);
  await previewButton.press("Enter");
  const setupTitle = setup.getByRole("textbox", { name: "Packet title" });
  await expect(setupTitle).toHaveValue(title);
  await expect(setup.locator(".script-packet-print-summary")).toContainText("2 scripts • 3 plays • 2 periods • 20 min");
  await setup.locator("#scriptPacketPaper").selectOption("tabloid");
  await setup.locator("#scriptPacketOrientation").selectOption("landscape");
  await setup.getByLabel("Include detailed script tables").check();
  await setup.getByLabel("Include play diagram pages").check();
  await setup.getByLabel("Start each selected script on a new page").check();
  await setup.getByRole("button", { name: "Build Preview" }).press("Enter");

  const preview = page.getByRole("dialog", { name: "Practice Script Packet Print Preview" });
  const verifyPacket = async (packet) => {
    const expectedCalls = ["Trips Current Power", "Ace Current Sweep", "Doubles Saved Mesh"];
    await expect(packet.locator(".script-packet-table-section .script-packet-page-context strong")).toHaveText(["Current Install", "Thursday Team"]);
    await expect(packet.locator(".script-packet-table-section .print-period-title")).toHaveText(["Install", "Team"]);
    await expect(packet.locator(".script-packet-table-section .script-table-cell--call")).toHaveText(expectedCalls);
    await expect(packet.locator(".script-packet-table-section.script-packet-break-before")).toHaveCount(1);
    await expect(packet.locator(".script-packet-diagram-page .script-packet-page-context strong")).toHaveText(["Current Install", "Thursday Team"]);
    await expect(packet.locator(".script-packet-diagram-call")).toHaveText(expectedCalls);
    await expect(packet.locator(".script-packet-page-header > div:first-child strong")).toHaveText(Array(4).fill(title));
    await expect(packet).not.toContainText(/Unselected Boot|Deleted Counter/);
  };
  await verifyPacket(preview.locator("#ppContent"));
  await expect(preview.locator(".print-preview-controls strong")).toContainText("2 scripts · 2 diagram pages");
  await preview.getByLabel("Jump to page").selectOption("3");
  await preview.getByLabel("Preview zoom").selectOption("1.5");
  await expect(preview.locator(".script-packet-diagram-page").last()).toBeInViewport();
  await preview.getByLabel("Preview zoom").selectOption("fit");
  await expect(preview.locator(".script-packet-diagram-page").last()).toBeInViewport();
  await page.evaluate(() => { document.getElementById("scriptPacketPrintRoot").replaceChildren(); });
  await page.screenshot({ path: info.outputPath("practice-packet-combined-preview.png"), animations: "disabled", scale: "css" });
  await preview.locator("#ppPrintBtn").press("Enter");
  const frame = await printDocument(page);
  await verifyPacket(frame.contentFrame().locator(".script-packet-print-root"));
  if (info.project.name === "chromium-desktop") {
    const paper = await page.context().newPage();
    await paper.setContent(await frame.getAttribute("srcdoc"));
    const pdf = await paper.pdf({ path: info.outputPath("packet-tabloid.pdf"), preferCSSPageSize: true, printBackground: true });
    expect(pdf.toString("latin1")).toContain("/MediaBox [0 0 1224 792]");
    await paper.close();
  }
  await endPrint(frame);
  await expect(previewButton).toBeFocused();
  await expect(summary).toHaveText("2 scripts • 3 plays • 2 periods");
});

test("Script print, packet, CSV and text share editor labels without changing practice wording", async ({ page }) => {
  await goToTab(page, "script");
  const before = await page.evaluate(() => {
    const source = { id: "source", play: "Editor name", personnel: "11", formation: "Trips",
      type: "Option", preferredDown: "2, 3", preferredDistance: "Short", preferredSituation: "",
      preferredFieldPosition: "Fringe", practiceFront: "Even", practiceCoverage: "Cover 3",
      personnelVariants: [{ id: "heavy", personnel: "22", overrides: { formation: "Wing" } }] };
    plays = [source, { ...source, id: "other", type: "Screen", preferredDown: "4" }];
    invalidatePlaybookRuntimeIndex();
    const row = { id: "practice", playbookId: source.id, formation: "Trips", personnel: "11", play: "Saved wording",
      scriptPersonnelVariantId: "heavy", type: "Pass", preferredDown: "1", preferredDistance: "Long",
      preferredSituation: "Shot Play", preferredFieldPosition: "Goal Line", hash: "L", reps: "3",
      defCoverage: "Manual", notes: "Keep notes", scriptCallPrefix: "Alert" };
    script = [{ id: "period", isSeparator: true, label: "Team" }, row,
      { ...row, id: "removed", playbookId: "missing", play: "Historical", type: "Quick" }];
    renderScript();
    return JSON.stringify([plays, script]);
  });
  const output = await page.evaluate(() => {
    const text = (html) => {
      const node = document.createElement("template");
      node.innerHTML = html;
      return node.content.textContent.replace(/\s+/g, " ");
    };
    const [linked, stale] = _scriptPacketPlayEntries({ plays: script });
    const opts = { showMeta: true, showCoaching: true, showDefense: true, showNotes: true };
    return {
      table: text(buildScriptPrintBodyMarkup(script)),
      linked: text(_scriptPacketDiagramCard(linked, opts)),
      stale: text(_scriptPacketDiagramCard(stale, opts)),
    };
  });
  expect(output.table).toContain("Option");
  expect(output.table).toContain("Saved wording");
  for (const field of ["22", "Wing", "Option", "2nd Down", "3rd Down", "Short", "Fringe", "Even", "Manual", "Keep notes", "Alert"]) {
    expect(output.linked).toContain(field);
  }
  expect(output.linked).not.toMatch(/Shot Play|1st Down|Goal Line|Editor name|Cover 3/);
  expect(output.stale).toContain("1st Down");
  expect(output.stale).toContain("Quick");
  const download = async (action) => {
    const ready = page.waitForEvent("download");
    await page.evaluate((name) => window[name](), action);
    return require("node:fs/promises").readFile(await (await ready).path(), "utf8");
  };
  const csv = (await download("exportScriptCSV")).split("\n");
  expect(csv[1]).toContain('Team,1,Wing,,Saved wording,Option,,,,22,3,L,,"2, 3",Short,Fringe,,Manual');
  expect(csv[2]).toContain("Historical,Quick");
  const text = await download("exportScriptAsText");
  expect(text).toContain("Saved wording [Option] ×3");
  expect(text).toContain("Keep notes");
  expect(await page.evaluate(() => JSON.stringify([plays, script]))).toBe(before);
});

test("Playbook preview changes paper without leaking zoom or settings into the next job", async ({ page }, info) => {
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    plays = [{ id: "preview-a", play: "Counter", formation: "Trips", type: "Run" }];
    invalidateFilterCache();
    filterPlays();
  });
  await page.locator("#pbFilterToggleBtn").press("Enter");
  await page.locator("#pbPrintOptionsTrigger").press("Enter");
  const panel = page.locator("#pbPrintPanel");
  await panel.getByRole("button", { name: "Preview" }).click();
  const viewer = page.locator("#scriptPrintPreviewOverlay");
  const stock = viewer.getByLabel("Paper size");
  await stock.selectOption("auto");
  await expect(viewer).toContainText("System");
  await expect(viewer.getByLabel("Orientation")).toBeDisabled();
  await stock.selectOption("legal");
  await viewer.getByLabel("Orientation").selectOption("landscape");
  await expect(viewer).toContainText("14 × 8.5 in");
  await viewer.getByLabel("Orientation").selectOption("portrait");
  await stock.selectOption("tabloid");
  await expect(viewer).toContainText("11 × 17 in");
  await expect(viewer.locator("iframe").contentFrame().locator(".pb-print-call")).toBeVisible();
  await page.screenshot({ path: info.outputPath("playbook-preview.png") });
  await viewer.getByLabel("Preview zoom").selectOption("1.5");
  await viewer.locator("#ppPrintBtn").press("Control+p");
  const frame = await printDocument(page);
  await expect(frame).toHaveCSS("width", "1056px");
  const src = await frame.getAttribute("srcdoc");
  expect(src).toContain("size: 11in 17in");
  if (info.project.name === "chromium-desktop") {
    const pdfPage = await page.context().newPage();
    await pdfPage.setContent(src);
    const pdf = await pdfPage.pdf({ path: info.outputPath("playbook-tabloid.pdf"), preferCSSPageSize: true });
    expect(pdf.toString("latin1")).toContain("/MediaBox [0 0 792 1224]");
    await pdfPage.close();
  }
  await endPrint(frame);
  await expect(page.locator("#appPrintStyle")).toHaveCount(0);
  await panel.getByRole("button", { name: "Preview" }).click();
  await expect(stock).toHaveValue("letter");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
});
