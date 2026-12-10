const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const variant = { id: "format-heavy-21", personnel: "21", overrides: {
  formation: "2 Wing", formTag1: "Under", formTag2: "Tight", shift: "Slide", motion: "Orbit",
  protection: "Diamond", lineCall: "Heavy Bob",
} };
const play = {
  id: "wristband-format-counter", mediaId: "play:wristband-format-counter", personnel: "11", type: "Run",
  formation: "Ace", formTag1: "Wide", shift: "Bump", motion: "Jet", protection: "Solid", play: "Counter Five",
  lineCall: "Base Bob", respQ: "Read the edge", personnelVariants: [variant],
};
const colorPlay = {
  id: "wristband-format-color", formation: "Trips", play: "Color Check", personnel: "Blue",
  personnelVariants: [{ id: "format-red", personnel: "Red", overrides: {} }],
};
const cell = (page, index) => page.locator(`#wristbandGrid [data-cell-idx="${index}"]`);
const popup = (page) => page.locator("#cellPopupOverlay");
const preview = (page) => page.getByRole("dialog", { name: /wristband print preview/i });

async function openAction(page, name) {
  await page.locator('#wristband [data-action="openPageActions"]:visible').press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name }).press("Enter");
}

async function openDisplay(page) {
  await openAction(page, /^Display Options\b/);
  const dialog = page.getByRole("dialog", { name: "Display Options", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function addRedPersonnel(page) {
  await cell(page, 4).press("Enter");
  await popup(page).getByRole("checkbox", { name: "Red", exact: true }).check();
  await popup(page).locator("#cellPopupApplyBtn").press("Enter");
  await expect(popup(page)).toBeHidden();
}

async function saveAndReload(page, name) {
  await page.getByTestId("save-wristband").press("Enter");
  const save = page.getByRole("dialog", { name: "Save Wristband As", exact: true });
  await save.getByRole("textbox").fill(name);
  await save.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(save).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
  const landing = page.locator('#wristband [data-action="openSavedWristbandManager"]:visible');
  if (await landing.isVisible()) await landing.press("Enter");
  else await openAction(page, /^Load$/);
  const library = page.locator("#wbSavedManagerOverlay");
  await library.locator(".saved-script-card", { hasText: name }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(library).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
}

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop wristband workspace.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await page.addInitScript(() => {
    window.print = () => {
      const mode = document.body.dataset.printMode;
      const container = document.getElementById(mode === "wristband" ? "wristbandPrintCards" : "playerCardPrintContent");
      window.__auditPrintedWristband = { mode, calls: [...container.querySelectorAll(".cell-play")].map((entry) => entry.textContent) };
    };
  });
  const login = await context.request.post("/auth/login", { data: { username: "coach", password: "local-test" } });
  expect(login.ok()).toBe(true);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await page.evaluate(async ([source, marker]) => {
    plays = [source, marker];
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
  }, [play, colorPlay]);
  await goToTab(page, "wristband");
  await page.locator('#wristband [data-action="startClassicWristband"][data-arg="2"]').click();
  await page.evaluate(([source, marker, variantId]) => {
    // Use the numbered effective snapshot carried by Script-to-Wristband transfer.
    const snapshot = { ...getEffectivePlayVariant(source, variantId), playbookId: source.id, playTag1: "Steady" };
    const data = createEmptyWristbandCardData();
    data[0] = snapshot;
    data[2] = { ...snapshot };
    data[4] = marker;
    wristbandCards = [{ id: "wristband-format-audit", name: "Audit Card", data }];
    cellCustomizations = {};
    currentCardIndex = 0;
    refreshWristbandCardView();
  }, [play, colorPlay, variant.id]);
});

test("Classic component formatting and local order keep the saved personnel call in print", async ({ page }, testInfo) => {
  const settings = await openDisplay(page);
  await settings.getByRole("radio", { name: "Minimal", exact: true }).check();
  await expect(cell(page, 4)).not.toContainText("🔵");
  await settings.getByRole("radio", { name: "Standard", exact: true }).check();
  await expect(cell(page, 4)).toContainText("🔵");
  await settings.getByRole("radio", { name: "Full", exact: true }).check();
  await expect(cell(page, 4)).toContainText("🟦");
  await settings.getByRole("checkbox", { name: "ALL CAPS", exact: true }).check();
  await settings.getByRole("checkbox", { name: "Shorten Formation", exact: true }).check();
  await settings.getByRole("checkbox", { name: "Shorten Formation Tags", exact: true }).check();
  await settings.getByRole("checkbox", { name: /^Join Number to Formation/ }).check();
  const shortenAll = settings.getByRole("checkbox", { name: "Remove Vowels", exact: true });
  await shortenAll.check();
  await expect(cell(page, 0).locator(".wristband-play-name")).toHaveText("CNTR FV");
  await shortenAll.uncheck();
  const lineCall = settings.getByRole("checkbox", { name: "Show [Line Call]", exact: true });
  await lineCall.uncheck();
  await expect(cell(page, 0).locator(".line-call")).toHaveCount(0);
  await lineCall.check();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  for (const index of [0, 2]) {
    await expect(cell(page, index)).toContainText("🍑");
    await expect(cell(page, index)).toContainText("2WNG TGHT SLIDE ORBIT DIAMOND COUNTER FIVE STEADY");
    await expect(cell(page, index).locator(".text-danger b")).toHaveText("SLIDE");
    await expect(cell(page, index).locator(".text-danger i")).toHaveText("ORBIT");
    await expect(cell(page, index).locator(".line-call")).toHaveText("[HEAVY BOB]");
  }

  await cell(page, 2).press("Enter");
  await expect(popup(page).getByRole("button", { name: /^Motion word Orbit:/ })).toBeVisible();
  await popup(page).locator("#cellComponentVowelControls").getByRole("checkbox", { name: "Shift", exact: true }).check();
  await popup(page).getByRole("button", { name: "Reorder cell components" }).press("Enter");
  const order = page.getByRole("dialog", { name: "Reorder Cell Components", exact: true });
  await expect(order.locator(".order-value")).toContainText(["Formation: 2WNG"]);
  const movePlay = order.getByRole("button", { name: /^Move Play: .* up$/ });
  for (let move = 0; move < 3; move++) await movePlay.press("Enter");
  await order.getByRole("button", { name: /Save Order/ }).press("Enter");
  await expect(order).toBeHidden();
  await popup(page).locator("#cellPopupApplyBtn").press("Enter");
  await expect(popup(page)).toBeHidden();

  const reordered = /2WNG.*TGHT.*COUNTER FIVE.*SLD.*ORBIT.*DIAMOND.*STEADY.*HEAVY BOB/;
  const original = /2WNG.*TGHT.*SLIDE.*ORBIT.*DIAMOND.*COUNTER FIVE.*STEADY.*HEAVY BOB/;
  await expect(cell(page, 2)).toContainText(reordered);
  await expect(cell(page, 2)).toHaveAttribute("aria-label", /^Wristband number 13, 21 /);
  await expect(cell(page, 0)).toContainText(original);

  await addRedPersonnel(page);
  await expect(cell(page, 4).locator(".cell-play-text")).toContainText(/🟦\s*🟥/);

  await saveAndReload(page, "Audit Classic Formatter");
  await expect(cell(page, 2)).toContainText(reordered);
  await expect(cell(page, 0)).toContainText(original);
  await expect(cell(page, 2).locator(".text-danger b")).toHaveText("SLD");
  await expect(cell(page, 2).locator(".text-danger i")).toHaveText("ORBIT");

  await openAction(page, /^Print$/);
  await expect(preview(page)).toBeVisible();
  const warning = preview(page).locator("#wbPrintPreviewWarnings");
  await expect(warning).not.toContainText("clipped");
  await expect(preview(page).locator("#wbPrintPreviewCanvas .wb-print-wrap-call")).toHaveText([original, reordered]);
  await page.screenshot({ path: testInfo.outputPath("classic-standard-wrapped-calls.png"), animations: "disabled", scale: "css" });
  await preview(page).getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(preview(page)).toBeHidden();

  // Merged calls also keep their formatting on direct index-card stock.
  for (const index of [0, 2]) {
    await cell(page, index).press("Enter");
    await popup(page).getByRole("button", { name: "Merge with next cell", exact: true }).press("Enter");
    await expect(popup(page)).toBeHidden();
  }
  await openAction(page, /^Print$/);
  await expect(preview(page)).toBeVisible();
  await preview(page).getByRole("combobox", { name: "Card Size", exact: true }).selectOption("indexCardDirect");
  await preview(page).locator("#wbPrintFontAdjustSelect").selectOption("-1.5");
  await expect(warning).not.toContainText("clipped on the previewed card");
  const calls = preview(page).locator("#wbPrintPreviewCanvas .wristband-cell.filled .cell-play");
  await expect(calls).toHaveText([original, reordered, /🟦\s*🟥.*COLOR CHECK/]);
  await expect.poll(() => calls.evaluateAll((entries) => entries.every((entry) => {
    const bounds = entry.closest(".wristband-cell").getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(entry);
    return Array.from(text.getClientRects()).every((line) => line.left >= bounds.left - 1 && line.right <= bounds.right + 1);
  })), { message: "Full formatted calls fit the selected 6 × 4 stock and text size" }).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("classic-formatters-print.png"), animations: "disabled", scale: "css" });
  await preview(page).getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => window.__auditPrintedWristband)).toEqual({
    mode: "wristband", calls: expect.arrayContaining([expect.stringMatching(original), expect.stringMatching(reordered), expect.stringMatching(/🟦\s*🟥.*COLOR CHECK/)]),
  });
});

test("Player Line Call Only keeps filled and standalone write-ins through save and print", async ({ page }, testInfo) => {
  const settings = await openDisplay(page);
  await settings.getByRole("checkbox", { name: "ALL CAPS", exact: true }).check();
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    // Older records may carry a write-in in a slot without an assigned play.
    cellCustomizations["0-1"] = { customWriteIn: "Count motion", componentNoVowels: ["write-in"] };
    refreshWristbandCardView();
  });
  await cell(page, 0).press("Enter");
  await popup(page).getByRole("textbox", { name: /^Custom Write-In/ }).fill("Alert over");
  await popup(page).locator("#cellComponentVowelControls").getByRole("checkbox", { name: "Custom Write-In", exact: true }).check();
  await popup(page).locator("#cellPopupApplyBtn").press("Enter");
  await expect(popup(page)).toBeHidden();
  await expect(cell(page, 0).locator(".cell-write-in")).toHaveText("ALRT VR");
  await expect(cell(page, 1).locator(".cell-write-in")).toHaveText("CNT MTN");
  await openAction(page, /^Switch Format\b/);
  await expect(page.locator("#wristbandGrid")).toHaveClass(/pc-grid-active/);
  await expect(cell(page, 0).locator(".cell-write-in")).toHaveText("ALRT VR");
  await expect(cell(page, 1).locator(".cell-write-in")).toHaveText("CNT MTN");

  await page.locator("#pcLineCallOnly").check();
  await addRedPersonnel(page);
  const assertPlayerCalls = async () => {
    for (const index of [0, 2]) {
      await expect(cell(page, index).locator(".line-call-only")).toHaveText("HEAVY BOB");
      await expect(cell(page, index)).not.toContainText("COUNTER FIVE");
    }
    await expect(cell(page, 0).locator(".cell-write-in")).toHaveText("ALRT VR");
    await expect(cell(page, 1).locator(".cell-write-in")).toHaveText("CNT MTN");
    await expect(cell(page, 2).locator(".cell-write-in")).toHaveCount(0);
    await expect(cell(page, 4).locator(".cell-play-text")).toContainText(/🔵\s*🔴\s*NO LINE CALL/);
  };
  await assertPlayerCalls();
  await saveAndReload(page, "Audit Player Formatter");
  await expect(page.locator("#pcLineCallOnly")).toBeChecked();
  await assertPlayerCalls();

  await openAction(page, /^Print$/);
  await expect(preview(page)).toBeVisible();
  await preview(page).getByRole("combobox", { name: "Layout", exact: true }).selectOption("player-one");
  const canvas = preview(page).locator("#wbPrintPreviewCanvas");
  await expect(canvas.locator(".line-call-only").first()).toHaveText("HEAVY BOB");
  await expect(canvas.locator(".cell-write-in")).toHaveText(["ALRT VR", "CNT MTN"]);
  await expect(canvas).toContainText(/🔵\s*🔴\s*NO LINE CALL/);
  await expect(canvas).not.toContainText("COUNTER FIVE");
  await page.screenshot({ path: testInfo.outputPath("player-line-call-write-ins-print.png"), animations: "disabled", scale: "css" });
  await preview(page).getByRole("button", { name: "Print", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => window.__auditPrintedWristband)).toEqual({
    mode: "playerCards", calls: expect.arrayContaining([expect.stringMatching(/HEAVY BOB.*ALRT VR/), "CNT MTN"]),
  });
});
