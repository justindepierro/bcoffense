// @ts-check
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test("desktop Game Plan print keeps filtered calls and starts each bucket on its own page", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local Chromium PDF renderer.");
  await page.addInitScript(() => { window.print = () => { window.dispatchEvent(new Event("beforeprint")); }; });
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    _gpUpdateBoard((board) => {
      board.sheetTitle = "Desktop print fixture";
      board.customBoxes = [
        { id: "opening", label: "Opening calls" },
        { id: "red-zone", label: "Red zone calls" },
        { id: "finish", label: "Finish calls" },
      ];
      board.boxOrder = ["red-zone", "opening", "finish"];
      board.assignments = {
        opening: [{ id: "qa-open", personnel: "11", formation: "Bunch", play: "Opening Sweep" }],
        "red-zone": [
          { id: "qa-other-personnel", personnel: "12", play: "Exclude This Personnel" },
          { id: "qa-long", personnel: "11", formation: "Trips", play: `Counter ${"with protection and an extended motion adjustment ".repeat(6)}FINALLONGTAG` },
        ],
        finish: [{ id: "qa-finish", personnel: "11", play: "Finishing Power" }],
      };
    });
    setupPrintPageStyle("@page { size: tabloid portrait; }");
    renderGamePlan();
  });

  const options = page.getByRole("dialog", { name: "Print Game Plan Board" });
  const frame = page.locator("iframe.isolated-print-frame");
  const getPaper = async ({ paperSize, orientation, columns, bucketPerPage }) => {
    await page.locator("#gameplan .page-actions-open-btn").click();
    await page.locator("#pageActionsSheet").getByRole("button", { name: /^Print/ }).click();
    await options.getByLabel("Paper", { exact: true }).selectOption(paperSize);
    await options.getByLabel("Orientation", { exact: true }).selectOption(orientation);
    await options.getByLabel("Columns", { exact: true }).selectOption(columns);
    await options.getByLabel("Personnel", { exact: true }).selectOption("11");
    await options.getByLabel("One bucket per page").setChecked(bucketPerPage);
    await options.getByRole("button", { name: "Print", exact: true }).click();
    await expect(frame).toHaveCount(1);
    const source = await frame.getAttribute("srcdoc");
    if (!source) throw new Error("Missing the Game Plan print document");
    const paper = await page.context().newPage();
    await paper.setContent(source);
    await paper.emulateMedia({ media: "print" });
    return paper;
  };

  for (const job of [
    { paperSize: "legal", orientation: "landscape", columns: "3", bucketPerPage: true, mediaBox: /\/MediaBox\s*\[0 0 1008 612\]/ },
    { paperSize: "legal", orientation: "landscape", columns: "3", bucketPerPage: false, mediaBox: /\/MediaBox\s*\[0 0 1008 612\]/ },
    { paperSize: "tabloid", orientation: "portrait", columns: "4", bucketPerPage: false, mediaBox: /\/MediaBox\s*\[0 0 792 1224\]/ },
    { paperSize: "tabloid", orientation: "landscape", columns: "5", bucketPerPage: false, mediaBox: /\/MediaBox\s*\[0 0 1224 792\]/ },
  ]) {
    const paper = await getPaper(job);
    try {
      const board = paper.locator(".gp-print-root");
      await expect(board.locator(".gp-print-box-label")).toHaveText(["Red zone calls", "Opening calls", "Finish calls"]);
      await expect(board.locator(".gp-print-play")).toHaveCount(3);
      await expect(board).not.toContainText("Exclude This Personnel");
      const call = board.locator(".gp-print-play").first();
      await expect(call).toContainText("FINALLONGTAG");
      await expect(call).toHaveCSS("white-space", "normal");
      expect(await call.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect(paper.locator(".app-header, .skip-link")).toHaveCount(0);
      await expect(board.locator(".gp-print-column-table col")).toHaveCount(job.bucketPerPage ? 0 : Number(job.columns));
      const pdf = (await paper.pdf({ preferCSSPageSize: true })).toString("latin1");
      expect(pdf).toMatch(job.mediaBox);
      expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(job.bucketPerPage ? 3 : 1);
    } finally {
      await paper.close();
    }
    await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
    await expect(frame).toHaveCount(0);
    await expect(page.locator("#gameplan .page-actions-open-btn")).toBeFocused();
  }
  expect(await page.locator("#appPrintStyle").textContent()).toBe("@page { size: tabloid portrait; }");
});

test("desktop Game Plan fit wraps sparse calls and offers readable pages for a dense board", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local Chromium PDF renderer.");
  await page.addInitScript(() => { window.print = () => { window.dispatchEvent(new Event("beforeprint")); }; });
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");

  const openPrint = async () => {
    await page.locator("#gameplan .page-actions-open-btn").click();
    await page.locator("#pageActionsSheet").getByRole("button", { name: /^Print/ }).click();
  };
  const options = page.getByRole("dialog", { name: "Print Game Plan Board" });
  const confirm = page.getByRole("dialog", { name: "Game Plan needs more room" });
  const frame = page.locator("iframe.isolated-print-frame");
  const print = options.getByRole("button", { name: "Print", exact: true });

  for (const dense of [false, true]) {
    const { labels, playCount } = await page.evaluate((denseBoard) => {
      const boxes = Array.from({ length: denseBoard ? 12 : 8 }, (_, index) => ({
        id: `fit-box-${index}`,
        label: `Bucket ${index + 1}`,
      }));
      const assignments = Object.fromEntries(boxes.map((box, boxIndex) => [
        box.id,
        Array.from({ length: denseBoard ? (boxIndex === 0 ? 10 : 4) : 2 }, (_, index) => {
          const id = `fit-${boxIndex}-${index}`;
          const details = denseBoard || (boxIndex === 0 && index === 0)
            ? `Counter from Trips with late protection, jet motion, a switch release, and a final alert ALERT-${id}`
            : "Power";
          return { id, personnel: "11", formation: "Trips", play: `${id} ${details}` };
        }),
      ]));
      assignments[boxes[0].id].push({ id: "outside-filter", personnel: "12", play: "Outside print selection" });
      _gpUpdateBoard((board) => {
        board.customBoxes = boxes;
        board.boxOrder = boxes.map((box) => box.id);
        board.assignments = assignments;
      });
      renderGamePlan();
      return { labels: boxes.map((box) => box.label), playCount: denseBoard ? 54 : 16 };
    }, dense);

    await openPrint();
    const columns = dense ? "5" : "2";
    await options.getByLabel("Columns", { exact: true }).selectOption(columns);
    await options.getByLabel("Personnel", { exact: true }).selectOption("11");
    await options.getByLabel("Fit the board on one page").check();
    await print.click();
    if (dense) {
      await expect(confirm).toBeVisible();
      await expect(frame).toHaveCount(0);
      await confirm.getByRole("button", { name: "Back to settings" }).click();
      await expect(options.getByLabel("Fit the board on one page")).toBeChecked();
      await expect(options.getByLabel("Columns", { exact: true })).toHaveValue(columns);
      await expect(options.getByLabel("Personnel", { exact: true })).toHaveValue("11");
      await print.click();
      await confirm.getByRole("button", { name: "Print readable pages" }).click();
    }

    await expect(frame).toHaveCount(1);
    const source = await frame.getAttribute("srcdoc");
    if (!source) throw new Error("Missing the Game Plan print document");
    const paper = await page.context().newPage();
    try {
      await paper.setViewportSize({ width: dense ? 739 : 758, height: dense ? 965 : 1002 });
      await paper.setContent(source);
      await paper.emulateMedia({ media: "print" });
      await expect(paper.locator(".gp-print-box-label")).toHaveText(labels);
      const calls = paper.locator(".gp-print-play");
      await expect(calls).toHaveCount(playCount);
      await expect(calls.first()).toContainText("ALERT-fit-0-0");
      await expect(paper.locator(".gp-print-root")).not.toContainText("Outside print selection");
      await expect(paper.locator(".gp-print-one-page")).toHaveCount(dense ? 0 : 1);
      await expect(paper.locator(".gp-print-column-table col")).toHaveCount(dense ? 5 : 0);
      expect(await paper.locator(".gp-print-box, .gp-print-play").evaluateAll((elements) =>
        elements.every((element) => element.scrollWidth <= element.clientWidth + 1 &&
          element.scrollHeight <= element.clientHeight + 1))).toBe(true);
      const pdf = (await paper.pdf({ preferCSSPageSize: true })).toString("latin1");
      const pageCount = (pdf.match(/\/Type\s*\/Page\b/g) || []).length;
      expect(pdf).toMatch(/\/MediaBox\s*\[0 0 612 792\]/);
      if (dense) expect(pageCount).toBeGreaterThan(1);
      else expect(pageCount).toBe(1);
    } finally {
      await paper.close();
    }
    await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
    await expect(frame).toHaveCount(0);
  }

  await openPrint();
  await expect(options.getByLabel("Fit the board on one page")).toBeChecked();
  await expect(options.getByLabel("Columns", { exact: true })).toHaveValue("5");
  await expect(options.getByLabel("Personnel", { exact: true })).toHaveValue("11");
});

test("desktop Game Plan Index Cards print both faces in order and return to the builder", async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local Chromium PDF renderer.");
  await page.addInitScript(() => { window.print = () => { window.dispatchEvent(new Event("beforeprint")); }; });
  await login(page, { role: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    _gpUpdateBoard((board) => {
      board.assignments = {
        front: [{ id: "front", play: "Front alert" }],
        back: [{ id: "back", play: "Back alert" }],
      };
      board.indexCards = ["Alpha", "Beta"].map((name) => ({
        ..._gpNewIndexCard(name),
        front: [{ id: "front", label: "Opening", sourceBoxId: "front" }],
        back: [{ id: "back", label: "Adjustments", sourceBoxId: "back" }],
      }));
    });
    setupPrintPageStyle("@page { size: letter portrait; }");
  });

  await page.locator("#gameplan .page-actions-open-btn").click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: /^Index Cards/ }).click();
  const builder = page.getByRole("dialog", { name: "4×6 Game Day Index Cards" });
  const print = builder.getByRole("button", { name: /Print front/ });
  await print.click();
  const frame = page.locator("iframe.isolated-print-frame");
  await expect(frame).toHaveCount(1);
  const source = await frame.getAttribute("srcdoc");
  if (!source) throw new Error("Missing the Game Plan Index Cards print document");
  const paper = await page.context().newPage();
  try {
    await paper.setContent(source);
    await paper.emulateMedia({ media: "print" });
    await expect(paper.locator(".gp-index-card-head")).toHaveText(["AlphaFront", "AlphaBack", "BetaFront", "BetaBack"]);
    await expect(paper.locator(".gp-index-bucket header")).toHaveText(["Opening", "Adjustments", "Opening", "Adjustments"]);
    await expect(paper.locator(".gp-index-bucket header").first()).toBeVisible();
    const pdf = (await paper.pdf({ preferCSSPageSize: true })).toString("latin1");
    expect(pdf).toMatch(/\/MediaBox\s*\[0 0 288 432\]/);
    expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(4);
  } finally {
    await paper.close();
  }
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(print).toBeFocused();
  expect(await page.locator("#appPrintStyle").textContent()).toBe("@page { size: letter portrait; }");
});

async function openWithReturnTrigger(page, triggerId, openExpression) {
  await page.evaluate(({ id, expression }) => {
    let trigger = document.getElementById(id);
    if (!trigger) {
      trigger = document.createElement("button");
      trigger.id = id;
      trigger.type = "button";
      trigger.textContent = "Modal return target";
      document.body.appendChild(trigger);
    }
    trigger.focus();
    // This deliberately exercises the public Game Plan opener with a real
    // focused trigger; the dialog itself is still entirely production DOM.
    if (expression === "index") openGamePlanIndexCards();
    else void openGamePlanPrintModal();
  }, { id: triggerId, expression: openExpression });
}

async function readLayerState(page, overlayId, scrollSelector, targetSelector) {
  return page.evaluate(({ overlayId: id, scrollSelector: scrollQuery, targetSelector: targetQuery }) => {
    const overlay = document.getElementById(id);
    const scroll = overlay?.querySelector(scrollQuery);
    const target = overlay?.querySelector(targetQuery);
    const overlayStyle = overlay ? getComputedStyle(overlay) : null;
    const scrollStyle = scroll ? getComputedStyle(scroll) : null;
    const targetRect = target?.getBoundingClientRect();
    const overlayRect = overlay?.getBoundingClientRect();
    return {
      layerOpen: overlay?.dataset.layerOpen || "",
      scrollOwner: document.body.dataset.scrollOwner || "",
      activeId: document.activeElement?.id || "",
      overlayHeight: overlayRect?.height || 0,
      visualHeight: window.visualViewport?.height || window.innerHeight,
      overlayOverflow: overlayStyle?.overflowY || "",
      scrollOverflow: scrollStyle?.overflowY || "",
      scrollClientHeight: scroll?.clientHeight || 0,
      scrollHeight: scroll?.scrollHeight || 0,
      targetWidth: targetRect?.width || 0,
      targetHeight: targetRect?.height || 0,
    };
  }, { overlayId, scrollSelector, targetSelector });
}

test.describe("Game Plan index and print modal layers", () => {
  test("use a safe viewport, one scroll owner, managed Escape, and return focus on iPad", async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "ipad-landscape",
      "This modal geometry check requires the touch-enabled iPad landscape project.",
    );

    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await page.waitForFunction(() =>
      Boolean(window.openGamePlanIndexCards && window.openGamePlanPrintModal),
    );

    await openWithReturnTrigger(page, "gpIndexCardsReturnTarget", "index");
    const indexOverlay = page.locator("#gpIndexCardBuilder");
    await expect(indexOverlay).toBeVisible();
    await expect(indexOverlay.locator(".gp-index-close")).toBeFocused();
    const indexState = await readLayerState(
      page,
      "gpIndexCardBuilder",
      ".gp-index-scroll",
      ".gp-index-close",
    );
    expect(indexState.layerOpen).toBe("true");
    expect(indexState.scrollOwner).toBe("layer");
    expect(indexState.overlayOverflow).toBe("hidden");
    expect(indexState.scrollOverflow).toBe("auto");
    expect(indexState.overlayHeight).toBeLessThanOrEqual(indexState.visualHeight + 1);
    expect(indexState.targetWidth).toBeGreaterThanOrEqual(44);
    expect(indexState.targetHeight).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(indexOverlay).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("gpIndexCardsReturnTarget");

    await openWithReturnTrigger(page, "gpPrintReturnTarget", "print");
    const printOverlay = page.locator("#gpPrintModalOverlay");
    await expect(printOverlay).toBeVisible();
    await expect(printOverlay.locator("#gpPrintClose")).toBeFocused();
    const printState = await readLayerState(
      page,
      "gpPrintModalOverlay",
      ".gp-print-modal-body",
      "#gpPrintClose",
    );
    expect(printState.layerOpen).toBe("true");
    expect(printState.scrollOwner).toBe("layer");
    expect(printState.overlayOverflow).toBe("hidden");
    expect(printState.scrollOverflow).toBe("auto");
    expect(printState.scrollHeight).toBeGreaterThan(printState.scrollClientHeight);
    expect(printState.overlayHeight).toBeLessThanOrEqual(printState.visualHeight + 1);
    expect(printState.targetWidth).toBeGreaterThanOrEqual(44);
    expect(printState.targetHeight).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(printOverlay).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("gpPrintReturnTarget");
  });
});
