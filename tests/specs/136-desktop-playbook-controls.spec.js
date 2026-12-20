const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const playsFixture = [
  { id: "controls-counter", play: "Audit Counter", type: "Run", formation: "Trips", personnel: "11", notes: "Audit note", respQ: "Read the end" },
  { id: "controls-mesh", play: "Audit Mesh", type: "Pass", formation: "Doubles", personnel: "12", respQ: "Read the hook" },
];
const columnLabels = {
  play: "Play", type: "Type", install: "Install", basePlay: "Base Play", oneWord: "One-Word Call", keyPlayers: "Key Players", notes: "Notes",
  personnel: "Personnel", formation: "Formation", tags: "Formation Tags", under: "Under Center", back: "Back", shift: "Shift", motion: "Motion",
  protection: "Protection", lineCall: "Line Call", preferredSituation: "Situation", preferredDown: "Down", preferredDistance: "Distance",
  preferredHash: "Hash", preferredFieldPosition: "Field Position", tempo: "Tempo",
};
const analyticsLabels = ["Data Health", "Media Inventory", "Balance", "Situations", "Touches", "Complements", "Classification Audit", "Identity"];
const analyticsCommands = ["Playbook Data Health", "Playbook Balance", "Playbook Situation Coverage", "Playbook Player Touches", "Playbook Complements", "Playbook Classification Audit", "Playbook Identity Alignment"];
const report = (page, name) => page.getByRole("dialog", { name, exact: true });
const toolbar = (page) => page.locator("#playbook .pb-utility-group");
const columns = (page) => toolbar(page).getByRole("button", { name: "Columns", exact: true });
const analytics = (page) => toolbar(page).getByRole("button", { name: "Open analytics reports menu", exact: true });
const dataMenu = (page) => toolbar(page).getByRole("button", { name: "Open data management menu", exact: true });
const palette = (page) => page.getByRole("dialog", { name: "Search app and commands" });
const command = (page, name) => palette(page).locator(".command-palette-result-title").getByText(name, { exact: true });

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Uses disposable desktop Playbook fixtures.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

async function seedControlsPlaybook(page) {
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays, { skipCloudAutoPush: true })) throw new Error("Could not seed Playbook controls fixture.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, playsFixture);
}

async function openStaffPlaybook(page, role) {
  await login(page, { role, username: role });
  await dismissFirstUse(page);
  await seedControlsPlaybook(page);
  await goToTab(page, "playbook");
  await expect(page.locator("#playbookTable tbody .play-cell strong")).toHaveText(playsFixture.map((play) => play.play));
}

test("Playbook Columns exposes every labeled choice and resets the saved view", async ({ page }, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await openStaffPlaybook(page, "admin");
  const trigger = columns(page);
  const menu = page.getByRole("group", { name: "Visible Playbook columns", exact: true });
  const table = page.locator("#playbookTable");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("checkbox")).toHaveCount(Object.keys(columnLabels).length);
  const original = {};
  for (const [key, label] of Object.entries(columnLabels)) {
    const checkbox = menu.getByRole("checkbox", { name: label, exact: true });
    const heading = table.locator(`thead th[data-arg="${key}"]`);
    const cell = table.locator(`tbody tr[data-idx] td.col-${key}`).first();
    original[key] = await checkbox.isChecked();
    await checkbox.press("Space");
    await expect(checkbox).toBeChecked({ checked: !original[key] });
    await expect(heading).toBeVisible({ visible: !original[key] });
    await expect(cell).toBeVisible({ visible: !original[key] });
    await expect(checkbox).toBeFocused();
  }
  await expect(menu).toBeVisible();
  await page.screenshot({ path: info.outputPath("columns-checked-states.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  await page.reload();
  await goToTab(page, "playbook");
  await trigger.click();
  for (const [key, label] of Object.entries(columnLabels)) {
    await expect(menu.getByRole("checkbox", { name: label, exact: true })).toBeChecked({ checked: !original[key] });
  }
  const reset = menu.getByRole("button", { name: "Reset Columns", exact: true });
  await reset.press("Enter");
  await expect(reset).toBeFocused();
  await expect(page.locator(".toast").last()).toHaveText("Columns reset to default");
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.COLUMN_VISIBILITY))).toBeNull();
  for (const [key, label] of Object.entries(columnLabels)) {
    await expect(menu.getByRole("checkbox", { name: label, exact: true })).toBeChecked({ checked: original[key] });
  }
});

test("Full coach opens Analytics inventory and reaches reports through the command palette", async ({ page }, info) => {
  await openStaffPlaybook(page, "coach");
  await expect(columns(page)).toBeVisible();
  await expect(dataMenu(page)).toBeVisible();
  let inventoryReads = 0;
  await page.route("**/media/inventory", (route) => {
    inventoryReads += 1;
    return route.fulfill({ json: { ok: true, diagrams: { counts: { total: 3 } }, clips: { clipCount: 2 } } });
  });
  const trigger = analytics(page);
  const inventoryItem = page.getByRole("menuitem", { name: "Media Inventory", exact: true });
  const menu = page.getByRole("menu").filter({ has: inventoryItem });
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitem")).toHaveText(analyticsLabels);
  const inventory = menu.getByRole("menuitem", { name: "Media Inventory", exact: true });
  await inventory.hover();
  await page.screenshot({ path: info.outputPath("analytics-menu.png"), animations: "disabled", scale: "css" });
  await inventory.click();
  const dialog = report(page, "Media Inventory");
  const cloudClips = dialog.locator(".pb-health-card").filter({ hasText: "Cloud clips" }).locator("strong");
  await expect(cloudClips).toHaveText("2");
  expect(inventoryReads).toBe(1);
  const paused = dialog.getByRole("button", { name: "Optimize Clips (paused)", exact: true });
  await paused.press("Enter");
  const notice = report(page, "Clip Optimization Paused");
  await expect(notice).toContainText("Clip optimization is paused to protect existing videos.");
  await page.keyboard.press("Escape");
  await expect(notice).toBeHidden();
  await expect(paused).toBeFocused();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.locator("#commandPaletteBtn").press("Enter");
  const input = palette(page).getByRole("searchbox");
  for (const name of analyticsCommands) {
    await input.fill(name);
    await expect(command(page, name)).toBeVisible();
  }
  await input.fill("Playbook Balance");
  await input.press("Enter");
  const balance = report(page, "Playbook Balance");
  await expect(balance).toContainText("2 plays");
  await page.keyboard.press("Escape");
  await expect(balance).toBeHidden();
});

test("Responsibilities announces a pending save and commits one exact draft when pressed rapidly", async ({ page }, info) => {
  await openStaffPlaybook(page, "admin");
  const trigger = dataMenu(page);
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name: "Clean up Responsibilities", exact: true }).press("Enter");
  const dialog = report(page, "Clean up Responsibilities");
  const save = page.locator("#rcSaveBtn");
  const status = page.locator("#rcStatus");
  const qb = dialog.locator('[data-rc-pos="respQ"]');
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /Prev/ })).toBeDisabled();
  await expect(qb).toHaveValue("Read the end");
  await qb.fill("Hold the end before climbing");
  await expect(save).toBeEnabled();
  await page.evaluate(() => {
    const originalSave = storageManager.setPlaybook;
    const gate = new Promise((resolve) => { window.releaseAuditResponsibilitySave = resolve; });
    window.auditResponsibilitySaves = 0;
    storageManager.setPlaybook = async function (...args) {
      window.auditResponsibilitySaves++;
      await gate;
      storageManager.setPlaybook = originalSave;
      return originalSave.apply(this, args);
    };
  });
  await save.press("Enter");
  await expect.poll(() => page.evaluate(() => window.auditResponsibilitySaves)).toBe(1);
  const pending = await status.evaluate((element) => ({
    text: element.textContent,
    focus: document.activeElement === element,
    inert: !!element.closest("[inert]"),
    disabled: document.getElementById("rcSaveBtn").disabled,
  }));
  expect.soft(pending).toEqual({ text: "Saving responsibilities…", focus: true, inert: false, disabled: true });
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.auditResponsibilitySaves)).toBe(1);
  expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual(playsFixture);
  await page.screenshot({ path: info.outputPath("responsibilities-saving.png"), animations: "disabled", scale: "css" });
  await page.evaluate(() => window.releaseAuditResponsibilitySave());
  await expect(status).toHaveText("All changes saved");
  await expect(save).toBeDisabled();
  await expect(page.locator(".toast").last()).toHaveText("Responsibilities saved");
  expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual([
    { ...playsFixture[0], respQ: "Hold the end before climbing" },
    playsFixture[1],
  ]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

for (const role of ["managed coach", "player"]) {
  test(`${role} sees study Playbook and omits staff Columns, Analytics, and Responsibilities`, async ({ page }, info) => {
    const managed = role === "managed coach";
    const teamId = "playbook-controls-study";
    const user = {
      role: managed ? "coach" : "player", username: managed ? "managed" : "player", label: role,
      teamId, d1UserId: `controls-${role}`,
      ...(managed ? { managedCoach: true, permissions: ["tab:playbook", "feature:edit_workspace"] } : {}),
    };
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
    if (!managed) {
      await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release: {
        schema: "bcoffense.player-release/v1", release: { teamId, revision: "controls-study-release", updatedAt: "2026-12-09T12:00:00Z" },
        team: { name: "Controls Study" }, playbook: [playsFixture[0]], scripts: [], signals: [], media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
      } } }));
    }
    await page.goto("/");
    await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
    await expect(page.locator("body")).toHaveAttribute("data-auth-study-portal", "true");
    await dismissFirstUse(page);
    if (managed) await seedControlsPlaybook(page);
    await goToTab(page, "playbook");
    await expect(page.locator("#tab-playbook")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("search-input")).toBeVisible();
    await expect(toolbar(page).locator(".column-toggle")).toBeHidden();
    await expect(analytics(page)).toHaveCount(0);
    await expect(dataMenu(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Clean up Responsibilities", exact: true })).toHaveCount(0);
    await page.getByTestId("search-input").focus();
    await page.keyboard.press("Control+k");
    const input = palette(page).getByRole("searchbox");
    for (const name of analyticsCommands) {
      await input.fill(name);
      await expect(command(page, name)).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("search-input")).toBeFocused();
    await page.screenshot({ path: info.outputPath("study-playbook-controls.png"), animations: "disabled", scale: "css" });
  });
}
