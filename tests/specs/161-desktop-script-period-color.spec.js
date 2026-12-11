const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const target = { id: "audit-color-target", label: "Pressure Color" };
const neighbor = { id: "audit-color-neighbor", label: "Pressure Color Walkthrough" };
const practice = "Period Color Audit";
const customColor = "#c1d7b1";
const customRgb = "rgb(193, 215, 177)";
const schemeColor = "#9e1b32";
const schemeRgb = "rgb(158, 27, 50)";
const schemeId = "iron-tide";
const header = (page, { label }) => page.getByRole("region", { name: `${label} period`, exact: true });
const paletteButton = (page, period) => header(page, period).getByRole("button", { name: `Choose color for ${period.label}`, exact: true });
const palette = (page, { label }) => page.getByRole("dialog", { name: `${label} color`, exact: true });
const actions = (page) => page.locator("#script .page-actions-open-btn");
const sheet = (page) => page.getByRole("dialog", { name: "Practice Script actions", exact: true });
const scheme = (page) => page.locator("#scriptColorSchemeSelect");
const timelineColor = (page, { id }) => page.locator(`#scriptTimeline [data-period-id="${id}"] .script-timeline-color`);

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

async function expectLiveColor(page, period, rgb) {
  await expect(header(page, period).locator(".period-header")).toHaveCSS("background-color", rgb);
  await expect(timelineColor(page, period)).toHaveCSS("background-color", rgb);
}

async function applyScheme(page) {
  await actions(page).press("Enter");
  await sheet(page).getByRole("button", { name: /^Display/ }).press("Enter");
  await page.getByRole("dialog", { name: "Script Display", exact: true }).getByLabel(/Print Color/).selectOption(schemeId);
  await page.keyboard.press("Escape");
  await expectLiveColor(page, target, schemeRgb);
  await expectLiveColor(page, neighbor, schemeRgb);
}

async function inspectPrint(page, targetRgb, neighborRgb) {
  await actions(page).press("Enter");
  await sheet(page).getByRole("button", { name: "Print", exact: true }).press("Enter");
  const preview = page.locator(".print-preview-overlay");
  await expect(preview).toBeVisible();
  const periodPrint = (period) => preview.locator(".print-period-header").filter({
    has: page.getByText(period.label, { exact: true }),
  });
  await expect(periodPrint(target).locator("td")).toHaveCSS("background-color", targetRgb);
  await expect(periodPrint(neighbor).locator("td")).toHaveCSS("background-color", neighborRgb);
  return preview;
}

async function inspectStoredColors(page, expectedColors) {
  const stored = await page.evaluate(({ practice }) => {
    const saved = getSavedScripts({ repair: false }).find((candidate) => candidate.name === practice);
    return saved?.plays.filter((item) => item.isSeparator).map(({ id, color }) => [id, color.toLowerCase()]);
  }, { practice });
  expect(stored).toEqual(expectedColors);
}

test.beforeEach(async ({ baseURL, page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses the disposable desktop Script workspace.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await page.addInitScript(() => {
    window.print = () => {
      window.dispatchEvent(new Event("beforeprint"));
      window.__scriptColorPrintRequested = true;
    };
  });
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(({ target, neighbor }) => {
    script = [
      { ...target, isSeparator: true, minutes: 8, color: "#0b2f63" },
      { id: "audit-color-run", formation: "Bunch", play: "Pressure Counter", type: "Run", reps: 3 },
      { ...neighbor, isSeparator: true, minutes: 12, color: "#007c7a" },
      { id: "audit-color-pass", formation: "Trips", play: "Walkthrough Mesh", type: "Pass", reps: 2 },
    ];
    renderScript();
  }, { target, neighbor });
  await page.getByRole("textbox", { name: "Practice Title" }).fill(practice);
  await page.locator("#scriptDate").fill("2026-12-11");
});

test("Custom period color commits the chosen value through timeline, print, and a reopened saved Script", async ({ page }, info) => {
  await applyScheme(page);
  const trigger = paletteButton(page, target);
  const dialog = palette(page, target);
  const input = dialog.getByLabel("Custom period color", { exact: true });
  await trigger.press("Enter");
  await expect(input).toHaveAttribute("type", "color");
  await expect(input).toHaveValue(schemeColor);
  await input.focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(scheme(page)).toHaveValue(schemeId);
  await expectLiveColor(page, target, schemeRgb);

  await page.locator("#scriptName").focus();
  await trigger.click();
  await expect(input).toBeVisible();
  await page.screenshot({ path: info.outputPath("existing-period-custom-color.png"), animations: "disabled", scale: "css" });
  await input.fill(customColor);
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(scheme(page)).toHaveValue("");
  await expectLiveColor(page, target, customRgb);
  await expectLiveColor(page, neighbor, schemeRgb);
  await expect(header(page, target).locator(".period-header")).toHaveCSS("color", "rgb(51, 51, 51)");
  await expect(header(page, target)).toHaveCSS("border-left-color", customRgb);
  const preview = await inspectPrint(page, customRgb, schemeRgb);
  await page.screenshot({ path: info.outputPath("custom-period-print-preview.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(actions(page)).toBeFocused();

  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast.show")).toContainText(practice);
  const expected = [[target.id, customColor], [neighbor.id, schemeColor]];
  await inspectStoredColors(page, expected);
  await page.reload();
  await expect(page.locator("body.app-ready")).toBeAttached();
  await goToTab(page, "script");
  await actions(page).press("Enter");
  await sheet(page).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Load practice script", exact: true }).getByRole("button", { name: new RegExp(practice) }).first().click();
  await expectLiveColor(page, target, customRgb);
  await expectLiveColor(page, neighbor, schemeRgb);
  await expect(scheme(page)).toHaveValue("");
  await inspectStoredColors(page, expected);
  const reopened = await inspectPrint(page, customRgb, schemeRgb);
  await reopened.locator("#ppPrintBtn").press("Enter");
  const frame = page.locator("iframe.isolated-print-frame");
  await expect.poll(() => frame.evaluate((element) => element.contentWindow.__scriptColorPrintRequested)).toBe(true);
  await page.emulateMedia({ media: "print" });
  const paper = frame.contentFrame().locator(".script-preview");
  await expect(paper.locator(".print-period-header td").first()).toHaveCSS("background-color", customRgb);
  await expect(paper.locator(".print-period-header td").last()).toHaveCSS("background-color", schemeRgb);
  await page.emulateMedia({ media: "screen" });
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(actions(page)).toBeFocused();
});

test("Undo and Redo restore the custom period change together with its active print scheme", async ({ page }) => {
  await applyScheme(page);
  await paletteButton(page, target).press("Enter");
  await palette(page, target).getByLabel("Custom period color", { exact: true }).fill(customColor);
  await expectLiveColor(page, target, customRgb);
  await expect(scheme(page)).toHaveValue("");
  const minutes = header(page, target).getByRole("spinbutton", { name: `Minutes for ${target.label}`, exact: true });
  await minutes.fill("11");
  await minutes.press("Tab");
  await actions(page).press("Enter");
  await sheet(page).getByRole("button", { name: "Workspace Tools" }).press("Enter");
  const tools = page.getByRole("dialog", { name: "Workspace tools" });
  await tools.locator('details[data-script-tools-section="history"] summary').press("Enter");
  const undo = tools.getByRole("button", { name: "Undo", exact: true });
  const redo = tools.getByRole("button", { name: "Redo", exact: true });
  await undo.press("Enter");
  await expect(minutes).toHaveValue("8");
  await expectLiveColor(page, target, customRgb);
  await expect(scheme(page)).toHaveValue("");
  await undo.press("Enter");
  await expectLiveColor(page, target, schemeRgb);
  await expectLiveColor(page, neighbor, schemeRgb);
  await expect(scheme(page)).toHaveValue(schemeId);
  expect(await page.evaluate(() => getActiveColorPreset()?.id || "")).toBe(schemeId);
  await redo.press("Enter");
  await expectLiveColor(page, target, customRgb);
  await expectLiveColor(page, neighbor, schemeRgb);
  await expect(scheme(page)).toHaveValue("");
  expect(await page.evaluate(() => getActiveColorPreset())).toBeNull();
  await redo.press("Enter");
  await expect(minutes).toHaveValue("11");
  await expectLiveColor(page, target, customRgb);
});

test("The custom color stays with the chosen period when its row moves while the palette is open", async ({ page }) => {
  await paletteButton(page, target).press("Enter");
  const dialog = palette(page, target);
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    // Simulate a workbench update moving the two existing period ranges.
    script.push(...script.splice(0, 2));
    renderScript();
  });
  await dialog.getByLabel("Custom period color", { exact: true }).fill(customColor);
  await expect(dialog).toBeHidden();
  await expectLiveColor(page, target, customRgb);
  await expectLiveColor(page, neighbor, "rgb(0, 124, 122)");
  await expect(paletteButton(page, target)).toBeFocused();

  await paletteButton(page, target).press("Enter");
  await page.evaluate(() => {
    script.splice(2, 2);
    renderScript();
  });
  await dialog.getByLabel("Custom period color", { exact: true }).fill("#4f7823");
  await expect(dialog).toBeHidden();
  await expect(header(page, neighbor).locator(".period-header")).toHaveCSS("background-color", "rgb(0, 124, 122)");
  await expect(page.locator("#scriptTimeline")).toBeHidden();
  await expect(page.locator("#scriptName")).toBeFocused();
  await expect(page.locator(".toast.show")).toContainText("This period is no longer in the script.");
});
