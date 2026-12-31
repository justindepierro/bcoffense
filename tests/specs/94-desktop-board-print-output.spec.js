const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6500 });

const frontTag = "FRONTCALLEND";
const backTag = "BACKCALLEND";
const indexFaces = ["AlphaFront", "AlphaBack", "BetaFront", "BetaBack"];
const indexPaperHint = "Choose 4 × 6 in paper, portrait orientation, and 100% scale in the system print dialog.";
const boardPaperHint = "Match the paper size and orientation in the system print dialog.";

test.beforeEach(async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium", "webkit"].includes(browserName),
    "Uses an isolated local coach workspace.");
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(test.info().project.name), "Desktop output check.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ status: 200, body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(() => {
    window.boardAuditPrintJobs = [];
    window.boardAuditFrameJobs = [];
    window.print = () => {
      const printDocument = document.documentElement.cloneNode(true);
      printDocument.querySelectorAll("script, link[rel='manifest']").forEach((element) => element.remove());
      const base = document.createElement("base");
      base.href = location.origin;
      printDocument.querySelector("head").prepend(base);
      window.boardAuditPrintJobs.push(`<!doctype html>${printDocument.outerHTML}`);
      if (!window.boardAuditRefusePrint) window.dispatchEvent(new Event("beforeprint"));
    };
    new MutationObserver((entries) => {
      for (const entry of entries) {
        for (const frame of entry.addedNodes) {
          if (!frame.matches?.("iframe.isolated-print-frame")) continue;
          frame.addEventListener("load", () => {
            frame.contentWindow.print = () => {
              window.boardAuditFrameJobs.push(frame.srcdoc);
              if (window.boardAuditRefusePrint) {
                window.boardAuditRefusedFrame = true;
              } else {
                const printEvents = window.boardAuditParentPrintEvents ? window : frame.contentWindow;
                printEvents.dispatchEvent(new Event("beforeprint"));
              }
              frame.dataset.auditOpened = "true";
            };
          }, { once: true });
        }
      }
    }).observe(document.body, { childList: true });
  });
});

function actions(page, tab) {
  return page.locator(`#${tab} .page-actions-open-btn:visible`).first();
}

async function openAction(page, tab, name) {
  await actions(page, tab).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: true }).press("Enter", { timeout: 5000 });
}

async function seedCallSheet(page) {
  await goToTab(page, "callsheet");
  await page.evaluate(({ frontTag, backTag }) => {
    const front = { id: "board-audit-front", type: "Pass", formation: "Trips", personnel: "11",
      play: `Counter with late protection, jet motion, a switch release, and a final option ${frontTag}` };
    const back = { id: "board-audit-back", type: "Run", formation: "Ace", personnel: "12",
      play: `Sweep with a handoff change and right edge alert ${backTag}` };
    const bottom = { id: "board-audit-extra", type: "Pass", personnel: "11", play: "Extra Install" };
    callSheet["2nd-medium"].left = [front];
    callSheet.openers.right = [back];
    callSheet["3rd-medium"].left = [bottom];
    const bucket = (id, label, categoryId, hash) => ({ id, label, categoryId, hash, printColumn: "left" });
    callSheetSettings.indexCards = [
      { ..._csNewCard("Alpha"), front: [bucket("alpha-front", "Alpha call", "2nd-medium", "left")],
        back: [bucket("alpha-back", "Alpha alert", "openers", "right")] },
      { ..._csNewCard("Beta"), front: [bucket("beta-front", "Beta call", "3rd-medium", "left")],
        back: [bucket("beta-back", "Beta alert", "2nd-medium", "left")] },
    ];
    _csIndexCardId = callSheetSettings.indexCards[0].id;
    renderCallSheet();
  }, { frontTag, backTag });
}

async function expectJobCount(page, count) {
  await expect.poll(() => page.evaluate(() => window.boardAuditPrintJobs.length)).toBe(count);
}

async function expectFrameJobCount(page, count) {
  await expect.poll(() => page.evaluate(() => window.boardAuditFrameJobs.length)).toBe(count);
}

async function paperDocument(page, source) {
  const paper = await page.context().newPage();
  await paper.setContent(source, { waitUntil: "load" });
  await paper.emulateMedia({ media: "print" });
  return paper;
}

async function savePdf(paper, testInfo, filename, mediaBox, pageCount) {
  if (testInfo.project.name !== "chromium-desktop") return;
  const bytes = await paper.pdf({ path: testInfo.outputPath(filename), preferCSSPageSize: true, printBackground: true });
  const raw = bytes.toString("latin1");
  expect(raw.match(/\/MediaBox\s*\[[^\]]+\]/g)).toEqual(Array(pageCount).fill(mediaBox));
  expect(raw.match(/\/Type\s*\/Page\b/g)).toHaveLength(pageCount);
}

test("Actions keeps a quick keyboard selection while the menu opens", async ({ page }) => {
  await seedCallSheet(page);
  const selected = await page.evaluate(async () => {
    openPageActions();
    const print = [...document.querySelectorAll("#pageActionsSheet button")]
      .find((button) => button.textContent.trim() === "Print");
    print.focus();
    await new Promise(requestAnimationFrame);
    return document.activeElement === print;
  });
  expect(selected).toBe(true);
});

test("Call Sheet options and preview agree with the printed job and return focus", async ({ page }, testInfo) => {
  await seedCallSheet(page);
  const screenTitle = await page.title();
  const setup = page.getByRole("dialog", { name: "Print Call Sheet" });
  const preview = page.getByRole("dialog", { name: "Call Sheet Print Preview" });

  await openAction(page, "callsheet", "Print");
  await expect(setup.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(setup).toBeHidden();
  await expect(actions(page, "callsheet")).toBeFocused();
  await expectJobCount(page, 0);

  await openAction(page, "callsheet", "Print");
  for (const [label, value] of [
    ["Paper", "legal"], ["Orientation", "landscape"], ["Pages", "all"],
    ["Columns", "3"], ["Margin", "wide"], ["Call layout", "wrap"],
  ]) {
    const field = setup.getByRole("combobox", { name: label, exact: true });
    await expect(field).toBeVisible({ timeout: 5000 });
    await field.selectOption(value);
  }
  await setup.getByRole("button", { name: "Preview", exact: true }).press("Enter");
  await expect(preview.getByRole("button", { name: "Back", exact: true })).toBeFocused();
  await expect(preview.locator(".cs-print-preview-meta")).toContainText("Front + Back + Personnel, in order");
  await expect(preview.locator(".cs-print-page")).toHaveCount(3);
  await expect(preview.locator(".cs-fit-report")).toContainText(/front \d+% · back \d+% · personnel \d+%/);
  await expect(preview.locator(".cs-fitted")).toHaveCount(3);
  await expect(preview.locator('[data-cs-print-page="front"]')).toContainText(frontTag);
  await expect(preview.locator('[data-cs-print-page="back"]')).toContainText(backTag);
  await page.screenshot({ path: testInfo.outputPath("call-sheet-print-preview.png"), scale: "css" });
  await preview.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await expect(preview).toBeHidden();
  await expect(actions(page, "callsheet")).toBeFocused();
  await expectJobCount(page, 0);

  await openAction(page, "callsheet", "Print");
  await expect(setup.getByLabel("Margin", { exact: true })).toHaveValue("wide");
  await expect(setup.getByLabel("Call layout", { exact: true })).toHaveValue("wrap");
  await setup.getByRole("button", { name: "Preview", exact: true }).press("Enter");
  await expect(preview.locator(".cs-fitted")).toHaveCount(3);
  await expect.poll(() => preview.locator(".cs-fitted").evaluateAll((sheets) =>
    sheets.every((sheet, i) => {
      const bounds = sheet.getBoundingClientRect();
      const content = sheet.querySelector(".cs-fit-content").getBoundingClientRect();
      return Math.abs(bounds.width / bounds.height - 14 / 8.5) < 0.01 &&
        content.bottom <= bounds.bottom && content.right <= bounds.right &&
        (!i || bounds.top > sheets[i - 1].getBoundingClientRect().bottom);
    }))).toBe(true);
  const previewScales = await preview.locator(".cs-fitted").evaluateAll((items) => items.map((el) => el.dataset.fitPercent));
  await preview.getByRole("button", { name: "Print this job" }).press("Enter");
  await expectJobCount(page, 1);
  await expect(page.locator("body")).toHaveAttribute("data-print-mode", "callsheet");
  expect(await page.locator("#appPrintStyle").textContent()).toContain("@page { size: legal landscape; margin: 0.28in; }");
  const paper = await paperDocument(page, await page.evaluate(() => window.boardAuditPrintJobs[0]));
  try {
    await expect(paper.locator("#callSheetPrint")).toHaveCSS("position", "static");
    await expect(paper.locator("#mainApp")).toBeHidden();
    const layouts = paper.locator("#callSheetPrintContent .cs-print-page");
    expect(await layouts.evaluateAll((pages) => pages.map((item) => item.dataset.csPrintPage))).toEqual(["front", "back", "personnel"]);
    expect(await layouts.evaluateAll((items) => items.map((el) => el.dataset.fitPercent))).toEqual(previewScales);
    await expect(layouts.first().locator(".print-column")).toHaveCount(3);
    const longCall = layouts.first().locator(".print-play").filter({ hasText: frontTag });
    await expect(longCall).toHaveCSS("white-space", "normal");
    expect(await longCall.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(layouts.last()).toContainText("Personnel Call Sheet");
    await savePdf(paper, testInfo, "call-sheet-legal-landscape-wide.pdf", "/MediaBox [0 0 1008 612]", 3);
  } finally {
    await paper.close();
  }

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("#callSheetPrint")).toBeHidden();
  await expect(page.locator("body")).not.toHaveAttribute("data-print-mode", "callsheet");
  await expect(page).toHaveTitle(screenTitle);
  await expect(actions(page, "callsheet")).toBeFocused();
});

test("Smart Fit assigns the next category to the column with the most room", async ({ page }) => {
  await seedCallSheet(page);
  const result = await page.evaluate(() => {
    const sheet = document.createElement("section");
    sheet.className = "cs-fit-measure";
    sheet.innerHTML = renderCallSheetPrintPage("front", {
      columns: 3, orientClass: "print-portrait", colsClass: "print-cs-cols-3",
      printOptions: getCallSheetDisplayOptions(), printJob: { columns: 3 },
    });
    document.body.appendChild(sheet);
    try {
      const columns = [...sheet.querySelectorAll(".print-column")];
      const cards = [...sheet.querySelectorAll(".print-category")];
      const heights = [300, 280, 265, 100, 90, 50, 25];
      cards.forEach((card, i) => {
        if (i >= heights.length) card.remove();
        else card.style.height = heights[i] + "px";
      });
      const pack = _csPrintColumnPacker(sheet, 900);
      return [1, 2].map(() => {
        pack();
        return columns.map((column) => [...column.children].map((item) => cards.indexOf(item)));
      });
    } finally {
      sheet.remove();
    }
  });
  // The last card returns to the initially tallest column after the
  // second and third columns take the 90px and 100px categories.
  const layout = [[0, 5, 6], [1, 4], [2, 3]];
  expect(result).toEqual([layout, layout]);
});

test("Smart Fit uses two partial columns before shrinking and reunites rows on a taller trial", async ({ page }) => {
  await seedCallSheet(page);
  const layouts = await page.evaluate(() => {
    const root = document.createElement("div");
    root.className = "cs-fit-measure";
    root.style.width = "800px";
    root.innerHTML = renderCallSheetPrintPage("front", {
      columns: 2, orientClass: "print-portrait", colsClass: "print-cs-cols-2",
      printOptions: getCallSheetDisplayOptions(), printJob: { columns: 2 },
    });
    document.body.appendChild(root);
    try {
      const cards = [...root.querySelectorAll(".print-category")];
      cards.slice(3).forEach((card) => card.remove());
      cards[0].style.height = "270px";
      cards[1].style.height = "260px";
      const rows = cards[2].querySelector(".print-plays-grid");
      rows.style.setProperty("--cs-hash-row-count", 8);
      for (const hash of rows.children) {
        hash.innerHTML = Array.from({ length: 8 }, (_, i) =>
          `<div class="print-play" style="height:24px">${i}</div>`).join("");
      }
      const pack = _csPrintColumnPacker(root, 450);
      return [450, 800, 450].map((height) => {
        if (!pack(height)) throw new Error("Expected enough total space");
        return [...root.querySelectorAll(".print-column")].map((column) =>
          [...column.querySelectorAll(".print-category")].slice(1).map((card) =>
            [...card.querySelectorAll(".print-hash-column")].map((hash) => hash.textContent)));
      });
    } finally {
      root.remove();
    }
  });
  expect(layouts[0]).toEqual([[["0123", "0123"]], [["4567", "4567"]]]);
  expect(layouts[1]).toEqual([[], [["01234567", "01234567"]]]);
  expect(layouts[2]).toEqual(layouts[0]);
});

test("Smart Fit keeps scripted order, dividers, blanks and notes across paper sizes without writing the sheet", async ({ page }) => {
  await seedCallSheet(page);
  const result = await page.evaluate(() => {
    callSheetSettings.categoryColumnModes = { openers: "single" };
    csNotes.openers = "NOTEONCE";
    const rows = Array.from({ length: 18 }, (_, i) => [
      { _divider: true, label: "BLOCK" + i },
      { _blank: true },
      { play: "ROW" + (100 + i) + " " + "LONGCALL".repeat(i % 3 ? 3 : 18), type: "Pass",
        cellPreShift: "Hag", cellBold: true, cellFontSize: "13px" },
    ]).flat();
    callSheet.openers = { left: rows.slice(0, 27), right: rows.slice(27) };
    const state = () => JSON.stringify([callSheet, csNotes, callSheetSettings, csCategoryOrder,
      storageManager.get(STORAGE_KEYS.CALL_SHEET), storageManager.get(STORAGE_KEYS.CALLSHEET_DRAFT)]);
    const before = state();
    const failures = [];
    for (const paperSize of ["letter", "legal", "tabloid"]) {
      for (const orientation of ["portrait", "landscape"]) {
        for (const columns of [2, 3, 4]) {
          const job = normalizeCallSheetPrintOptions({ paperSize, orientation, columns,
            pages: "back", callLayout: columns === 3 ? "compact" : "wrap",
            margin: ["tight", "normal", "wide"][columns - 2] });
          const { html } = _csPreparePrintJob(job);
          const root = document.createElement("div");
          root.innerHTML = html;
          const parts = [...root.querySelectorAll(".print-category--single")];
          const ids = parts.flatMap((part) => [...part.textContent.matchAll(/ROW(\d+)/g)].map((match) => Number(match[1])));
          const intact = parts.every((part) => [...part.querySelectorAll(".print-play--divider")].every((divider) =>
            divider.nextElementSibling?.classList.contains("print-play--blank") &&
            divider.nextElementSibling.nextElementSibling?.textContent.includes("ROW" + (100 + Number(divider.textContent.slice(5))))));
          if (!intact || ids.length !== 18 || ids.some((id, i) => id !== 100 + i) ||
              root.querySelectorAll(".print-play--divider").length !== 18 ||
              root.querySelectorAll(".print-play--blank").length !== 18 ||
              root.textContent.split("NOTEONCE").length !== 2) failures.push(job);
        }
      }
    }
    return { failures, unchanged: state() === before, leftover: !!document.querySelector(".cs-fit-measure") };
  });
  expect(result).toEqual({ failures: [], unchanged: true, leftover: false });
});

test("Smart Fit stops an unmeasurable side and recovers on retry", async ({ page }) => {
  await seedCallSheet(page);
  const style = await page.addStyleTag({ content: ".cs-fit-measure [data-cs-print-page=back] { display: none; }" });
  await page.evaluate(() => _csRunPrint({ pages: "both" }));
  await expect(page.locator(".toast").filter({ hasText: "could not verify every call on the back page" })).toBeVisible();
  await expect(page.locator(".cs-fit-measure")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-print-mode", "callsheet");
  await expectJobCount(page, 0);
  await style.evaluate((el) => el.remove());
  await page.evaluate(() => _csRunPrint({ pages: "both" }));
  await expectJobCount(page, 1);
  await expect(page.locator("#callSheetPrintContent .cs-fitted")).toHaveCount(2);
});

test("Smart Fit prevents double printing and restores the previous paper rules", async ({ page }) => {
  await seedCallSheet(page);
  await page.evaluate(() => {
    setupPrintPageStyle("@page { size: letter; }");
    callSheetSettings.lastGridPage = "back";
    callSheetSettings.currentPage = "index";
    _csRunPrint({ pages: "current", paperSize: "legal" });
    _csRunPrint({ pages: "front", paperSize: "tabloid" });
  });
  await expectJobCount(page, 1);
  await expect(page.locator("#callSheetPrintContent .cs-fitted")).toHaveAttribute("data-cs-print-page", "back");
  expect(await page.locator("#appPrintStyle").textContent()).toContain("legal portrait");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  expect(await page.locator("#appPrintStyle").textContent()).toBe("@page { size: letter; }");
  await page.evaluate(() => _csRunPrint({ pages: "front", paperSize: "tabloid" }));
  await expectJobCount(page, 2);
  await expect(page.locator("#callSheetPrintContent .cs-fitted")).toHaveAttribute("data-cs-print-page", "front");
});

for (const [paperSize, short, long] of [["letter", 612, 792], ["legal", 612, 1008], ["tabloid", 792, 1224]]) {
  for (const orientation of ["portrait", "landscape"]) {
    test(`Call Sheet Smart Fit keeps dense sides on ${paperSize} ${orientation}`, async ({ page }, testInfo) => {
      await seedCallSheet(page);
      const job = { paperSize, orientation, pages: "both", margin: "wide",
        columns: paperSize === "letter" ? 2 : paperSize === "legal" ? 3 : 4,
        callLayout: orientation === "portrait" ? "wrap" : "compact" };
      await page.evaluate((job) => {
        const calls = (prefix, length) => Array.from({ length }, (_, index) => ({
          play: `Rex Odell Glitch with late protection and motion ${prefix}${1000 + index}`,
          formation: "Trips", personnel: "11", type: "Pass", cellPreShift: "Hag",
        }));
        callSheet["2nd-medium"].left = calls("FRONT", 135);
        callSheet["2nd-medium"].right = calls("PAIR", 135);
        callSheet["3rd-medium"].right = calls("OTHER", 30);
        callSheet.openers.right = calls("BACK", 90);
        _csRunPrint(job);
      }, job);
      await expectJobCount(page, 1);
      const paper = await paperDocument(page, await page.evaluate(() => window.boardAuditPrintJobs[0]));
      try {
        const [width, height] = orientation === "portrait" ? [short, long] : [long, short];
        await savePdf(paper, testInfo, "dense.pdf", `/MediaBox [0 0 ${width} ${height}]`, 2);
        // A browser can clip a transformed block before painting even when
        // every DOM rectangle fits. Check the actual PDF text on macOS.
        if (process.platform === "darwin" && testInfo.project.name === "chromium-desktop") {
          const { execFileSync } = require("node:child_process");
          const text = execFileSync("swift", ["-e", `
            import PDFKit
            let pdf = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments.last!))!
            for i in 0..<pdf.pageCount {
              print((pdf.page(at:i)?.string ?? "").filter { !$0.isWhitespace })
            }
          `, testInfo.outputPath("dense.pdf")], { encoding: "utf8" }).trim().split("\n");
          for (const [side, prefix, count] of [[0, "FRONT", 135], [0, "PAIR", 135], [0, "OTHER", 30], [1, "BACK", 90]]) {
            const ids = (value) => Array.from(value.matchAll(new RegExp(prefix + "([0-9]{4})", "g")), (match) => Number(match[1]));
            expect(ids(text[side]).sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, i) => 1000 + i));
            expect(ids(text[1 - side])).toEqual([]);
          }
        }
        const sides = paper.locator("#callSheetPrintContent .cs-print-page");
        await expect(sides).toHaveCount(2);
        await expect(sides.first()).toContainText("FRONT1134");
        await expect(sides.last()).toContainText("BACK1089");
        const positions = await sides.first().evaluate((side) => {
          const groups = [...side.querySelectorAll(".print-category")].filter((card) => card.textContent.includes("FRONT"));
          return groups.map((card) => {
            const hashes = [...card.querySelectorAll(".print-hash-column")];
            const ids = (el, prefix) => Array.from(el.textContent.matchAll(new RegExp(prefix + "([0-9]+)", "g")), (match) => Number(match[1]));
            return { left: ids(hashes[0], "FRONT"), right: ids(hashes[1], "PAIR"),
              x: card.getBoundingClientRect().left, title: card.querySelector(".print-category-header").textContent };
          });
        });
        for (const key of ["left", "right"]) {
          expect(positions.flatMap((group) => group[key])).toEqual(Array.from({ length: 135 }, (_, i) => 1000 + i));
        }
        if (paperSize === "letter") expect(positions.length).toBeGreaterThan(1);
        positions.forEach((group, i) => {
          expect(group.left).toEqual(group.right);
          if (i) {
            expect(group.x).toBeGreaterThan(positions[i - 1].x);
            expect(group.title).toContain("cont.");
          }
        });
        expect(await sides.evaluateAll((pages) => pages.every((sheet) => {
          const bounds = sheet.getBoundingClientRect();
          return [...sheet.querySelectorAll(".print-category, .print-play-text")].every((node) => {
            const rect = node.getBoundingClientRect();
            return rect.bottom <= bounds.bottom + 1 && rect.right <= bounds.right + 1 &&
              node.scrollWidth <= node.clientWidth + 1;
          });
        }))).toBe(true);
      } finally {
        await paper.close();
      }
    });
  }
}

test("Call Sheet Smart Fit keeps a dense Personnel reference on its own page", async ({ page }, testInfo) => {
  await seedCallSheet(page);
  await page.evaluate(() => {
    const board = _gpCreateEmptyBoard();
    board.assignments[GP_DEFAULT_BOXES[0].id] = Array.from({ length: 96 }, (_, index) => ({
      id: "package-" + index, type: "Pass", formation: "Ace", personnel: "11", play: "Hawk Sweep " + index,
    }));
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, { [_gpActiveOpponentKey()]: board });
    _csRunPrint({ pages: "personnel", orientation: "landscape", paperSize: "letter", margin: "tight" });
  });
  await expectJobCount(page, 1);
  const paper = await paperDocument(page, await page.evaluate(() => window.boardAuditPrintJobs[0]));
  try {
    const sheet = paper.locator("#callSheetPrintContent .cs-fitted");
    await expect(sheet.locator(".cs-personnel-play")).toHaveCount(96);
    expect(await sheet.evaluate((el) => el.querySelector(".cs-fit-content").getBoundingClientRect().bottom <=
      el.getBoundingClientRect().bottom)).toBe(true);
    await savePdf(paper, testInfo, "personnel.pdf", "/MediaBox [0 0 792 612]", 1);
  } finally {
    await paper.close();
  }
});

test("Call Sheet 4×6 faces pair in one job and manual duplex waits for the backs", async ({ page }, testInfo) => {
  await seedCallSheet(page);
  await page.locator("#callsheetIndexCardsBtn").press("Enter");
  const launch = page.locator('#callsheet [data-action="openCallSheetIndexCardPrintModal"]');
  const setup = page.getByRole("dialog", { name: "Print Index Cards" });
  const preview = page.getByRole("dialog", { name: "Index Card Print Preview" });
  const frame = page.locator("iframe.isolated-print-frame");
  await launch.press("Enter");
  await expect(setup.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(setup).toBeHidden();
  await expect(launch).toBeFocused();
  await expectFrameJobCount(page, 0);

  await launch.press("Enter");
  await setup.getByLabel("Cards", { exact: true }).selectOption("all");
  await setup.getByLabel("Sides", { exact: true }).selectOption("both");
  await setup.getByLabel("Print method", { exact: true }).selectOption("printer");
  await expect(setup.getByText(indexPaperHint, { exact: false })).toBeInViewport();
  await expect(setup.getByRole("button", { name: "Print", exact: true })).toHaveAccessibleDescription(/100% scale/);
  await expect(setup.locator("#csIndexPrintHint")).toContainText("Flip on long edge");
  await page.screenshot({ path: testInfo.outputPath("call-sheet-index-print-paper-guidance.png"), animations: "disabled", scale: "css" });
  await setup.getByRole("button", { name: "Preview", exact: true }).press("Enter");
  await expect(preview.getByRole("button", { name: "Back", exact: true })).toBeFocused();
  await expect(preview.locator(".cs-index-card-head")).toHaveText(indexFaces);
  await preview.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await expect(preview).toBeHidden();
  await expect(launch).toBeFocused();
  await expectFrameJobCount(page, 0);

  await launch.press("Enter");
  await setup.getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expectFrameJobCount(page, 1);
  const paper = await paperDocument(page, await frame.getAttribute("srcdoc"));
  try {
    await expect(paper.locator("#mainApp, .app-header, .skip-link, #gpDrawer")).toHaveCount(0);
    await expect(paper.getByText(indexPaperHint, { exact: true })).toHaveCount(0);
    const faces = paper.locator(".cs-index-print-root .cs-index-print-page");
    await expect(faces.locator(".cs-index-card-head")).toHaveText(indexFaces);
    expect(await faces.evaluateAll((pages) => pages.map((item) => item.dataset.cardSide))).toEqual(["front", "back", "front", "back"]);
    await expect(faces.nth(0)).toContainText(frontTag);
    await expect(faces.nth(1)).toContainText(backTag);
    await savePdf(paper, testInfo, "call-sheet-index-duplex.pdf", "/MediaBox [0 0 288 432]", 4);
  } finally {
    await paper.close();
  }
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(launch).toBeFocused();

  await launch.press("Enter");
  await setup.getByLabel("Print method", { exact: true }).selectOption("manual");
  await setup.getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expectFrameJobCount(page, 2);
  const titles = frame.contentFrame().locator(".cs-index-print-root .cs-index-card-head");
  await expect(titles).toHaveText(["AlphaFront", "BetaFront"]);
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  const prompt = page.getByRole("dialog", { name: "Front print dialog closed" });
  const done = prompt.getByRole("button", { name: "Done for now" });
  await expect(done).toBeFocused();
  await expect(prompt.getByText(indexPaperHint, { exact: true })).toBeInViewport();
  await expect(prompt.getByRole("button", { name: "Print backs" })).toHaveAccessibleDescription(indexPaperHint);
  await done.press("Enter");
  await expect(prompt).toBeHidden();
  await expect(launch).toBeFocused();
  await expectFrameJobCount(page, 2);

  // Native Safari can deliver the isolated job's events to the app window.
  await page.evaluate(() => { window.boardAuditParentPrintEvents = true; });
  await launch.press("Enter");
  await setup.getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expectFrameJobCount(page, 3);
  await expect(titles).toHaveText(["AlphaFront", "BetaFront"]);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await prompt.getByRole("button", { name: "Print backs" }).press("Enter");
  await expectFrameJobCount(page, 4);
  await expect(titles).toHaveText(["AlphaBack", "BetaBack"]);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(prompt).toBeHidden();
  await expect(frame).toHaveCount(0);
  await expect(launch).toBeFocused();
  await expectJobCount(page, 0);
});

test("a refused native prompt cleans up Call Sheet and Index Card print without prompting for backs", async ({ page }) => {
  await seedCallSheet(page);
  const screenTitle = await page.title();
  await page.evaluate(() => { window.boardAuditRefusePrint = true; });
  await openAction(page, "callsheet", "Print");
  await page.getByRole("dialog", { name: "Print Call Sheet" }).getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expectJobCount(page, 1);
  await expect(page.locator("#callSheetPrint")).toBeHidden();
  await expect(page).toHaveTitle(screenTitle);
  await expect(actions(page, "callsheet")).toBeFocused();

  await page.locator("#callsheetIndexCardsBtn").press("Enter");
  const launch = page.locator('#callsheet [data-action="openCallSheetIndexCardPrintModal"]');
  await launch.press("Enter");
  const setup = page.getByRole("dialog", { name: "Print Index Cards" });
  await setup.getByLabel("Print method", { exact: true }).selectOption("manual");
  await setup.getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expectFrameJobCount(page, 1);
  await expect(page.locator("iframe.isolated-print-frame")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Front print dialog closed" })).toBeHidden();
  await expect(page).toHaveTitle(screenTitle);
  await expect(launch).toBeFocused();
  await launch.press("Enter");
  await expect(setup.getByRole("button", { name: "Cancel" })).toBeFocused();
});

test("Empty Call Sheet Index print controls enable after creating a card", async ({ page }) => {
  await goToTab(page, "callsheet");
  const panel = page.locator("#callsheet");
  const indexMode = panel.getByRole("button", { name: "Index Cards", exact: true });
  const preview = panel.getByRole("button", { name: "Preview", exact: true });
  const print = panel.getByRole("button", { name: "Print", exact: true });
  await expect(preview).toBeHidden();
  await indexMode.press("Enter");
  await expect(indexMode).toHaveAttribute("aria-pressed", "true");
  const create = panel.getByRole("button", { name: /Create first card/ });
  await expect(create).toBeVisible();
  await expect(preview).toBeDisabled();
  await expect(print).toBeDisabled();
  await openAction(page, "callsheet", "Print");
  await expect(page.locator(".toast")).toContainText("Create an Index Card before printing");
  await expect(page.getByRole("dialog", { name: "Print Index Cards" })).toBeHidden();
  await expect(actions(page, "callsheet")).toBeFocused();
  await create.press("Enter");
  const prompt = page.getByRole("dialog", { name: "New index card", exact: true });
  await prompt.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(create).toBeFocused();
  await expect(preview).toBeDisabled();
  await create.press("Enter");
  await prompt.getByRole("textbox").fill("First disposable index card");
  await prompt.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(panel.getByRole("textbox", { name: "Index Card title" })).toHaveValue("First disposable index card");
  await expect(preview).toBeEnabled();
  await expect(print).toBeEnabled();
  await expectJobCount(page, 0);
});

test("Index toolbar and Actions print routes keep the right faces, Cancel, and opener", async ({ page }, info) => {
  await page.setViewportSize({ width: 1180, height: 720 });
  await seedCallSheet(page);
  const panel = page.locator("#callsheet");
  const indexMode = panel.getByRole("button", { name: "Index Cards", exact: true });
  await indexMode.press("Enter");
  const cards = panel.getByRole("group", { name: "Index cards", exact: true });
  const beta = cards.getByRole("button", { name: "Beta", exact: true });
  await beta.press("Enter");
  await expect(beta).toHaveAttribute("aria-pressed", "true");
  const side = panel.getByRole("group", { name: "Card side", exact: true });
  await side.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await expect(side.getByRole("button", { name: "Back", exact: true })).toHaveAttribute("aria-pressed", "true");

  const setup = page.getByRole("dialog", { name: "Print Index Cards" });
  const preview = page.getByRole("dialog", { name: "Index Card Print Preview" });
  const toolbarPreview = panel.getByRole("button", { name: "Preview", exact: true });
  const toolbarPrint = panel.getByRole("button", { name: "Print", exact: true });
  await toolbarPreview.click();
  await expect(preview.getByRole("button", { name: "Back", exact: true })).toBeFocused();
  await expect(preview.locator(".cs-index-card-head")).toHaveText(["BetaFront", "BetaBack"]);
  await expect(preview.getByText(indexPaperHint, { exact: true })).toBeInViewport({ ratio: 1 });
  const printThisJob = preview.getByRole("button", { name: "Print this job" });
  await expect(printThisJob).toBeInViewport({ ratio: 1 });
  await expect(printThisJob).toBeEnabled();
  await expect(printThisJob).toHaveAccessibleDescription(indexPaperHint);
  await page.screenshot({ path: info.outputPath("index-toolbar-preview-both-faces.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(toolbarPreview).toBeFocused();

  await toolbarPrint.click();
  await expect(setup.getByRole("button", { name: "Cancel" })).toBeFocused();
  await setup.getByLabel("Copies", { exact: true }).selectOption("4");
  await setup.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(setup).toBeHidden();
  await expect(toolbarPrint).toBeFocused();

  await openAction(page, "callsheet", "Print");
  await expect(setup.getByLabel("Copies", { exact: true })).toHaveValue("1");
  await setup.getByLabel("Cards", { exact: true }).selectOption("current");
  await setup.getByLabel("Sides", { exact: true }).selectOption("back");
  await expect(setup.getByLabel("Print method", { exact: true })).toBeDisabled();
  await expect(setup.locator("#csIndexPrintHint")).toContainText("Print one side per card");
  await setup.getByRole("button", { name: "Preview", exact: true }).press("Enter");
  await expect(preview.locator(".cs-index-card-head")).toHaveText(["BetaBack"]);
  await preview.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await expect(actions(page, "callsheet")).toBeFocused();
  await expectJobCount(page, 0);
});

test("Game Plan print and Index Card builder clean up and restore the correct control", async ({ page }, testInfo) => {
  await goToTab(page, "gameplan");
  await page.evaluate(() => {
    _gpUpdateBoard((board) => {
      board.sheetTitle = "Board print audit";
      board.customBoxes = [{ id: "openers", label: "Openers" }, { id: "alerts", label: "Alerts" }];
      board.boxOrder = ["alerts", "openers"];
      board.assignments = {
        openers: [{ id: "gp-board-open", play: "Board opener", formation: "Bunch", personnel: "11" }],
        alerts: [{ id: "gp-board-alert", play: "Board alert", formation: "Ace", personnel: "12" }],
      };
      board.indexCards = ["Alpha", "Beta"].map((name) => ({
        ..._gpNewIndexCard(name),
        front: [{ id: "front", label: "Opening", sourceBoxId: "openers" }],
        back: [{ id: "back", label: "Adjustments", sourceBoxId: "alerts" }],
      }));
    });
    renderGamePlan();
  });
  const setup = page.getByRole("dialog", { name: "Print Game Plan Board" });
  const frame = page.locator("iframe.isolated-print-frame");
  await openAction(page, "gameplan", /^Print Board only$/);
  await expect(setup.getByRole("button", { name: "Close Game Plan print options" })).toBeFocused();
  await page.evaluate(() => renderGamePlan());
  await page.keyboard.press("Escape");
  await expect(setup).toBeHidden();
  await expect(frame).toHaveCount(0);
  await expect(actions(page, "gameplan")).toBeFocused();

  await openAction(page, "gameplan", /^Print Board only$/);
  await setup.getByLabel("Paper", { exact: true }).selectOption("tabloid");
  await setup.getByLabel("Orientation", { exact: true }).selectOption("portrait");
  await expect(setup.getByText(boardPaperHint, { exact: true })).toBeInViewport();
  await expect(setup.getByLabel("Paper", { exact: true })).toHaveAccessibleDescription(boardPaperHint);
  await expect(setup.getByLabel("Orientation", { exact: true })).toHaveAccessibleDescription(boardPaperHint);
  await page.screenshot({ path: testInfo.outputPath("game-plan-board-print-paper-guidance.png"), animations: "disabled", scale: "css" });
  await setup.getByLabel("Columns", { exact: true }).selectOption("4");
  const viewer = page.locator("#scriptPrintPreviewOverlay");
  await setup.locator("#gpPrintPreview").click();
  await expect(viewer).toContainText("Tabloid");
  await expect(viewer.locator("iframe").contentFrame().locator(".gp-print-column-table col")).toHaveCount(4);
  await viewer.locator("#ppCancelBtn").click();
  await expect(setup.getByLabel("Columns", { exact: true })).toHaveValue("4");
  await expect(setup.getByLabel("Paper", { exact: true })).toHaveValue("tabloid");
  await setup.getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expect(frame).toHaveAttribute("data-audit-opened", "true");
  let paper = await paperDocument(page, await frame.getAttribute("srcdoc"));
  try {
    await expect(paper.locator(".gp-print-box-label")).toHaveText(["Alerts", "Openers"]);
    await expect(paper.locator(".gp-print-column-table col")).toHaveCount(4);
    await expect(paper.getByText(boardPaperHint, { exact: true })).toHaveCount(0);
    await savePdf(paper, testInfo, "game-plan-board-tabloid.pdf", "/MediaBox [0 0 792 1224]", 1);
  } finally {
    await paper.close();
  }
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(actions(page, "gameplan")).toBeFocused();

  await page.evaluate(() => { window.boardAuditRefusePrint = true; });
  await openAction(page, "gameplan", /^Print Board only$/);
  await setup.getByRole("button", { name: "Print", exact: true }).press("Enter");
  await page.waitForFunction(() => window.boardAuditRefusedFrame);
  await expect(setup).toBeHidden();
  await expect(frame).toHaveCount(0);
  await expect(actions(page, "gameplan")).toBeFocused();
  await page.evaluate(() => { window.boardAuditRefusePrint = false; });

  await page.setViewportSize({ width: 1180, height: 720 });
  await openAction(page, "gameplan", /^Index Cards 4×6 front \/ back$/);
  const builder = page.getByRole("dialog", { name: "4×6 Game Day Index Cards" });
  const print = builder.getByRole("button", { name: /Print front/ });
  await expect(builder.getByText(indexPaperHint, { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(print).toBeInViewport({ ratio: 1 });
  await expect(print).toHaveAccessibleDescription(indexPaperHint);
  await page.screenshot({ path: testInfo.outputPath("game-plan-index-print-paper-guidance.png"), animations: "disabled", scale: "css" });
  await builder.locator('[data-gp-index-action="preview"]').click();
  await expect(viewer).toContainText("4 × 6 in · 4 pages");
  await expect(viewer.locator("iframe").contentFrame().locator(".gp-index-card-head")).toHaveText(indexFaces);
  await viewer.locator("#ppCancelBtn").click();
  await print.press("Enter");
  await expect(frame).toHaveAttribute("data-audit-opened", "true");
  paper = await paperDocument(page, await frame.getAttribute("srcdoc"));
  try {
    await expect(paper.locator(".gp-index-card-head")).toHaveText(indexFaces);
    await expect(paper.locator(".gp-index-bucket header")).toHaveText(["Opening", "Adjustments", "Opening", "Adjustments"]);
    await expect(paper.getByText(indexPaperHint, { exact: true })).toHaveCount(0);
    await savePdf(paper, testInfo, "game-plan-index-cards.pdf", "/MediaBox [0 0 288 432]", 4);
  } finally {
    await paper.close();
  }
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(print).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(builder).toBeHidden();
  await expect(actions(page, "gameplan")).toBeFocused();
});

test("Index proof keeps exact wraps, flags a crowded face and freezes both manual passes", async ({ page }, testInfo) => {
  await seedCallSheet(page);
  await page.evaluate(() => {
    callSheet["3rd-medium"].left = Array.from({ length: 90 }, (_, n) => ({
      id: "crowded-" + n, play: "Long crossing route and protection " + n, type: "Pass",
    }));
    callSheetSettings.indexCards[1].back = [];
    openCallSheetIndexCardPrintPreview({ cards: "all", sides: "both", delivery: "manual" });
  });
  const preview = page.locator(".cs-index-print-preview-overlay");
  const faces = preview.locator(".cs-index-print-page");
  await expect(preview.locator(".print-card-warning")).toContainText("May clip on page 3.");
  await expect(faces.nth(3)).not.toContainText("Add bucket");
  const first = faces.first().locator(".cs-index-card");
  const widths = await first.evaluate(el => [el.offsetWidth, el.offsetHeight]);
  expect(widths).toEqual([369, 561]);
  await preview.getByLabel("Jump to page").selectOption("2");
  await expect(faces.nth(2)).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("index-overflow.png") });
  await page.setViewportSize({ width: 375, height: 780 });
  await expect.poll(() => first.evaluate(el => el.getBoundingClientRect().width)).toBeLessThan(350);
  expect(await first.evaluate(el => [el.offsetWidth, el.offsetHeight])).toEqual(widths);
  await expect(preview.locator(".print-card-warning")).toBeInViewport({ ratio: 1 });
  const bounds = await faces.evaluateAll(items => items.map(el => {
    const box = el.getBoundingClientRect();
    return { height: box.height, width: box.width, top: box.top, bottom: box.bottom };
  }));
  bounds.forEach((box, i) => {
    expect(box.height / box.width).toBeCloseTo(1.5, 2);
    if (i) expect(box.top).toBeGreaterThan(bounds[i - 1].bottom);
  });
  await preview.getByLabel("Jump to page").selectOption("2");
  await expect(faces.nth(2)).toBeInViewport({ ratio: 0.7 });
  await page.screenshot({ path: testInfo.outputPath("index-narrow.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { callSheetSettings.indexCards.reverse(); });
  await preview.getByRole("button", { name: "Print this job" }).click();
  const frame = page.locator("iframe.isolated-print-frame");
  const headers = frame.contentFrame().locator(".cs-index-card-head");
  await expectFrameJobCount(page, 1);
  await expect(headers).toHaveText(["AlphaFront", "BetaFront"]);
  expect(await frame.contentFrame().locator("title").textContent()).toContain("front");
  await frame.evaluate(el => el.contentWindow.dispatchEvent(new Event("afterprint")));
  await page.evaluate(() => { callSheetSettings.indexCards = []; });
  await page.getByRole("button", { name: "Print backs" }).click();
  await expectFrameJobCount(page, 2);
  await expect(headers).toHaveText(["AlphaBack", "BetaBack"]);
  expect(await frame.contentFrame().locator("title").textContent()).toContain("back");
  await expect(frame.contentFrame().locator(".cs-index-print-page").first()).toContainText(backTag);
  await frame.evaluate(el => el.contentWindow.dispatchEvent(new Event("afterprint")));
});

test("Manual backs follow the actual feed order and ignore duplicate taps", async ({ page }, info) => {
  await seedCallSheet(page);
  await page.evaluate(() => {
    callSheetSettings.indexCards[1].hideHeader = true;
    openCallSheetIndexCardPrintPreview({ delivery: "manual", cards: "all", copies: 2 });
  });
  const viewer = page.locator(".cs-index-print-preview-overlay");
  await expect(viewer.getByLabel("Jump to page").locator("option").nth(4)).toContainText("Beta");
  const doubleTap = button => button.evaluate(el => { el.click(); el.click(); });
  await doubleTap(viewer.locator('[data-index-preview="print"]'));
  const frame = page.locator("iframe.isolated-print-frame");
  await expectFrameJobCount(page, 1);
  const names = () => frame.contentFrame().locator(".cs-index-print-page").evaluateAll(
    pages => pages.map(el => el.dataset.cardName));
  expect(await names()).toEqual(["Alpha", "Beta", "Alpha", "Beta"]);
  await frame.evaluate(el => el.contentWindow.dispatchEvent(new Event("afterprint")));
  const prompt = page.getByRole("dialog", { name: "Front print dialog closed" });
  const order = prompt.getByLabel("Back print order");
  await expect(order).toHaveValue("same");
  await expect(prompt.locator("output")).toHaveText("Alpha → Beta → Alpha → Beta");
  await order.selectOption("reverse");
  await expect(prompt.locator("output")).toHaveText("Beta → Alpha → Beta → Alpha");
  await page.screenshot({ path: info.outputPath("back-feed-order.png") });
  await doubleTap(prompt.getByRole("button", { name: "Print backs" }));
  await expectFrameJobCount(page, 2);
  expect(await names()).toEqual(["Beta", "Alpha", "Beta", "Alpha"]);
  await frame.evaluate(el => el.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(prompt).toHaveCount(0);
});

test("Closing the proof before its first frame cannot reopen it or submit a faded button", async ({ page }) => {
  await seedCallSheet(page);
  await page.evaluate(() => {
    openCallSheetIndexCardPrintPreview();
    const overlay = document.querySelector(".cs-index-print-preview-overlay");
    overlay.querySelector('[data-index-preview="back"]').click();
    overlay.querySelector('[data-index-preview="print"]').click();
  });
  await expect(page.locator(".cs-index-print-preview-overlay")).toHaveCount(0);
  await expect(page.locator("iframe.isolated-print-frame")).toHaveCount(0);
  await expectFrameJobCount(page, 0);
});
