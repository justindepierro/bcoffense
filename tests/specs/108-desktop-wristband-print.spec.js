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
          x: cell.x,
          y: cell.y,
          height: cell.height,
          width: right - left,
          overflow: Math.max(0, ...ink.map((tick) => Math.max(left - tick.left, tick.right - right))),
          overflowY: Math.max(0, ...ink.map((tick) => Math.max(cell.top - tick.top, tick.bottom - cell.bottom))),
          font: getComputedStyle(call).fontSize,
          wrapped: call.classList.contains("wb-print-wrap-call"),
        };
      });
      return {
        x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
        rowRules: card.querySelector(".wristband-grid")?.style.getPropertyValue("--wb-print-classic-rows"),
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

test("Full Classic Standard stock wraps a long call at Default text size without taking a slot", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const data = wristbandCards[1].data;
    for (let index = 0; index < data.length; index++) {
      if (!data[index]) data[index] = { id: `short-print-rep-${index}`, type: "Run", play: `Short Call ${index}`, lineCall: "Quick" };
    }
    refreshWristbandCardView();
  });
  await openPrint(page, "classic-sheet", "standard");
  await expect(canvas(page)).toContainText("OPENING COUNTER");
  await expect(warnings(page)).not.toContainText("clipped");
  await expect(previewCard(page).locator("option")).toHaveText(["Opening", "Later"]);
  await expect(canvas(page).locator(".wb-print-wrap-call")).toHaveCount(0);

  await previewCard(page).selectOption("1");
  await expect(canvas(page)).toContainText("STEADY [HEAVY BOB]");
  await expect(warnings(page)).not.toContainText("clipped");
  await expect(canvas(page).locator(".wb-print-wrap-call")).toHaveCount(1);
  const previewCalls = await canvas(page).locator(".wristband-cell.filled .cell-play").evaluateAll(
    (cells) => cells.map((cell) => cell.textContent.replace(/\s+/g, " ").trim()),
  );
  const previewNumbers = await canvas(page).locator(".num-cell").allTextContents();
  const previewRowRules = await canvas(page).locator(".wristband-grid").evaluate(
    (grid) => grid.style.getPropertyValue("--wb-print-classic-rows"),
  );
  await expect(cardChoice(page, "Opening")).toBeChecked();
  await expect(cardChoice(page, "Later")).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath("standard-later-preview.png"), animations: "disabled", scale: "css" });
  const defaults = await capturePrint(page, testInfo, { name: "standard-default", mode: "wristband", size: "standard", dimensions: [432, 249.6], pages: 1 });
  expectCardOrder(defaults, [["A11", "B11"]]);
  const later = defaults[0][1];
  expect(later.calls).toHaveLength(40);
  expect(defaults[0][0].calls[0].text).toContain("OPENING COUNTER");
  expect(defaults[0][0].calls[0].overflow).toBeLessThan(1);
  expect(later.calls[0].text).toBe("🍑 2WNG TGHT SLIDE ORBIT DIAMOND COUNTER FIVE STEADY [HEAVY BOB]");
  expect(later.calls.map((call) => call.text)).toEqual(previewCalls);
  expect(later.numbers).toEqual(previewNumbers);
  expect(later.numbers).toEqual(Array.from({ length: 40 }, (_, index) => `B${index + 11}`));
  expect(later.calls.filter((call) => call.wrapped)).toHaveLength(1);
  expect(later.calls[0].wrapped).toBe(true);
  expect(later.calls[0].height).toBeGreaterThan(later.calls[2].height);
  expect(parseFloat(later.calls[0].font)).toBeCloseTo(6.2 * 96 / 72, 2);
  expect(Math.max(...later.calls.map((call) => Math.max(call.overflow, call.overflowY)))).toBeLessThan(1);
  expect(later.rowRules).toBe(previewRowRules);
});

test("Standard preview keeps explicit warnings for a call that still cannot fit", async ({ page }, testInfo) => {
  const unbrokenCall = "W".repeat(90);
  await page.evaluate((name) => {
    wristbandCards[1].data[1] = { id: "print-audit-unfit", type: "Run", play: name };
    refreshWristbandCardView();
  }, unbrokenCall);
  await openPrint(page, "classic-sheet", "standard");
  await expect(warnings(page)).toContainText("One call cell is clipped on another selected card.");
  await expect(previewCard(page).locator("option")).toHaveText(["Opening", "Later (1 clipped)"]);
  await cardChoice(page, "Later").uncheck();
  await expect(previewCard(page)).toBeHidden();
  await expect(warnings(page)).not.toContainText("clipped");
  await cardChoice(page, "Later").check();
  await previewCard(page).selectOption("1");
  await expect(warnings(page)).toContainText("One call cell is clipped on the previewed card.");
  await expect(canvas(page)).toContainText(unbrokenCall);
  await expect(canvas(page).locator(".wb-print-wrap-call")).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("standard-unfit-preview-warning.png"), animations: "disabled", scale: "css" });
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

test("Full-sheet preview preserves stock, choices and the previous page rule", async ({ page }, info) => {
  await page.evaluate(() => setupPrintPageStyle("@page { size: legal; }"));
  await openPrint(page, "classic-one", "indexCardDirect");
  const viewer = page.locator("#scriptPrintPreviewOverlay");
  await page.locator("#wbPreviewSheetsBtn").click();
  await expect(viewer).toContainText("6 × 4 in · 2 pages");
  const paper = viewer.locator("iframe").contentFrame();
  await expect(paper.locator(".wristband-print-sheet")).toHaveCount(2);
  await expect(paper.locator(".wristband-card").first()).toHaveCSS("width", "576px");
  await expect(paper.locator(".wristband-card").first()).toHaveCSS("height", "384px");
  await expect(paper.locator(".wristband-card").last()).toContainText("COUNTER FIVE");
  await expect(page.locator("body")).not.toHaveAttribute("data-print-mode", /.+/);
  expect(await paper.locator(".wristband-grid").first().evaluate((grid) => grid.scrollHeight - grid.clientHeight)).toBeLessThan(2);
  await expect(viewer.getByLabel("Jump to page").locator("option").nth(2)).toContainText("Later");
  await viewer.getByLabel("Preview zoom").selectOption("page");
  await viewer.getByLabel("Jump to page").selectOption("1");
  expect(await viewer.locator(".print-preview-content").evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath("direct-card-preview.png") });
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(preview(page)).toBeVisible();
  await expect(cardChoice(page, "Later")).toBeChecked();
  await page.locator("#wbPreviewSheetsBtn").click();
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.paperRule = document.getElementById("appPrintStyle").textContent;
      window.dispatchEvent(new Event("beforeprint"));
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await viewer.locator("#ppPrintBtn").press("Control+p");
  await expect(page.locator("body")).toHaveAttribute("data-paper-rule", /6in 4in/);
  expect(await page.locator("#appPrintStyle").textContent()).toBe("@page { size: legal; }");
  await expect(page.locator("body")).not.toHaveAttribute("data-print-mode", /.+/);
});
