const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const landing = (page) => page.locator("#wbTypeChoice");
const grid = (page) => page.locator("#wristbandGrid");
const cell = (page, index) => grid(page).locator(`[data-cell-idx="${index}"]`);
const tab = (page, name) => page.getByRole("tablist", { name: "Wristband cards" }).getByRole("tab", { name });
const actions = (page) => page.locator('#wristband [data-action="openPageActions"]:visible');
const colorsTrigger = (page) => page.locator('#wristband [data-action="openWbColorsModal"]');
const colors = (page) => page.getByRole("dialog", { name: "Colors", exact: true });
const logo = (page) => page.getByRole("dialog", { name: "School Logo Wristband Card", exact: true });
const logoPreview = (page) => logo(page).locator("#wbLogoCardPreview");
const logoTrigger = (page) => page.locator('#pcModeBar [data-action="openWbLogoCardModal"]');

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable desktop Wristband workspace.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ body: "", contentType: "text/css" }));
  await login(page, { role: "coach", username: "coach" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "wristband");
});

async function openAction(page, name) {
  await actions(page).press("Enter");
  await page.locator("#pageActionsSheet").getByRole("button", { name, exact: typeof name === "string" }).press("Enter");
}

async function seedCards(page) {
  await landing(page).getByRole("button", { name: /3-Column Wristband/ }).press("Enter");
  await page.evaluate(() => {
    const opening = createEmptyWristbandCardData();
    opening[0] = { id: "appearance-call", play: "Opening Sweep", formation: "Trips", personnel: "11", type: "Run" };
    wristbandCards = [
      { id: "appearance-filled", name: "Opening", data: opening },
      { id: "appearance-empty", name: "Empty", data: createEmptyWristbandCardData() },
    ];
    currentCardIndex = 0;
    cellCustomizations = {};
    refreshWristbandCardView();
  });
}

async function reloadSaved(page, name) {
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "wristband");
  const landingLibrary = page.locator('#wristband [data-action="openSavedWristbandManager"]:visible');
  if (await landingLibrary.isVisible()) await landingLibrary.press("Enter");
  else await openAction(page, "Load");
  const library = page.locator("#wbSavedManagerOverlay");
  await library.locator(".saved-script-card", { hasText: name }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(library).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
}

async function openColors(page) {
  await colorsTrigger(page).press("Enter");
  await expect(colors(page)).toBeVisible();
}

async function closeColors(page) {
  await colors(page).getByRole("button", { name: "Close wristband settings" }).press("Enter");
  await expect(colors(page)).toBeHidden();
}

test("Header swatch, card and column colors, number style and text size persist and reset", async ({ page }, testInfo) => {
  await seedCards(page);
  const font = (container) => container.getByRole("combobox", { name: "Text size" });
  const number = () => colors(page).getByRole("combobox", { name: "Numbers" });
  const sizeBefore = await cell(page, 0).locator(".cell-play").evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  const defaultFill = await cell(page, 0).evaluate((element) => getComputedStyle(element).backgroundColor);
  const blue = () => colors(page).getByRole("button", { name: "Blue", exact: true });
  await openColors(page);
  await blue().press("Enter");
  await expect(blue()).toHaveClass(/\bactive\b/);
  await expect(grid(page).getByRole("rowheader", { name: "A11", exact: true })).toHaveCSS("background-color", "rgb(0, 123, 255)");
  await colors(page).getByRole("button", { name: "Light Green", exact: true }).press("Enter");
  await expect(cell(page, 0)).toHaveCSS("background-color", "rgb(212, 237, 218)");
  await colors(page).getByRole("button", { name: "Tint", exact: true }).press("Enter");
  await colors(page).getByLabel("Column 2 color").fill("#982238");
  await colors(page).getByRole("button", { name: "All cards", exact: true }).press("Enter");
  await expect(cell(page, 1)).toHaveCSS("background-color", "rgb(152, 34, 56)");
  await number().selectOption("continuous");
  await font(colors(page)).selectOption("-1.5");
  await expect.poll(() => cell(page, 0).locator(".cell-play").evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeLessThan(sizeBefore);
  await closeColors(page);

  const name = "Appearance audit";
  await page.getByTestId("save-wristband").press("Enter");
  const save = page.getByRole("dialog", { name: "Save Wristband As", exact: true });
  await save.getByRole("textbox").fill(name);
  await save.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(save).toBeHidden();
  await reloadSaved(page, name);
  await openColors(page);
  await expect(blue()).toHaveClass(/\bactive\b/, { timeout: 3500 });
  await expect(blue()).toHaveAttribute("aria-pressed", "true");
  await expect(colors(page).getByRole("button", { name: "Light Green" })).toHaveAttribute("aria-pressed", "true");
  await expect(colors(page).getByLabel("Column 2 color")).toHaveValue("#982238");
  await expect(font(colors(page))).toHaveValue("-1.5");
  await expect(number()).toHaveValue("continuous");

  const scheme = colors(page).getByRole("combobox", { name: "Scheme" });
  await scheme.selectOption("war-eagles");
  await expect(scheme).toHaveValue("war-eagles");
  await blue().press("Enter");
  await expect(scheme).toHaveValue("");
  await scheme.selectOption("war-eagles");
  await scheme.selectOption("");
  await expect(colors(page).getByRole("button", { name: "No header fill" })).toHaveAttribute("aria-pressed", "true");
  await colors(page).getByRole("button", { name: "No card fill" }).press("Enter");
  await colors(page).getByRole("button", { name: "Clear", exact: true }).press("Enter");
  await font(colors(page)).selectOption("0");
  await closeColors(page);
  await expect(cell(page, 0)).toHaveCSS("background-color", defaultFill);
  await expect.poll(() => cell(page, 0).locator(".cell-play").evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBe(sizeBefore);

  await tab(page, /^Empty/).press("Enter");
  await expect(cell(page, 0)).toHaveAccessibleName(/71, empty/);
  await expect(cell(page, 1)).toHaveCSS("background-color", "rgb(152, 34, 56)");
  await openColors(page);
  await number().selectOption("letters");
  await colors(page).getByRole("button", { name: "Clear", exact: true }).press("Enter");
  await colors(page).getByRole("button", { name: "No card fill" }).press("Enter");
  await closeColors(page);
  await expect(cell(page, 0)).toHaveAccessibleName(/B11, empty/);
  await expect(cell(page, 1)).toHaveCSS("background-color", defaultFill);
  await page.getByTestId("save-wristband").press("Enter");
  await expect(page.locator(".toast")).toContainText('"Appearance audit" updated!');
  await reloadSaved(page, name);
  await expect(tab(page, /^Empty/)).toHaveAttribute("aria-selected", "true");
  await expect(cell(page, 0)).toHaveAccessibleName(/B11, empty/);
  await page.screenshot({ path: testInfo.outputPath("empty-card-reset.png"), animations: "disabled", scale: "css" });
  await tab(page, /^Opening/).press("Enter");
  await expect(cell(page, 0)).toContainText("Opening Sweep");
  await expect(cell(page, 0)).toHaveCSS("background-color", defaultFill);
  await openAction(page, "Print");
  const preview = page.locator("#wbPrintPreviewOverlay");
  await expect(preview).toBeVisible();
  await expect(font(preview)).toHaveValue("0");
  await expect(preview.locator("#wbPrintPreviewCanvas")).toContainText("A11");
});

test("Colors returns focus on close, survives a fast reopen, and only shows applicable Player controls", async ({ page }, testInfo) => {
  await seedCards(page);
  await openColors(page);
  const close = colors(page).getByRole("button", { name: "Close wristband settings" });
  await expect(close).toBeFocused({ timeout: 3500 });
  await page.keyboard.press("Escape");
  await expect(colorsTrigger(page)).toBeFocused();
  await colorsTrigger(page).press("Enter");
  await expect(close).toBeFocused();
  await colors(page).getByRole("button", { name: "Tint", exact: true }).press("Enter");
  await expect(colors(page).getByLabel("Column 1 color")).toHaveValue("#dbeafe");
  await closeColors(page);
  await expect(colorsTrigger(page)).toBeFocused();

  await openAction(page, "Switch Format");
  await expect(grid(page)).toHaveClass(/pc-grid-active/);
  await openAction(page, /^Appearance\b/);
  await expect(colors(page)).toBeVisible();
  await expect(colors(page).locator("#wbColumnColors")).toBeHidden();
  await expect(colors(page).getByRole("button", { name: "Blue", exact: true })).toBeVisible();
  await expect(colors(page).getByRole("combobox", { name: "Text size" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("player-colors.png"), animations: "disabled", scale: "css" });
  await closeColors(page);
  await expect(actions(page)).toBeFocused();
  await openAction(page, "Switch Format");
  await expect(grid(page)).not.toHaveClass(/pc-grid-active/);
  await openColors(page);
  await expect(colors(page).getByLabel("Column 1 color")).toHaveValue("#dbeafe");
});

async function pngFixture(page, name, color) {
  const data = await page.evaluate((color) => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const painter = canvas.getContext("2d");
    painter.fillStyle = color;
    painter.fillRect(105, 10, 38, 24);
    painter.fillRect(120, 18, 10, 48);
    return canvas.toDataURL("image/png").split(",")[1];
  }, color);
  return { name, mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

async function uploadLogo(page, fixture) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    logo(page).getByRole("button", { name: "Upload Logo", exact: true }).click(),
  ]);
  await chooser.setFiles(fixture);
}

test("Logo Card uploads, fits and centers artwork, restores focus, and removes only on confirmation", async ({ page }, testInfo) => {
  await landing(page).getByRole("button", { name: /Player Wristband/ }).press("Enter");
  await logoTrigger(page).click();
  const upload = logo(page).getByRole("button", { name: "Upload Logo", exact: true });
  const remove = logo(page).getByRole("button", { name: "Remove Saved Logo", exact: true });
  const print = logo(page).getByRole("button", { name: "Print 3 Copies", exact: true });
  await expect(logoPreview(page)).toHaveText("Upload Logo");
  await expect(print).toBeDisabled();
  await expect(upload).toBeFocused({ timeout: 3500 });
  await expect(remove).toBeDisabled();
  await uploadLogo(page, await pngFixture(page, "Navy emblem.png", "#16366b"));
  const image = logoPreview(page).getByRole("img", { name: "Navy emblem.png" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((node) => [node.naturalWidth, node.naturalHeight])).toEqual([1500, 867]);
  await expect(print).toBeEnabled();

  const smart = logo(page).getByRole("checkbox", { name: /Smart center logo/ });
  await smart.uncheck();
  await expect.poll(() => image.evaluate((node) => [node.naturalWidth, node.naturalHeight])).toEqual([160, 90]);
  await expect(image).toHaveCSS("object-fit", "contain");
  await logo(page).getByRole("radio", { name: /Fill the card/ }).check();
  await expect(image).toHaveCSS("object-fit", "cover");
  await logo(page).getByRole("radio", { name: /Fit whole logo/ }).check();
  await expect(image).toHaveCSS("object-fit", "contain");
  await smart.check();
  await expect.poll(() => image.evaluate((node) => node.naturalWidth)).toBe(1500);
  await page.screenshot({ path: testInfo.outputPath("logo-smart-center.png"), animations: "disabled", scale: "css" });

  await page.evaluate(() => {
    window.__logoPrint = [];
    window.print = () => {
      const cards = [...document.querySelectorAll("#playerCardPrintContent .wb-logo-print-card")];
      window.__logoPrint.push({
        count: cards.length,
        width: document.body.style.getPropertyValue("--wristband-print-width"),
        height: document.body.style.getPropertyValue("--wristband-print-height"),
        centered: cards.every((card) => card.classList.contains("wb-logo-smart-centered")),
      });
    };
  });
  await logo(page).getByRole("button", { name: "Print 1 / Page", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__logoPrint)).toEqual([
    { count: 1, width: "4.5in", height: "2.6in", centered: true },
  ]);
  await print.click();
  await expect.poll(() => page.evaluate(() => window.__logoPrint)).toEqual([
    { count: 1, width: "4.5in", height: "2.6in", centered: true },
    { count: 3, width: "4.5in", height: "2.6in", centered: true },
  ]);
  await expect(page.locator("body")).not.toHaveAttribute("data-print-mode", "playerCards");

  await logo(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(logo(page)).toBeHidden();
  await expect(logoTrigger(page)).toBeFocused();
  await openAction(page, "Logo Card");
  await expect(image).toBeVisible();
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "Remove Logo Card", exact: true });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  await expect(image).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(logo(page)).toBeHidden();
  await expect(actions(page)).toBeFocused();

  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "wristband");
  const playerChoice = landing(page).getByRole("button", { name: /Player Wristband/ });
  if (await playerChoice.isVisible()) await playerChoice.press("Enter");
  await logoTrigger(page).press("Enter");
  await expect(image).toBeVisible();
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(logoPreview(page)).toHaveText("Upload Logo");
  await expect(print).toBeDisabled();
  await expect(remove).toBeDisabled();
  await expect(upload).toBeFocused();
});

test("A delayed Smart Center cannot restore removed artwork or overwrite a newer logo", async ({ page }) => {
  await landing(page).getByRole("button", { name: /Player Wristband/ }).press("Enter");
  await logoTrigger(page).press("Enter");
  await page.evaluate(() => {
    const process = window._createWbSmartCenteredLogoDataUrl;
    window.__logoRace = { armed: true, pending: false, finished: false };
    window._createWbSmartCenteredLogoDataUrl = async (dataUrl) => {
      const gate = window.__logoRace;
      if (!gate.armed) return process(dataUrl);
      gate.armed = false;
      gate.pending = true;
      await new Promise((resolve) => { gate.release = resolve; });
      const centered = await process(dataUrl);
      gate.pending = false;
      gate.finished = true;
      return centered;
    };
  });

  await uploadLogo(page, await pngFixture(page, "Old red.png", "#bf2338"));
  await expect.poll(() => page.evaluate(() => window.__logoRace.pending)).toBe(true);
  await logo(page).getByRole("button", { name: "Remove Saved Logo", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Remove Logo Card", exact: true }).getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(logoPreview(page)).toHaveText("Upload Logo");
  await page.evaluate(() => window.__logoRace.release());
  await expect.poll(() => page.evaluate(() => window.__logoRace.finished)).toBe(true);
  await expect(logoPreview(page)).toHaveText("Upload Logo", { timeout: 3500 });
  await expect(logo(page).getByRole("button", { name: "Print 3 Copies", exact: true })).toBeDisabled();

  await page.evaluate(() => { window.__logoRace = { armed: true, pending: false, finished: false }; });
  await uploadLogo(page, await pngFixture(page, "Slow green.png", "#1f7a4c"));
  await expect.poll(() => page.evaluate(() => window.__logoRace.pending)).toBe(true);
  await uploadLogo(page, await pngFixture(page, "Current blue.png", "#1263a1"));
  const current = logoPreview(page).getByRole("img", { name: "Current blue.png" });
  await expect.poll(() => current.evaluate((node) => node.naturalWidth)).toBe(1500);
  const source = await current.getAttribute("src");
  await page.evaluate(() => window.__logoRace.release());
  await expect.poll(() => page.evaluate(() => window.__logoRace.finished)).toBe(true);
  await expect(current).toHaveAttribute("src", source);
});
