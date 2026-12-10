const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const gameReady = { id: "install-ready", play: "Trail Counter", basePlay: "Trail Counter", formation: "Ace", personnel: "11", type: "Run" };
const severalCalls = [
  gameReady,
  { id: "install-partial", play: "Trail Counter LT", basePlay: "Trail Counter", formation: "Ace", personnel: "11", type: "Run" },
  { id: "install-none", play: 'Quick "<Wing>"', basePlay: "Quick", formation: 'Bunch "<Wing>"', personnel: "12", type: "Pass" },
  { id: "install-fourth", play: "Wide Flood", basePlay: "Flood", formation: "Trips", personnel: "13", type: "Pass" },
];
const initial = {
  installed: { personnel: ["11"], formation: ["Ace"], play: ["Trail Counter"], basePlay: ["Trail Counter"] },
  order: {},
};

const installation = (page) => page.locator("#installation");
const identity = (page) => page.locator("#identity");
const category = (page, name) => installation(page).getByRole("button", { name: new RegExp(name) }).and(installation(page).locator(".install-cat-card"));
const search = (page) => installation(page).locator(".install-search:visible");
const item = (page, name) => installation(page).locator(".install-item").filter({ has: page.getByText(name, { exact: true }) });
const names = (page) => installation(page).locator(".install-item-name");
const dialog = (page, name) => page.getByRole("dialog", { name });
const action = (page, name) => installation(page).locator(`button[data-action="${name}"]:visible`);
const tracker = (page) => page.evaluate(() => storageManager.get(STORAGE_KEYS.INSTALLATION));

async function reloadAndOpen(page, tab) {
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, tab);
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop installation workspace.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async ({ calls, state }) => {
    plays = calls;
    await storageManager.setPlaybook(plays);
    invalidatePlaybookRuntimeIndex();
    saveInstallationData(state);
    storageManager.set(STORAGE_KEYS.INSTALLATION_TEMPLATES, []);
    storageManager.set(STORAGE_KEYS.VISION_MODE, "off");
    document.documentElement.removeAttribute("data-vision");
  }, { calls: severalCalls, state: initial });
  await goToTab(page, "installation");
});

test("Installation search retains typing focus, checklist toggles with Space, and groups and bulk actions agree", async ({ page }, testInfo) => {
  await category(page, "Formations").press("Enter");
  await expect(installation(page).getByRole("heading", { name: /Formations/ })).toBeVisible();
  await search(page).fill("  BUNCH  ");
  await expect(names(page)).toHaveText(['Bunch "<Wing>"'], { timeout: 2500 });
  await expect(search(page)).toBeFocused();
  await search(page).fill('"');
  await expect(search(page)).toHaveValue('"');
  await expect(names(page)).toHaveText(['Bunch "<Wing>"']);
  await search(page).fill("no matching row");
  await expect(installation(page).getByText("No formations found matching search")).toBeVisible();
  await search(page).fill("");

  const bunch = item(page, 'Bunch "<Wing>"').getByRole("checkbox", { name: 'Bunch "<Wing>"', exact: true });
  await bunch.press("Space");
  await expect(bunch).toBeChecked();
  await expect(bunch).toBeFocused();
  expect((await tracker(page)).installed.formation).toEqual(["Ace", 'Bunch "<Wing>"']);
  await action(page, "installAll").press("Enter");
  await expect(installation(page).getByRole("heading", { name: /Formations/ })).toContainText("3/3");
  await action(page, "uninstallAll").press("Enter");
  await expect(installation(page).getByRole("heading", { name: /Formations/ })).toContainText("0/3");

  await category(page, "^🏈 Plays").press("Enter");
  await expect(search(page)).toHaveValue("");
  const smart = installation(page).getByRole("checkbox", { name: "Smart base plays" }).filter({ visible: true });
  await smart.press("Space");
  await expect(smart).toBeChecked();
  await expect(names(page)).toHaveCount(3);
  await expect(item(page, "Trail Counter")).toContainText("2 plays");
  const grouped = item(page, "Trail Counter").getByRole("checkbox");
  await expect(grouped).not.toBeChecked();
  await grouped.press("Space");
  await expect(grouped).toBeChecked();
  expect((await tracker(page)).installed.play).toEqual(["Trail Counter", "Trail Counter LT"]);
  await action(page, "installAll").press("Enter");
  await expect(installation(page).getByRole("heading", { name: /Plays/ })).toContainText("3/3");
  await page.screenshot({ path: testInfo.outputPath("installation-groups.png"), animations: "disabled", scale: "css" });
  await smart.press("Space");
  await expect(names(page)).toHaveCount(4);
  await expect(item(page, "Trail Counter LT").getByRole("checkbox")).toBeChecked();
  await assertNoHorizontalOverflow(page);
});

test("Installation drag and keyboard reorder persist within installed groups", async ({ page }) => {
  const formation = category(page, "Formations");
  await formation.click();
  await expect(names(page)).toHaveText(["Ace", 'Bunch "<Wing>"', "Trips"]);
  const trips = item(page, "Trips");
  const bunch = item(page, 'Bunch "<Wing>"');
  await trips.dragTo(bunch);
  await expect(names(page)).toHaveText(["Ace", "Trips", 'Bunch "<Wing>"']);
  await trips.getByRole("button", { name: "Move Trips down" }).press("Enter");
  await expect(names(page)).toHaveText(["Ace", 'Bunch "<Wing>"', "Trips"]);
  const moveUp = trips.getByRole("button", { name: "Move Trips up" });
  await moveUp.press("Enter");
  await expect(names(page)).toHaveText(["Ace", "Trips", 'Bunch "<Wing>"']);
  await expect(moveUp).toBeFocused();

  await reloadAndOpen(page, "installation");
  await formation.press("Enter");
  await expect(names(page)).toHaveText(["Ace", "Trips", 'Bunch "<Wing>"']);
});

async function openTemplateMode(page, mode) {
  await action(page, "openInstallationTemplatesMenu").press("Enter");
  await dialog(page, /Installation Templates/).getByRole("button", { name: "Audit Spring", exact: true }).press("Enter");
  await dialog(page, "Installation Template").getByRole("button", { name: mode, exact: true }).press("Enter");
}

test("Installation template save, cancel, merge, replace, and delete keep the expected durable data", async ({ page }) => {
  const save = action(page, "saveInstallationTemplate");
  const saveDialog = dialog(page, "Save Installation Template");
  const load = dialog(page, "Load Installation Template");
  await save.press("Enter");
  await saveDialog.getByRole("textbox").fill("Audit Spring");
  await saveDialog.getByRole("textbox").press("Enter");
  await expect(page.locator(".toast")).toContainText("Saved installation template");
  await expect(save).toBeFocused();
  await category(page, "Formations").press("Enter");
  await action(page, "uninstallAll").press("Enter");
  await item(page, "Trips").getByRole("checkbox").press("Space");

  await openTemplateMode(page, "Apply to current tracker");
  await load.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  expect((await tracker(page)).installed.formation).toEqual(["Trips"]);
  await openTemplateMode(page, "Apply to current tracker");
  await load.getByRole("button", { name: "Apply", exact: true }).press("Enter");
  expect((await tracker(page)).installed.formation).toEqual(["Trips", "Ace"]);

  await openTemplateMode(page, "Replace current tracker");
  const newerProgress = await page.evaluate(() => {
    const progress = structuredClone(getInstallationData());
    progress.installed.formation.push('Bunch "<Wing>"');
    saveInstallationData(progress);
    return progress;
  });
  await load.getByRole("button", { name: "Replace", exact: true }).press("Enter");
  await expect(page.locator(".toast")).toContainText("The tracker or template changed");
  expect(await tracker(page)).toEqual(newerProgress);

  await openTemplateMode(page, "Replace current tracker");
  await load.getByRole("button", { name: "Replace", exact: true }).press("Enter");
  expect((await tracker(page)).installed.formation).toEqual(["Ace"]);
  await reloadAndOpen(page, "installation");
  await openTemplateMode(page, "Delete template");
  const remove = dialog(page, "Delete Template");
  await remove.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await openTemplateMode(page, "Delete template");
  await remove.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await action(page, "openInstallationTemplatesMenu").press("Enter");
  await expect(page.locator(".toast")).toContainText("No installation templates yet");
  expect((await tracker(page)).installed.formation).toEqual(["Ace"]);
});

test("Installation readiness drilldowns match the fixture and keep focus", async ({ page }, testInfo) => {
  for (const [level, count, title, rows] of [
    ["ready", "1", /Game Ready Plays/, ["Trail Counter"]],
    ["partial", "1", /Partially Installed/, ["Trail Counter LT"]],
    ["none", "2", /Not Ready/, ['Quick "<Wing>"', "Wide Flood"]],
  ]) {
    const button = installation(page).locator(`button[data-action="showReadinessModal"][data-arg="${level}"]`);
    await expect(button.locator(".install-readiness-val")).toHaveText(count, { timeout: 2500 });
    await button.press("Enter");
    await expect(dialog(page, title).locator(".readiness-modal-play-name")).toHaveText(rows);
    if (level === "partial") {
      await expect(dialog(page, title).locator(".readiness-modal-val")).toHaveText(["Trail Counter LT"]);
      await page.screenshot({ path: testInfo.outputPath("installation-readiness.png"), animations: "disabled", scale: "css" });
    }
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  }
  await action(page, "showSmartInstallReport").press("Enter");
  const report = dialog(page, /Smart Installation Report/);
  await expect(report.locator(".sir-overview .sir-ov-num")).toHaveText(["1", "1", "0", "2"]);
  const roster = report.getByRole("button", { name: /Game Ready Roster/ });
  await roster.press("Enter");
  await expect(roster).toHaveAttribute("aria-expanded", "true");
  await expect(report.locator("#sirGameReadySection .sir-list-name")).toHaveText("Trail Counter");
  await page.keyboard.press("Escape");
  await expect(action(page, "showSmartInstallReport")).toBeFocused();
});

test("Identity cards keep their state and publish the active Vision toggle after reload", async ({ page }, testInfo) => {
  await goToTab(page, "identity");
  const card = identity(page).getByRole("button", { name: "Identity Statement" });
  const content = card.locator("..").locator(".id-card-body");
  const vision = identity(page).locator('button[data-action="toggleVisionMode"]');
  await card.press("Enter");
  await expect(content).toBeHidden();
  await vision.press("Enter");
  await expect(vision).toHaveAttribute("aria-pressed", "true");
  await expect(vision).toBeFocused();
  await expect(content).toBeHidden();
  await expect(identity(page).locator(".id-subtitle")).toContainText("is ON");
  await page.screenshot({ path: testInfo.outputPath("identity-vision.png"), animations: "disabled", scale: "css" });
  await reloadAndOpen(page, "identity");
  await expect(vision).toHaveAttribute("aria-pressed", "true");
  await vision.press("Enter");
  await expect(vision).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("html")).not.toHaveAttribute("data-vision", "on");
  await assertNoHorizontalOverflow(page);
});

test("Identity and Installation send complete documents to print and return focus", async ({ page }, testInfo) => {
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
  const frame = page.locator("iframe.isolated-print-frame");
  await goToTab(page, "identity");
  const identityPrint = identity(page).locator('button[data-action="printIdentity"]');
  const identityCard = identity(page).getByRole("button", { name: "Identity Statement" });
  await identityCard.press("Enter");

  for (const [kind, trigger, title, markers] of [
    ["identity", identityPrint, "2026 Framework", ["Identity Statement", "Staff Checklist"]],
    ["installation", dialog(page, /Smart Installation Report/).getByRole("button", { name: /Print Report/ }), "Smart Installation Report", ["Trail Counter", "Coverage Gaps"]],
  ]) {
    if (kind === "installation") {
      await goToTab(page, "installation");
      await action(page, "showSmartInstallReport").press("Enter");
    }
    await trigger.press("Enter");
    await expect(frame).toHaveAttribute("data-test-print-invoked", "true", { timeout: 4000 });
    const paper = await page.context().newPage();
    try {
      await paper.setContent(await frame.getAttribute("srcdoc"));
      await paper.emulateMedia({ media: "print" });
      await expect(paper.getByText(title, { exact: true })).toBeVisible();
      for (const marker of markers) await expect(paper.getByText(marker, { exact: false }).first()).toBeVisible();
      await expect(paper.locator(".app-header")).toHaveCount(0);
      await expect(paper.locator(".id-card-body").first().or(paper.locator(".sirp-stats-row"))).toBeVisible();
      await paper.screenshot({ path: testInfo.outputPath(`${kind}-print.png`), scale: "css", animations: "disabled" });
      if (testInfo.project.name === "chromium-desktop") {
        const pdf = await paper.pdf({ path: testInfo.outputPath(`${kind}.pdf`), preferCSSPageSize: true });
        expect(pdf.toString("latin1")).toMatch(/\/MediaBox\s*\[0 0 612 792\]/);
      }
    } finally {
      await paper.close();
    }
    await frame.evaluate((element) => element.contentWindow.dispatchEvent(new Event("afterprint")));
    await expect(frame).toHaveCount(0);
    await expect(trigger).toBeFocused();
    if (kind === "identity") await expect(identityCard).toHaveAttribute("aria-expanded", "false");
  }
});
