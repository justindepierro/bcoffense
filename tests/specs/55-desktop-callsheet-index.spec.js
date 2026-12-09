const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop Call Sheet.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "callsheet");
});

async function fillIndexPrompt(page, name, value) {
  const prompt = page.getByRole("dialog", { name });
  await prompt.getByRole("textbox").fill(value);
  await prompt.locator(".btn-primary").click();
  await expect(prompt).toBeHidden();
}

async function addIndexSituation(page, source, label) {
  await page.locator(".cs-index-add").click();
  await page.getByRole("dialog", { name: "Add call-sheet bucket" }).getByRole("button", { name: source }).click();
  await page.getByRole("dialog", { name: "Source calls" }).getByRole("button", { name: "Left column" }).click();
  await fillIndexPrompt(page, "Name bucket", label);
  return page.locator(".cs-index-bucket", { has: page.locator("b", { hasText: label }) });
}

async function addIndexWriteIn(page, bucket, text) {
  await bucket.getByRole("button", { name: /^Add play, divider, or write-in row to/ }).click();
  await page.getByRole("dialog", { name: "Add to Index Card" }).getByRole("button", { name: /Add write-in row/ }).click();
  await fillIndexPrompt(page, "Add write-in row", text);
  await expect(bucket.getByRole("button", { name: text })).toBeVisible();
}

test("Call Sheet Index Card edits distinguish live call notes and card-only write-ins on both faces", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    callSheet["2nd-medium"].left = [{ id: "audit-front", formation: "Trips", play: "Front Counter", cellNote: "Front live note" }];
    callSheet["3rd-medium"].left = [{ id: "audit-back", formation: "Ace", play: "Back Power", cellNote: "Back live note" }];
    callSheet["4th-down"].left = Array.from({ length: 72 }, (_, i) => ({ id: `audit-long-${i}`, play: `Crowded call ${i + 1} with several words` }));
    saveCallSheet();
    document.getElementById("callsheetShowCellNotes").checked = true;
    saveCallSheetDisplayOptions();
    renderCallSheet();
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.getByRole("button", { name: /Create first card/ }).click();
  await fillIndexPrompt(page, "New index card", "QA Duplex");
  const front = await addIndexSituation(page, /2nd Down Medium/, "Front Situation");
  await expect(front.locator(".cs-index-cell-note")).toHaveText("Front live note");
  await addIndexWriteIn(page, front, "Front card reminder");
  await expect(page.locator("#csIndexCardFitStatus")).toContainText("Fits vertically");
  await page.screenshot({ path: testInfo.outputPath("front-editor.png"), animations: "disabled", scale: "css" });

  await page.locator("#csIndexToolbarContext").getByRole("button", { name: "Back", exact: true }).click();
  const back = await addIndexSituation(page, /3rd and Medium/, "Back Situation");
  const backRow = back.locator(".cs-index-play").filter({ hasText: "Back Power" });
  await backRow.hover();
  await backRow.getByRole("button", { name: "Edit Ace Back Power", exact: true }).click();
  const note = page.getByRole("textbox", { name: "Cell Note" });
  await expect(note).toHaveValue("Back live note");
  await note.fill("Changed live from the card");
  await note.press("Enter");
  await page.keyboard.press("Escape");
  await expect(note).toBeHidden();
  await expect(back.locator(".cs-index-cell-note")).toHaveText("Changed live from the card");
  await addIndexWriteIn(page, back, "Back card reminder");
  await back.getByRole("button", { name: "Back card reminder" }).click();
  await fillIndexPrompt(page, "Edit write-in row", "Edited back card reminder");
  await expect(back.getByRole("button", { name: "Edited back card reminder" })).toBeVisible();

  const crowded = await addIndexSituation(page, "4th Down", "Capacity situation");
  const fitStatus = page.locator("#csIndexCardFitStatus");
  await expect(fitStatus).toContainText("Over the 4 × 6 print area");
  await expect(fitStatus).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("back-over-capacity.png"), animations: "disabled", scale: "css" });
  await crowded.getByRole("button", { name: "Manage Capacity situation" }).click();
  await page.getByRole("dialog", { name: "Manage situation" }).getByRole("button", { name: /Remove from card/ }).click();
  await expect(crowded).toHaveCount(0);
  await expect(fitStatus).toContainText("Fits vertically");

  await page.locator("#callsheet").getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Index Card Print Preview" });
  await expect(preview.locator("[data-card-side]")).toHaveCount(2);
  await expect(preview.locator('[data-card-side="front"]')).toContainText("Front card reminder");
  await expect(preview.locator('[data-card-side="back"]')).toContainText("Changed live from the card");
  await expect(preview.locator('[data-card-side="back"]')).toContainText("Edited back card reminder");
  await page.screenshot({ path: testInfo.outputPath("both-faces-preview.png"), animations: "disabled", scale: "css" });
  await preview.getByRole("button", { name: "Back", exact: true }).click();

  await page.locator("#callsheetFullSheetBtn").click();
  await expect(page.locator("#callSheetGrid")).toContainText("Changed live from the card");
  await expect(page.locator("#callSheetGrid")).not.toContainText("card reminder");
  expect(await page.evaluate(() => ({
    frontRows: callSheet["2nd-medium"].left.length,
    backRows: callSheet["3rd-medium"].left.length,
    crowdedRows: callSheet["4th-down"].left.length,
  }))).toEqual({ frontRows: 1, backRows: 1, crowdedRows: 72 });

  await page.reload();
  await goToTab(page, "callsheet");
  await page.locator("#callsheetIndexCardsBtn").click();
  await expect(front).toContainText("Front card reminder");
  await page.locator("#csIndexToolbarContext").getByRole("button", { name: "Back", exact: true }).click();
  await expect(back).toContainText("Edited back card reminder");
  await expect(back.locator(".cs-index-cell-note")).toHaveText("Changed live from the card");
});

test("Call Sheet Index Card library keeps keyboard focus through save, reopen and delete", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    const card = _csNewCard("Original card");
    card.front.push({ id: "fixture-front", label: "First look", manualRows: [{ id: "note-a", kind: "writein", label: "Front reminder" }] });
    card.back.push({ id: "fixture-back", label: "Last drive", manualRows: [{ id: "note-b", kind: "writein", label: "Back reminder" }] });
    callSheetSettings.indexCards = [card];
    saveCallSheetSettings();
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  const more = page.getByRole("button", { name: "More card actions" });
  const library = page.getByRole("dialog", { name: /Index Card Library/ });
  const openLibrary = async () => {
    await more.press("Enter");
    const open = page.getByRole("button", { name: /Open card library$/ });
    await expect(open).toBeVisible();
    await open.press("Enter");
    await expect(library).toBeVisible();
  };
  await openLibrary();
  await expect(library.getByRole("textbox", { name: "Index Card name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(library).toBeHidden();
  await expect(more).toBeFocused();

  await openLibrary();
  await library.getByRole("textbox", { name: "Index Card name" }).clear();
  await library.getByRole("button", { name: /Save & link/ }).click();
  await expect(page.locator(".toast")).toContainText("Give this Index Card a name");
  await library.getByRole("textbox", { name: "Index Card name" }).fill("Reusable Friday");
  await library.getByRole("button", { name: /Save & link/ }).click();
  await expect(library).toBeHidden();
  await expect(more).toBeFocused();
  await expect(page.locator(".cs-index-main-tabs").getByRole("button", { name: "Reusable Friday" })).toBeVisible();

  await page.reload();
  await goToTab(page, "callsheet");
  await page.locator("#callsheetIndexCardsBtn").click();
  await openLibrary();
  const saved = library.locator(".cs-index-library-item", { hasText: "Reusable Friday" });
  await saved.getByRole("button", { name: "Open linked card" }).click();
  await expect(library).toBeHidden();
  const namedTab = page.locator(".cs-index-main-tabs").getByRole("button", { name: "Reusable Friday" });
  await expect(namedTab).toHaveCount(1);
  await expect(namedTab).toBeFocused();
  await expect(page.locator("#callSheetGrid")).toContainText("Front reminder");

  await more.press("Enter");
  await page.getByRole("button", { name: /Delete card$/ }).press("Enter");
  await page.getByRole("dialog", { name: "Delete index card" }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(namedTab).toHaveCount(0);
  await page.locator("#callsheetFullSheetBtn").click();
  const actions = page.locator("#callsheet").getByRole("button", { name: "Actions", exact: true });
  const openFromFullSheet = async () => {
    await actions.click();
    await page.locator("#pageActionsSheet").getByRole("button", { name: /^Index Card Library\b/ }).click();
    await expect(library).toBeVisible();
  };
  await openFromFullSheet();
  await page.keyboard.press("Escape");
  await expect(library).toBeHidden();
  await expect(actions).toBeFocused();
  await openFromFullSheet();
  await saved.getByRole("button", { name: "Load & link" }).click();
  await expect(library).toBeHidden();
  await expect(page.locator("#callsheetIndexCardsBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(namedTab).toBeFocused();
  await expect(page.locator("#callSheetGrid")).toContainText("Front reminder");
  await page.locator("#csIndexToolbarContext").getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator("#callSheetGrid")).toContainText("Back reminder");

  await openLibrary();
  const remove = saved.getByRole("button", { name: "Delete Reusable Friday", exact: true });
  const confirm = page.getByRole("dialog", { name: "Delete saved card" });
  await remove.press("Enter");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(library).toBeVisible();
  await expect(saved).toHaveCount(0);
  await expect(library.getByText(/No saved Index Cards yet/)).toBeVisible();
  await expect(page.locator(".toast")).toContainText('Removed “Reusable Friday” from the library');
  await page.screenshot({ path: testInfo.outputPath("deleted-library-copy.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(library).toBeHidden();
  await expect(more).toBeFocused();
  await expect(page.locator("#callSheetGrid")).toContainText("Back reminder");
  expect(await page.evaluate(() => ({
    savedNames: storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, []).map((item) => item.name),
    working: callSheetSettings.indexCards.map((card) => ({ name: card.name, linked: Boolean(card.libraryId) })),
  }))).toEqual({ savedNames: [], working: [{ name: "Reusable Friday", linked: false }] });
});

test("replacing a saved Index Card keeps the earlier working card without a competing link", async ({ page }) => {
  const oldCardId = await page.evaluate(() => {
    const makeCard = (name, label) => {
      const card = _csNewCard(name);
      card.front.push({ id: "first-look", label });
      return card;
    };
    const earlier = makeCard("Friday calls", "Earlier situation");
    earlier.libraryId = "saved-friday";
    earlier.libraryName = earlier.name;
    const replacement = makeCard("Weekend draft", "Replacement situation");
    callSheetSettings.indexCards = [earlier, replacement];
    _csWriteWorkingRecord(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY, [{
      id: earlier.libraryId, name: earlier.name, card: _csSnapshotIndexCard(earlier),
    }]);
    saveCallSheetSettings();
    return earlier.id;
  });
  await page.locator("#callsheetIndexCardsBtn").click();
  await page.locator(".cs-index-main-tabs").getByRole("button", { name: "Weekend draft" }).click();
  const more = page.getByRole("button", { name: "More card actions" });
  const library = page.getByRole("dialog", { name: /Index Card Library/ });
  const openLibrary = async () => {
    await more.click();
    await page.getByRole("button", { name: /Open card library$/ }).click();
  };
  await openLibrary();
  await library.getByRole("textbox", { name: "Index Card name" }).fill("Friday calls");
  await library.getByRole("button", { name: /Save & link/ }).click();
  const choice = page.getByRole("dialog", { name: "Save Index Card" });
  await choice.getByRole("button", { name: "Update saved copy" }).click();
  await expect(library).toBeHidden();
  await expect(page.locator("#callSheetGrid")).toContainText("Replacement situation");

  await page.locator(`.cs-index-main-tabs [data-arg="${oldCardId}"]`).click();
  await expect(page.locator("#callSheetGrid")).toContainText("Earlier situation");
  await openLibrary();
  await expect(library.getByRole("heading", { name: "Save current card" })).toBeVisible();
  await library.getByRole("button", { name: /Save & link/ }).click();
  await choice.getByRole("button", { name: "Keep both" }).click();
  await expect(library).toBeHidden();
  const records = await page.evaluate(() => storageManager.get(STORAGE_KEYS.CALLSHEET_INDEX_CARD_LIBRARY).map((item) => ({
    id: item.id, situation: item.card.front[0].label,
  })));
  expect(records).toEqual([
    { id: expect.not.stringMatching(/^saved-friday$/), situation: "Earlier situation" },
    { id: "saved-friday", situation: "Replacement situation" },
  ]);
});
