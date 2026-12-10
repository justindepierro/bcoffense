const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const preview = (page) => page.getByRole("dialog", { name: "Wristband Print Preview", exact: true });
const canvas = (page) => preview(page).locator("#wbPrintPreviewCanvas");
const previewCard = (page) => preview(page).getByRole("combobox", { name: "Preview card", exact: true });
const cardChoice = (page, name) => preview(page).getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
const warnings = (page) => preview(page).locator("#wbPrintPreviewWarnings");
const firstCall = "Opening Counter";
const laterCall = "Counter Five";
const laterLine = "Heavy Bob";

async function openAction(page, name) {
  await page.locator('#wristband [data-action="openPageActions"]:visible').press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: typeof name === "string" }).press("Enter");
}

async function openPrint(page, layout, size) {
  await openAction(page, "Print");
  const dialog = preview(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: "Layout", exact: true }).selectOption(layout);
  await dialog.getByRole("combobox", { name: "Card Size", exact: true }).selectOption(size);
  await dialog.getByRole("group", { name: "Cards", exact: true }).getByRole("button", { name: "All", exact: true }).click();
  await expect(cardChoice(page, "Opening")).toBeChecked();
  await expect(cardChoice(page, "Later")).toBeChecked();
}

function expectCardOrder(sheets, numbers) {
  expect(sheets.map((sheet) => sheet.map((card) => card.numbers[0]))).toEqual(numbers);
}

async function capturePrint(page, testInfo, { name, mode, size, dimensions, pages }) {
  // Hold the scheduled native print call so the actual prepared job remains
  // in the original page while Chromium or WebKit lays it out as print.
  await page.evaluate(() => {
    const schedule = window.setTimeout;
    const print = window.print;
    window.print = () => {};
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 100 && ["wristband", "playerCards"].includes(document.body.dataset.printMode)) {
        window.setTimeout = schedule;
        window.finishWristbandTestPrint = () => {
          try { callback(...args); }
          finally {
            window.print = print;
            delete window.finishWristbandTestPrint;
          }
        };
        return 0;
      }
      return schedule(callback, delay, ...args);
    };
  });
  await preview(page).getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-print-mode", mode);
  await expect(page.locator("body")).toHaveAttribute("data-wb-print-size", size);
  await page.waitForFunction(() => Boolean(window.finishWristbandTestPrint));
  try {
    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => document.fonts.ready);
    const sheets = page.locator(mode === "wristband" ? "#wristbandPrintCards .wristband-print-sheet" : "#playerCardPrintContent .pc-print-page");
    const cards = await sheets.evaluateAll((sheets) => sheets.map((sheet) => Array.from(sheet.querySelectorAll(".wristband-card"), (card) => {
      const bounds = card.getBoundingClientRect();
      const range = document.createRange();
      const calls = Array.from(card.querySelectorAll(".wristband-cell.filled .cell-play"), (call) => {
        const box = call.getBoundingClientRect();
        const cell = call.closest(".wristband-cell").getBoundingClientRect();
        const left = Math.max(box.left, cell.left);
        const right = Math.min(box.right, cell.right);
        range.selectNodeContents(call);
        const ink = Array.from(range.getClientRects());
        return {
          text: call.textContent.replace(/\s+/g, " ").trim(),
          width: right - left,
          overflow: Math.max(0, ...ink.map((tick) => Math.max(left - tick.left, tick.right - right))),
          font: getComputedStyle(call).fontSize,
        };
      });
      return {
        x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
        numbers: Array.from(card.querySelectorAll(".num-cell"), (cell) => cell.textContent.trim()),
        rules: Array.from(card.querySelectorAll(".pc-print-assignment"), (rule) => rule.textContent.trim()),
        calls,
      };
    })));
    expect(cards).toHaveLength(pages);
    for (const card of cards.flat()) {
      expect(card.width).toBeCloseTo(dimensions[0], 0);
      expect(card.height).toBeCloseTo(dimensions[1], 0);
    }
    if (testInfo.project.name === "chromium-desktop") {
      const pdf = await page.pdf({ path: testInfo.outputPath(`${name}.pdf`), preferCSSPageSize: true, printBackground: true, scale: 1 });
      const raw = pdf.toString("latin1");
      const pageSize = size === "indexCardDirect" ? "432 288" : "612 792";
      expect(raw.match(/\/MediaBox\s*\[[^\]]+\]/g)).toEqual(Array(pages).fill(`/MediaBox [0 0 ${pageSize}]`));
      expect(raw.match(/\/Type\s*\/Page\b/g)).toHaveLength(pages);
    }
    await testInfo.attach(name, { contentType: "application/json", body: JSON.stringify(cards, null, 2) });
    return cards;
  } finally {
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.finishWristbandTestPrint());
    await expect(page.locator("body")).not.toHaveAttribute("data-print-mode", mode);
  }
}

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop wristband on loopback.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  const login = await context.request.post("/auth/login", { data: { username: "coach", password: "local-test" } });
  expect(login.ok()).toBe(true);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  await page.locator('#wristband [data-action="startClassicWristband"][data-arg="2"]').click();
  await page.evaluate(([opening, later, lineCall]) => {
    const first = createEmptyWristbandCardData();
    first[0] = { id: "print-audit-opening", type: "Run", personnel: "11", formation: "Trips", play: opening,
      lineCall: "Alpha", respQ: "Read the first edge", respF: "Lead inside" };
    const second = createEmptyWristbandCardData();
    second[0] = { id: "print-audit-later", type: "Run", personnel: "21", formation: "2 Wing", formTag1: "Under",
      formTag2: "Tight", shift: "Slide", motion: "Orbit", protection: "Diamond", play: later,
      playTag1: "Steady", lineCall, respQ: "Read the later edge", respF: "Hold the outside shoulder" };
    second[2] = { id: "print-audit-later-cue", type: "Pass", play: "Later Cue", lineCall: "Bravo" };
    wristbandCards = [{ id: "print-audit-first", name: "Opening", data: first }, { id: "print-audit-second", name: "Later", data: second }];
    cellCustomizations = {};
    currentCardIndex = 0;
    refreshWristbandCardView();
  }, [firstCall, laterCall, laterLine]);
  await openAction(page, "Display Options");
  const settings = page.getByRole("dialog", { name: "Display Options", exact: true });
  await settings.getByRole("radio", { name: "Full", exact: true }).check();
  for (const name of ["ALL CAPS", "Shorten Formation", "Shorten Formation Tags", /^Join Number to Formation/]) {
    await settings.getByRole("checkbox", { name, exact: typeof name === "string" }).check();
  }
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
});

test("Standard stock reports the actual space needed for the long later-card call", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const data = wristbandCards[1].data;
    for (let index = 0; index < data.length; index++) {
      if (!data[index]) data[index] = { id: `short-print-rep-${index}`, type: "Run", play: `Short Call ${index}`, lineCall: "Quick" };
    }
    refreshWristbandCardView();
  });
  await openPrint(page, "classic-sheet", "standard");
  await expect(canvas(page)).toContainText("OPENING COUNTER");
  await expect(warnings(page)).toContainText("One call cell is clipped on another selected card.");
  await expect(previewCard(page).locator("option")).toHaveText(["Opening", "Later (1 clipped)"]);
  await page.screenshot({ path: testInfo.outputPath("standard-first-preview-later-warning.png"), animations: "disabled", scale: "css" });

  await previewCard(page).selectOption("1");
  await expect(canvas(page)).toContainText("STEADY [HEAVY BOB]");
  await expect(warnings(page)).toContainText("One call cell is clipped on the previewed card.");
  await expect(cardChoice(page, "Opening")).toBeChecked();
  await expect(cardChoice(page, "Later")).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath("standard-later-preview.png"), animations: "disabled", scale: "css" });
  const defaults = await capturePrint(page, testInfo, { name: "standard-default", mode: "wristband", size: "standard", dimensions: [432, 249.6], pages: 1 });
  expectCardOrder(defaults, [["A11", "B11"]]);
  expect(defaults[0][1].calls).toHaveLength(40);
  expect(defaults[0][0].calls[0].text).toContain("OPENING COUNTER");
  expect(defaults[0][0].calls[0].overflow).toBeLessThan(1);
  expect(defaults[0][1].calls[0].text).toContain("STEADY [HEAVY BOB]");
  expect(defaults[0][1].calls[0].overflow).toBeGreaterThan(1);

  await openPrint(page, "classic-sheet", "standard");
  await previewCard(page).selectOption("1");
  await cardChoice(page, "Later").uncheck();
  await expect(previewCard(page)).toBeHidden();
  await expect(canvas(page)).toContainText("OPENING COUNTER");
  await expect(warnings(page)).not.toContainText("clipped");
  await cardChoice(page, "Later").check();
  await expect(previewCard(page)).toHaveValue("0");
  await previewCard(page).selectOption("1");
  await preview(page).locator("#wbPrintFontAdjustSelect").selectOption("-2");
  await expect(previewCard(page)).toHaveValue("1");
  await expect(warnings(page)).toContainText("One call cell is clipped on the previewed card.");
  const smaller = await capturePrint(page, testInfo, { name: "standard-minus-two", mode: "wristband", size: "standard", dimensions: [432, 249.6], pages: 1 });
  expect(smaller[0][1].calls[0].overflow).toBeLessThan(defaults[0][1].calls[0].overflow);
  expect(smaller[0][1].calls[0].overflow).toBeGreaterThan(1);
  expect(smaller[0][1].calls[0].text).toBe(defaults[0][1].calls[0].text);
  expect(smaller[0][1].numbers).toEqual(defaults[0][1].numbers);

  await page.getByRole("tab", { name: /^Later/ }).click();
  await page.locator('#wristbandGrid [data-cell-idx="1"]').press("Enter");
  await page.locator("#cellPopupOverlay").getByRole("button", { name: /Remove Play/ }).press("Enter");
  await page.locator('#wristbandGrid [data-cell-idx="0"]').press("Enter");
  await page.locator("#cellPopupOverlay").getByRole("button", { name: "Merge with next cell", exact: true }).press("Enter");
  await openPrint(page, "classic-sheet", "standard");
  await previewCard(page).selectOption("1");
  await preview(page).locator("#wbPrintFontAdjustSelect").selectOption("0");
  await expect(warnings(page)).not.toContainText("clipped");
  await page.screenshot({ path: testInfo.outputPath("standard-merged-preview.png"), animations: "disabled", scale: "css" });
  const merged = await capturePrint(page, testInfo, { name: "standard-merged-default", mode: "wristband", size: "standard", dimensions: [432, 249.6], pages: 1 });
  expect(merged[0][1].calls[0].overflow).toBeLessThan(1);
  expect(merged[0][1].calls[0].text).toBe(defaults[0][1].calls[0].text);
  expect(merged[0][1].numbers[0]).toBe("B11");
});

test("Preview card selection keeps Classic and Player stock dimensions, order and copies", async ({ page }, testInfo) => {
  await page.evaluate(() => startClassicWristband(3));
  await openPrint(page, "classic-three", "wide");
  await previewCard(page).selectOption("1");
  await expect(canvas(page)).toContainText("COUNTER FIVE");
  await expect(canvas(page).locator(".wb-columns-3 .num-cell")).toHaveCount(60);
  const wide = await capturePrint(page, testInfo, { name: "classic-wide-copies", mode: "wristband", size: "wide", dimensions: [633.6, 249.6], pages: 2 });
  expectCardOrder(wide, [["A11", "A11", "A11"], ["B11", "B11", "B11"]]);

  await openPrint(page, "classic-one", "indexCardDirect");
  await previewCard(page).selectOption("1");
  const direct = await capturePrint(page, testInfo, { name: "classic-index-direct", mode: "wristband", size: "indexCardDirect", dimensions: [576, 384], pages: 2 });
  expectCardOrder(direct, [["A11"], ["B11"]]);

  await openAction(page, /^Switch Format\b/);
  await expect(page.locator("#wristbandGrid")).toHaveClass(/pc-grid-active/);
  await openPrint(page, "player-three", "standard");
  await previewCard(page).selectOption("1");
  const positions = preview(page).getByRole("group", { name: "Positions", exact: true });
  await positions.getByRole("button", { name: "Clear", exact: true }).click();
  await positions.getByRole("checkbox", { name: "Q", exact: true }).check();
  await expect(canvas(page)).toContainText("Read the later edge");
  const player = await capturePrint(page, testInfo, { name: "player-standard-copies", mode: "playerCards", size: "standard", dimensions: [432, 249.6], pages: 2 });
  expectCardOrder(player, [["A11", "A11", "A11"], ["B11", "B11", "B11"]]);
  expect(player.map((cards) => cards.map((card) => card.rules[0]))).toEqual([
    Array(3).fill("Read the first edge"), Array(3).fill("Read the later edge"),
  ]);

  await openPrint(page, "player-all", "flag");
  await previewCard(page).selectOption("1");
  await positions.getByRole("button", { name: "Clear", exact: true }).click();
  await positions.getByRole("checkbox", { name: "F", exact: true }).check();
  await positions.getByRole("checkbox", { name: "Q", exact: true }).check();
  const flag = await capturePrint(page, testInfo, { name: "player-flag-positions", mode: "playerCards", size: "flag", dimensions: [422.4, 201.6], pages: 2 });
  expectCardOrder(flag, [["A11", "A11"], ["B11", "B11"]]);
  expect(flag.map((cards) => cards.map((card) => card.rules[0]))).toEqual([
    ["Read the first edge", "Lead inside"], ["Read the later edge", "Hold the outside shoulder"],
  ]);
});
