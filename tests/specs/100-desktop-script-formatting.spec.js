const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a disposable loopback script and wristband.");

const actions = (page) => page.locator("#script .page-actions-open-btn");
const actionSheet = (page) => page.getByRole("dialog", { name: "Practice Script actions", exact: true });
const display = (page) => page.getByRole("dialog", { name: "Script Display", exact: true });
const rows = (page) => page.locator("#scriptPlays .script-item[data-idx]");
const menu = (page, label) => page.locator(".period-header-more").filter({
  has: page.locator(`summary[aria-label="More actions for ${label}"]`),
});

async function openDisplay(page) {
  await actions(page).press("Enter");
  await actionSheet(page).getByRole("button", { name: /^Display\b/ }).press("Enter");
  await expect(display(page)).toBeVisible();
  return display(page);
}

async function openPeriodMenu(page, period) {
  const dropdown = menu(page, period);
  if (!await dropdown.evaluate((element) => element.open)) await dropdown.locator("summary").click();
  return dropdown;
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Script workbench only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await page.addInitScript(() => { window.print = () => { window.dispatchEvent(new Event("beforeprint")); window.__scriptPrintRequested = true; }; });
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(() => {
    const first = {
      id: "formatting-audit-power", type: "Run", personnel: "11", formation: "Trips", formTag1: "Under",
      shift: "Reset", motion: "Orbit", protection: "Half Slide", play: "Power", lineCall: "Bob Royal",
      oneWord: "Falcon", tempo: "Huddle",
    };
    const second = {
      id: "formatting-audit-sweep", type: "Run", personnel: "11", formation: "Bunch",
      protection: "Full Slide", play: "Sweep", lineCall: "Ace", tempo: "Candy",
    };
    script = [
      { id: "formatting-audit-team", isSeparator: true, label: "Team Format", minutes: 10 },
      { ...first, id: "script-power", playbookId: first.id, scriptPersonnelOverride: "Blue" },
      { id: "formatting-audit-group", isSeparator: true, label: "Group Format", minutes: 6 },
      { ...second, id: "script-sweep", playbookId: second.id },
    ];
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{
      id: 401, title: "Format Audit Band", wristbandType: "classic", wristbandColumns: 2,
      cards: [{ data: [first, second] }],
    }], { skipCloudAutoPush: true });
    populateScriptWristbandSelect();
    renderScript();
  });
  await page.locator("#scriptName").fill("Format Audit Practice");
});

test("Script Display settings change the live rows, survive reload, and match ordinary print", async ({ page }, info) => {
  await actions(page).press("Enter");
  await actionSheet(page).getByRole("button", { name: /Wristband Numbers/ }).press("Enter");
  const numbers = page.getByRole("dialog", { name: /Wristband Numbers/ });
  await numbers.getByLabel("Saved wristband:").selectOption({ label: "Format Audit Band · 2 plays" });
  await numbers.getByRole("button", { name: /Show Numbers/ }).click();

  const panel = await openDisplay(page);
  const calls = rows(page).locator(".full-call");
  await panel.getByRole("button", { name: "Compact", exact: true }).click();
  await expect(rows(page).first()).toHaveClass(/script-item--compact.*script-item--printlike/);
  await expect(rows(page).locator(".script-player-group--line")).toHaveCount(0);
  await panel.getByRole("radio", { name: /Detail layout/ }).check();
  await expect(rows(page).first()).toHaveClass(/script-item--detail/);
  await panel.getByRole("button", { name: "Print Match", exact: true }).click();
  await expect(rows(page).first()).toHaveClass(/script-item--detail.*script-item--printlike/);
  await panel.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(rows(page).first()).not.toHaveClass(/script-item--printlike/);
  await expect(rows(page).locator(".wb-badge")).toHaveCount(0);
  await expect(calls.locator(".line-call")).toHaveCount(0);
  await panel.getByRole("button", { name: "All", exact: true }).click();
  await expect(panel.getByRole("checkbox", { name: /One Word Only/ })).not.toBeChecked();
  await expect(panel.getByRole("checkbox", { name: /Print preview rows/ })).toBeChecked();
  await expect(rows(page).locator(".script-player-grid")).toHaveCount(0);
  await panel.getByRole("button", { name: "Coach", exact: true }).click();
  await expect(rows(page).locator(".wb-badge").first()).toHaveText("#11");
  await expect(calls.first().locator(".line-call")).toHaveText("[Bob Royal]");

  await panel.getByRole("checkbox", { name: /Personnel Color/ }).check();
  await expect(calls.first()).toContainText("🔵");
  for (const name of [/Use Squares/, /Under = Peach/, /One Word Only/]) {
    await panel.getByRole("checkbox", { name }).check();
  }
  await expect(calls.first()).toContainText("🟦");
  await expect(calls.first()).toContainText("🍑");
  await expect(calls.first()).not.toContainText("Under");
  await expect(calls.first().locator(".script-one-word-call")).toHaveText("Falcon");
  await expect(calls.first().locator(".script-one-word-reference")).toContainText("Power");
  await panel.getByRole("checkbox", { name: /One Word Only/ }).uncheck();
  for (const name of [/Bold Shifts/, /Red Shifts/, /Italic Motions/, /Red Motions/, /Highlight Huddle/, /Highlight Candy/, /Remove Vowels/, /ALL CAPS/, /Print preview rows/]) {
    await panel.getByRole("checkbox", { name }).check();
  }
  await expect(calls.first().locator(".text-danger b")).toHaveText("RST");
  await expect(calls.first().locator(".text-danger i")).toHaveText("ORBT");
  await expect(calls.first()).toContainText("PWR");
  await expect(page.locator("#scriptPlays .print-preview-row").first()).toContainText("PWR");
  await panel.getByLabel(/Print Color/).selectOption("iron-tide");
  await expect(page.locator("#scriptPlays .period-header").first()).toHaveCSS("background-color", "rgb(158, 27, 50)");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  const period = await openPeriodMenu(page, "Team Format");
  await period.getByRole("button", { name: "Hide protection for Team Format" }).press("Enter");
  await expect(period.locator("summary")).toBeFocused({ timeout: 3000 });
  await expect(calls.first()).not.toContainText("HLF SLD");
  await expect(calls.nth(1)).toContainText("FLL SLD");
  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast.show")).toContainText("Format Audit Practice");

  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  if (await rows(page).count() === 0) {
    await actions(page).press("Enter");
    await actionSheet(page).getByRole("button", { name: "Load", exact: true }).press("Enter");
    await page.getByRole("button", { name: /Format Audit Practice/ }).click();
  }
  await expect(calls.first().locator(".text-danger b")).toHaveText("RST");
  await expect(calls.first()).not.toContainText("HLF SLD");
  await expect(calls.nth(1)).toContainText("FLL SLD");
  await expect(rows(page).locator(".wb-badge").first()).toHaveText("#11");
  await expect(page.locator("#scriptPlays .period-header").first()).toHaveCSS("background-color", "rgb(158, 27, 50)");

  await actions(page).press("Enter");
  await actionSheet(page).getByRole("button", { name: "Print", exact: true }).press("Enter");
  const preview = page.locator(".print-preview-overlay");
  await expect(preview).toBeVisible();
  await expect(page.locator("#previewContainer")).toBeHidden();
  const printed = preview.locator(".script-table-cell--call");
  await expect(printed).toHaveCount(2);
  await expect(printed.first().locator(".text-danger b")).toHaveText("RST");
  await expect(printed.first().locator(".text-danger i")).toHaveText("ORBT");
  await expect(printed.first()).not.toContainText("HLF SLD");
  await expect(printed.nth(1)).toContainText("FLL SLD");
  await expect(preview.locator(".script-table-cell--wb").first()).toHaveText("#11");
  await expect(preview.locator(".print-period-header").first()).toHaveCSS("background-color", "rgb(158, 27, 50)");
  await expect(preview.locator(".script-print-play-row").first()).toHaveCSS("background-color", "rgb(255, 245, 157)");
  await expect(preview.locator(".script-print-play-row").nth(1)).toHaveCSS("background-color", "rgb(248, 187, 217)");
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("script-ordinary-print.png"), animations: "disabled", scale: "css" });
  await preview.locator("#ppPrintBtn").press("Enter");
  await expect(preview).toBeHidden();
  const frame = page.locator("iframe.isolated-print-frame");
  await expect.poll(() => frame.evaluate((element) => element.contentWindow.__scriptPrintRequested)).toBe(true);
  await page.emulateMedia({ media: "print" });
  const paper = frame.contentFrame().locator(".script-preview");
  await expect(paper).toHaveCSS("display", "block");
  await expect(paper.locator(".script-table-cell--call").first()).toContainText("PWR");
  await expect(paper.locator(".script-table-cell--call").first()).not.toContainText("HLF SLD");
  await expect(paper.locator(".script-table-cell--call").nth(1)).toContainText("FLL SLD");
  await expect(paper.locator(".script-table-cell--wb").first()).toHaveText("#11");
  await page.emulateMedia({ media: "screen" });
  await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
  await expect(frame).toHaveCount(0);
  await expect(actions(page)).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked|print-script/);
});

test("ordinary Script and period print previews take keyboard focus and return it to the launch control", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await actions(page).press("Enter");
  await actionSheet(page).getByRole("button", { name: "Print", exact: true }).press("Enter");
  const preview = page.locator(".print-preview-overlay");
  const print = preview.locator("#ppPrintBtn");
  await expect(print).toBeFocused({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(actions(page)).toBeFocused();

  const period = await openPeriodMenu(page, "Team Format");
  const trigger = period.getByRole("button", { name: "Print Team Format", exact: true });
  await trigger.press("Enter");
  await expect(print).toBeFocused();
  await expect(preview.locator(".print-period-title")).toHaveText("Team Format");
  await expect(preview.locator(".script-table-cell--call")).toContainText("Power");
  await preview.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(preview).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked|print-script/);
});
