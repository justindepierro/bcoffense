const fs = require("node:fs/promises");
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const opponentName = 'Audit Owls, "Varsity"';
const reportNotes = 'Read the slot, "hold the edge"\nCheck the backside alert.';
const opponents = [
  { id: "audit-owls", name: opponentName, plays: [
    { _id: "audit-scout-1", week: "8", game: "North match", down: "1", distance: "10", defFront: "Odd", defCoverage: "Cover 3", defBlitz: "None", offensePlayType: "Run", notes: reportNotes },
    { _id: "audit-scout-2", week: "8", game: "North match", down: "2", distance: "7", defFront: "Odd", defCoverage: "Cover 3", defBlitz: "None", offensePlayType: "Pass", notes: "Watch the boundary." },
  ] },
  { id: "audit-hawks", name: "Audit Hawks", plays: [] },
];

const scout = (page) => page.locator("#tendenciesContent");
const tool = (page, action) => scout(page).locator(`button[data-action="${action}"]:visible`).first();
const dialog = (page, name) => page.getByRole("dialog", { name });
const openOpponent = (page) => scout(page).getByRole("button", { name: `Open scouting report for ${opponentName}` }).click();
const filmLog = (page) => tool(page, "showTdFilmLog").click();

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Scout workspace.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate((rows) => {
    tendenciesOpponents = rows;
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, rows);
    setGameWeek(0, "Week 8");
    _gpUpdateBoard((board) => {
      board.customBoxes.push({ id: "audit-opening", label: "Audit Opening" });
      board.assignments["audit-opening"] = [];
    });
    const recommendations = [
      { id: "audit-odd", formation: "Trips", play: "Audit Odd Counter", type: "Run", personnel: "11", practiceFront: "Odd" },
      { id: "audit-cov", formation: "Bunch", play: "Audit Cover Flood", type: "Pass", personnel: "11", practiceCoverage: "Cover 3" },
      { id: "audit-unrelated", formation: "Wing", play: "Audit Unrelated", type: "Run", personnel: "21" },
    ];
    plays = recommendations;
    invalidatePlaybookRuntimeIndex();
    renderTendenciesHome();
  }, opponents);
  await goToTab(page, "tendencies");
});

async function downloadScoutFile(page, action) {
  const [download] = await Promise.all([page.waitForEvent("download"), tool(page, action).click()]);
  return { name: download.suggestedFilename(), text: await fs.readFile(await download.path(), "utf8") };
}

async function supplyScoutFile(page, action, file) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), tool(page, action).click()]);
  await chooser.setFiles({ name: file.name, mimeType: "text/plain", buffer: Buffer.from(file.text) });
}

test("Scout CSV and JSON downloads round-trip the exact opponent and multiline report notes", async ({ page }) => {
  const csv = await downloadScoutFile(page, "exportTendenciesCSV");
  const json = await downloadScoutFile(page, "exportTendenciesJSON");
  expect(JSON.parse(json.text)).toEqual(opponents);
  expect(csv.text).toContain('"Audit Owls, ""Varsity"""');
  expect(csv.text).toContain('"Read the slot, ""hold the edge""\nCheck the backside alert."');

  await page.evaluate(() => {
    tendenciesOpponents = [];
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    renderTendenciesHome();
  });
  await supplyScoutFile(page, "importTendenciesCSV", csv);
  const csvImport = dialog(page, "CSV Import");
  await expect(csvImport).toContainText("Import 2 play(s) across 1 opponent(s)");
  await csvImport.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(scout(page).locator(".td-opponent-card")).toHaveCount(0);
  await supplyScoutFile(page, "importTendenciesCSV", csv);
  await csvImport.getByRole("button", { name: "Import", exact: true }).click();
  await expect(scout(page).locator(".td-opponent-card")).toHaveCount(1);
  const imported = await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES));
  expect(imported[0].name).toBe(opponentName);
  expect(imported[0].plays.map(({ notes }) => notes)).toEqual([reportNotes, "Watch the boundary."]);
  await openOpponent(page);
  const single = await downloadScoutFile(page, "exportSingleOpponentCSV");
  expect(single.text).toBe(csv.text);

  await page.evaluate(() => {
    tendenciesOpponents = [];
    storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []);
    renderTendenciesHome();
  });
  await supplyScoutFile(page, "importTendenciesJSON", json);
  await dialog(page, "Import").getByRole("button", { name: "Import", exact: true }).click();
  await expect(scout(page).locator(".td-opponent-card")).toHaveCount(2);
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES))).toEqual(opponents);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "tendencies");
  await expect(scout(page).locator(".td-opponent-card")).toHaveCount(2);
});

test("Scout Present traps focus and leaves the same Film Log open", async ({ page }, testInfo) => {
  await openOpponent(page);
  await filmLog(page);
  const present = tool(page, "toggleScoutPresentation");
  await present.press("Enter");
  const overlay = dialog(page, /Scout Overview/);
  await expect(overlay).toBeVisible();
  const exit = overlay.getByRole("button", { name: /Exit/ });
  await expect(exit).toBeFocused();
  await expect(overlay).toContainText("Cover 3");
  await page.screenshot({ path: testInfo.outputPath("scout-presentation.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(overlay).toBeHidden();
  await expect(present).toBeFocused();
  await expect(scout(page).getByRole("heading", { name: /Film Log/ })).toBeVisible();
});

test("Scout archives restore the intended snapshot and preserve a newer film log during confirmation", async ({ page }) => {
  await openOpponent(page);
  await filmLog(page);
  await tool(page, "showTendenciesReportArchive").click();
  const archiveList = dialog(page, "Scout Report Archives");
  await expect(archiveList).toContainText("No archived reports");
  await archiveList.getByRole("button", { name: "OK", exact: true }).click();
  await tool(page, "archiveTendenciesReport").click();
  const archiveForm = dialog(page, "Archive Scout Report");
  await archiveForm.getByRole("textbox").fill('Week 8 & "Review"');
  await archiveForm.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.locator(".toast.show")).toHaveText("Scout report archived.");
  const choose = async () => {
    await tool(page, "showTendenciesReportArchive").click();
    await archiveList.getByRole("button", { name: /Week 8 & "Review" — 2 plays/ }).click();
  };
  const restore = dialog(page, "Restore Scout Report");
  await choose();
  await restore.getByRole("button", { name: "Cancel", exact: true }).click();
  await choose();
  const newerNote = "Newly charted after opening the archive.";
  await page.evaluate((note) => {
    tendenciesOpponents[tendenciesCurrentOpponent].plays.push({ _id: "audit-later", notes: note });
    saveTendencies();
  }, newerNote);
  await restore.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.locator(".toast.show")).toContainText("The film log changed");
  expect(await page.evaluate(() => tendenciesOpponents[0].plays.at(-1).notes)).toBe(newerNote);
  await choose();
  await restore.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.locator(".toast.show")).toHaveText("Scout report restored.");
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES)[0].plays)).toEqual(opponents[0].plays);
});

test("Scout sends both recommendations to Playbook and can route one or all to Game Plan", async ({ page }, testInfo) => {
  await openOpponent(page);
  await expect(scout(page).locator(".td-ov-rec")).toHaveCount(2);
  await tool(page, "filterPlaybookForScout").click();
  await expect(page.locator("#playbook")).toHaveClass(/\bactive\b/);
  await expect.poll(() => page.evaluate(() => filteredPlays.map((play) => play.id))).toEqual(["audit-odd", "audit-cov"]);
  await goToTab(page, "tendencies");
  await expect(scout(page).locator(".td-ov-rec")).toHaveCount(2);

  await scout(page).locator(".td-ov-rec").filter({ hasText: "Audit Odd Counter" }).getByRole("button", { name: /Plan/ }).click();
  await dialog(page, /Send to Game Plan/).getByRole("button", { name: "Audit Opening", exact: true }).click();
  expect(await page.evaluate(() => _gpEnsureBoard().assignments)).toEqual(expect.objectContaining({
    "audit-opening": [expect.objectContaining({ id: "audit-odd" })],
  }));

  expect(await page.evaluate(() => _gpEnsureBoard().placementHistory.at(-1).method))
    .toContain("All situations · 2 of 2 snaps · Wk 8 — North match");
  await tool(page, "sendScoutRecsToGamePlan").click();
  const review = dialog(page, /Send Scout Recs to Game Plan/);
  await expect(review).toContainText(opponentName);
  await page.screenshot({ path: testInfo.outputPath("game-plan-handoff.png"), animations: "disabled", scale: "css" });
  await review.getByRole("button", { name: "Pick a box", exact: true }).click();
  const picker = dialog(page, /Send to Box/);
  await picker.getByRole("button", { name: "Audit Opening", exact: true }).click();
  await expect(page.locator("#gameplan")).toHaveClass(/\bactive\b/);
  expect(await page.evaluate(() => _gpEnsureBoard().assignments["audit-opening"].map((play) => play.id))).toEqual(["audit-odd", "audit-cov"]);
});

test("Scout practice period cancellation leaves Script unchanged and the Call Sheet note appears in place", async ({ page }) => {
  await goToTab(page, "callsheet");
  await expect(page.locator("#callsheet")).toHaveClass(/\bactive\b/);
  await page.evaluate(() => {
    csNotes["1st-down"] = "Existing first-down note";
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_NOTES, csNotes);
  });
  await goToTab(page, "tendencies");
  await openOpponent(page);
  const initial = await page.evaluate(() => script.length);
  const name = dialog(page, "Create Practice Period");
  const minutes = dialog(page, "Period Length");
  await tool(page, "createPracticeFromTendency").click();
  await name.getByRole("textbox").fill("Audit vs Odd");
  await name.getByRole("button", { name: "OK", exact: true }).click();
  await minutes.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await page.evaluate(() => script.length)).toBe(initial);
  await tool(page, "createPracticeFromTendency").click();
  await name.getByRole("textbox").fill("Audit vs Odd");
  await name.getByRole("button", { name: "OK", exact: true }).click();
  await minutes.getByRole("textbox").fill("14");
  await minutes.getByRole("button", { name: "OK", exact: true }).click();
  expect(await page.evaluate(() => script.at(-1))).toEqual(expect.objectContaining({ isSeparator: true, label: "Audit vs Odd", minutes: 14 }));
  await page.getByRole("button", { name: /→ Script/ }).click();
  await expect(page.locator("#script")).toHaveClass(/\bactive\b/);
  await expect(page.getByRole("textbox", { name: "Name for Audit vs Odd" })).toHaveValue("Audit vs Odd");
  await expect(page.getByRole("spinbutton", { name: "Minutes for Audit vs Odd" })).toHaveValue("14");

  await goToTab(page, "tendencies");
  await tool(page, "addScoutNoteToCallSheet").click();
  await dialog(page, /Scout → Call Sheet Note/).getByRole("button", { name: "1st Down", exact: true }).click();
  await page.getByRole("button", { name: "→ Call Sheet", exact: true }).click();
  await expect(page.getByRole("group", { name: "Full Sheet page" }).getByRole("button", { name: "Back", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.callsheet-category[data-category="1st-down"] .cs-cat-note')).toContainText("Existing first-down note");
  await expect(page.locator('.callsheet-category[data-category="1st-down"] .cs-cat-note')).toContainText(`Scout: ${opponentName} (2 plays) | Front: Odd 100% | Cov: Cover 3 100%`);
});

test("Scout full report and summary print in their own documents with complete data", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const frame of mutation.addedNodes) {
          if (!frame.matches?.("iframe.isolated-print-frame")) continue;
          frame.addEventListener("load", () => {
            frame.contentWindow.print = () => {
              frame.contentWindow.dispatchEvent(new Event("beforeprint"));
              frame.dataset.testPrintInvoked = "true";
            };
          }, { once: true });
        }
      }
    }).observe(document.body, { childList: true });
  });
  await openOpponent(page);
  await filmLog(page);
  const opener = page.locator("iframe.isolated-print-frame");
  for (const [action, title, size, mediaBox] of [
    ["printTendencies", `${opponentName} — Scouting Report`, "landscape", /\/MediaBox\s*\[0 0 792 612\]/],
    ["printScoutSummary", `${opponentName} Scout Report — Week 8`, "portrait", /\/MediaBox\s*\[0 0 612 792\]/],
  ]) {
    await tool(page, action).click();
    await expect(opener).toHaveCount(1);
    await expect(opener).toHaveAttribute("data-test-print-invoked", "true");
    const html = await opener.getAttribute("srcdoc");
    const paper = await page.context().newPage();
    try {
      await paper.setContent(html);
      await paper.emulateMedia({ media: "print" });
      await expect(paper.getByRole("heading", { name: new RegExp(title) })).toBeVisible();
      await expect(paper.locator(".tendencies-print")).toContainText("Cover 3");
      await expect(paper.locator(".app-header")).toHaveCount(0);
      expect(html).toContain(`size: letter ${size}`);
      if (action === "printTendencies") {
        await expect(paper.locator(".td-print-table tbody tr")).toHaveCount(2);
        await expect(paper.locator(".td-print-notes").first()).toContainText("Check the backside alert.");
        await expect(paper.locator(".td-print-notes").first()).toHaveCSS("white-space", "pre-wrap");
        await expect(paper.locator(".td-print-table th").first()).toHaveCSS("color", "rgb(10, 18, 42)");
      } else {
        await expect(paper.locator(".td-print-meta")).toContainText("2 plays charted");
        await expect(paper.locator(".td-print-table")).toHaveCount(0);
      }
      await paper.screenshot({ path: testInfo.outputPath(`${size}-print.png`), animations: "disabled", scale: "css" });
      if (testInfo.project.name === "chromium-desktop") {
        const pdf = await paper.pdf({ path: testInfo.outputPath(`${size}-report.pdf`), preferCSSPageSize: true });
        expect(pdf.toString("latin1")).toMatch(mediaBox);
      }
    } finally {
      await paper.close();
    }
    await opener.evaluate((frame) => frame.contentWindow.dispatchEvent(new Event("afterprint")));
    await expect(opener).toHaveCount(0);
  }
});

test("Scout auto-route uses the current report and rejects a changed Game Plan", async ({ page }) => {
  await openOpponent(page);
  await filmLog(page);
  const review = dialog(page, "Send Scout Recs to Game Plan");
  const send = tool(page, "sendScoutRecsToGamePlan");
  await send.click();
  await expect(review).toContainText("2 recommended plays");
  await page.evaluate(() => _gpUpdateBoard((board) => { board.sheetTitle = "Newer board"; }));
  await review.getByRole("button", { name: "Auto-route by rules and type" }).click();
  await expect(page.locator(".toast.show")).toContainText("Game Plan changed");
  expect(await page.evaluate(() => _gpEnsureBoard().sheetTitle)).toBe("Newer board");
  expect(await page.evaluate(() => Object.values(_gpEnsureBoard().assignments).flat())).toEqual([]);

  await send.click();
  await review.getByRole("button", { name: "Auto-route by rules and type" }).click();
  await expect(page.locator("#gameplan")).toHaveClass(/\bactive\b/);
  expect(await page.evaluate(() => Object.values(_gpEnsureBoard().assignments).flat().map((play) => play.id).sort()))
    .toEqual(["audit-cov", "audit-odd"]);
});

test("Scout traces recommendation evidence and never substitutes another opponent for the week", async ({ page }) => {
  await openOpponent(page);
  const card = scout(page).locator(".td-ov-card--recs");
  await expect(card).toContainText(opponentName);
  await expect(card).toContainText("All situations · 2 of 2 snaps · Wk 8 — North match");
  await expect(card).toContainText("coverage · Cover 3 · 2/2");
  const result = await page.evaluate(() => {
    const first = _tdActiveRecommendations().map(({ play }) => play.id);
    setGameWeek(1, "New week");
    const empty = [_tdActiveRecommendations().length, _tdPlaybookRecommendations().length, _gpSmartBuildTendencyContext()];
    storageManager.set(STORAGE_KEYS.GAME_WEEK, { opponentId: "deleted", opponentName: tendenciesOpponents[0].name, opponentIndex: 0 });
    const missing = [_gpResolveOpponentTendencies(), getTendenciesForCategory("1st-down")];
    setGameWeek(null);
    return { first, empty, missing, unassigned: _gpResolveOpponentTendencies() };
  });
  expect(result).toEqual({ first: ["audit-odd", "audit-cov"], empty: [0, 0, null], missing: [null, null], unassigned: null });
});

test("Scout splits 3rd and 7 from medium and distinguishes unmarked blitzes from None", async ({ page }) => {
  const results = await page.evaluate(() => {
    const report = { name: "Sample", plays: [
      { down: 3, distance: "6", defCoverage: "Cover 1" },
      { down: "3", distance: "7", defBlitz: "None" },
      { down: "3", distance: "8", defBlitz: "Mike" },
      { down: "3", distance: "10", defBlitz: "" },
    ] };
    const samples = ["3rd-medium", "3rd-long", "2nd-medium"].map((category) => {
      const data = getTendenciesForCategory(category, report);
      return [data.total, data.blitzRate, data.blitzSample];
    });
    return { samples, none: scoutBlitzStats([report.plays[1]]).blitzRate,
      exact: ["Cover 10", "C1", "Cover 2 / Cov 1"].map((term) => scoutMatchesTerm(term, "Cover 1", "coverage")) };
  });
  expect(results).toEqual({ samples: [[1, null, 0], [3, 50, 2], [0, null, 0]], none: 0, exact: [false, true, true] });
});
