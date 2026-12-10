const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const wide = { id: "report-wide", type: "Run", personnel: "11", formation: "Trips", play: "Audit Wide Zone", basePlay: "Power",
  preferredDown: "1, 3rd, 1st", preferredDistance: "Short | Long | 1-3", preferredFieldPosition: "Fringe / High Red Zone", tempo: "Fast",
  constraint1: "Boot", constraint2: "Boot", keyPlayer1: "X", keyPlayerName2: "Audit Receiver", hitChart1: "Left" };
const tag = { ...wide, id: "report-tag", play: "Audit Power Pass", type: "Pass", preferredDown: "2nd", preferredDistance: "Medium",
  preferredFieldPosition: "Backed Up", keyPlayer1: "", keyPlayerName2: "", hitChart1: "", constraint1: "", constraint2: "" };
const fixture = [
  wide, { ...wide, id: "report-duplicate", preferredDown: "2", preferredDistance: "Medium", preferredFieldPosition: "Backed Up",
    keyPlayer1: "", keyPlayerName2: "", hitChart1: "", constraint1: "", constraint2: "" },
  tag, { ...tag, id: "report-near", personnel: "12" },
  { ...tag, id: "report-counter", type: "Run", formation: "Doubles", basePlay: "Counter", play: "Audit Counter" },
  { ...tag, id: "report-missing", type: "RPO", formation: "Doubles", basePlay: "Counter", play: "Audit Only Missing",
    preferredDown: "", preferredDistance: "", preferredFieldPosition: "" },
];
const surfaces = [
  ["openPlaybookBalanceReport", "Playbook Balance"],
  ["openPlaybookSituationCoverage", "Situation Coverage"],
  ["openPlaybookTouchReport", "Player Touches & Opportunities"],
  ["openPlaybookConstraintMap", "Constraint & Complement Map"],
  ["openPlaybookIdentityAlignment", "Identity Alignment"],
];
const analytics = (page) => page.getByRole("button", { name: "Open analytics reports menu", exact: true });
const search = (page) => page.locator("#searchPlay");
const rows = (page) => page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
const report = (page, title) => page.getByRole("dialog", { name: title, exact: true });
const summary = (dialog, text) => dialog.locator(".pb-balance-card, .pb-health-card").filter({ has: dialog.page().getByText(text, { exact: true }) });
const section = (dialog, title) => dialog.locator("section").filter({ has: dialog.page().getByRole("heading", { name: title, exact: true }) });

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop Playbook and practice for metrics.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed Reports Playbook.");
    script = [createScriptPlayFromPlaybook(plays[0])];
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, fixture);
  await goToTab(page, "playbook");
});

async function selectReportAction(page, action) {
  await analytics(page).press("Enter");
  await page.locator(`.tool-menu [data-action="${action}"]:visible`).press("Enter");
}

async function openReport(page, action, title) {
  await selectReportAction(page, action);
  const dialog = report(page, title);
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  return dialog;
}

async function closeReport(page, dialog) {
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(analytics(page)).toBeFocused();
}

test("All scoped reports respect a workflow filter, clear it, and return focus to Analytics", async ({ page }) => {
  const drawer = page.locator("#pbFilterDrawer");
  const close = drawer.getByRole("button", { name: "Close filters drawer", exact: true });
  for (const [action, title] of surfaces) {
    await page.locator("#pbFilterToggleBtn").press("Enter");
    await expect(close).toBeFocused();
    await drawer.locator('label[for="pbInWeekFilter"]').click();
    await close.press("Enter");
    await expect(rows(page)).toHaveText([wide.play]);
    const dialog = await openReport(page, action, title);
    await expect(summary(dialog, "Current View")).toContainText("1 of 6 plays");
    await dialog.getByRole("button", { name: "Clear Playbook Filters", exact: true }).press("Enter");
    await expect(summary(dialog, "Full Playbook")).toContainText("6 plays");
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
    await closeReport(page, dialog);
    await expect(rows(page)).toHaveCount(6);
  }
});

test("Data Health reports full counts, opens the exact excluded call, and maintains the current filter", async ({ page }, info) => {
  await search(page).fill("Audit Only Missing");
  await expect(rows(page)).toHaveText(["Audit Only Missing"]);
  const openHealth = () => openReport(page, "openPlaybookDataHealth", "Playbook Data Health");
  let health = await openHealth();
  await expect(summary(health, "Total plays").locator("strong")).toHaveText("6");
  await expect(summary(health, "Exact duplicate groups").locator("strong")).toHaveText("1");
  await expect(summary(health, "Near-duplicate groups").locator("strong")).toHaveText("1");
  await expect(summary(health, "Plays missing critical fields").locator("strong")).toHaveText("1");
  for (const width of [1440, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => health.locator("#playbookDataHealthBody").evaluate((body) => {
      const edge = body.getBoundingClientRect().left + body.clientWidth;
      const contentFits = [...body.children].every((child) =>
        child.getBoundingClientRect().right + child.scrollWidth - child.clientWidth <= edge + 1,
      );
      return { contentFits, overflowX: getComputedStyle(body).overflowX };
    })).toEqual({ contentFits: true, overflowX: "hidden" });
    await page.screenshot({ path: info.outputPath(`data-health-${width}.png`), animations: "disabled", scale: "css" });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await section(health, "Exact Duplicates").getByRole("button", { name: "Edit first", exact: true }).press("Enter");
  const editor = report(page, "Edit Play");
  await expect(editor.locator("#pe-play")).toHaveValue(wide.play);
  await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(editor).toBeHidden();
  await expect(analytics(page)).toBeFocused();
  await expect(rows(page)).toHaveText(["Audit Only Missing"]);

  health = await openHealth();
  await health.locator('button[data-action="openPlaybookSanitizeField"][data-arg="preferredDown"]').first().press("Enter");
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await expect(cleanup.locator("#playbookSanitizeField")).toHaveValue("preferredDown");
  await expect(cleanup).toContainText("Audit Only Missing");
  await cleanup.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(cleanup).toBeHidden();
  await expect(analytics(page)).toBeFocused();
  await expect(search(page)).toHaveValue("Audit Only Missing");
  await expect(rows(page)).toHaveCount(1);
});

test("Reports show known full counts, multi-value situation coverage, Vision slots, and no-result states", async ({ page }, info) => {
  const balance = await openReport(page, ...surfaces[0]);
  await expect(summary(balance, "Top Formation")).toContainText("Trips (67%)");
  await expect(summary(balance, "Top Concept")).toContainText("Power (67%)");
  await closeReport(page, balance);

  const situations = await openReport(page, ...surfaces[1]);
  const downMatrix = section(situations, "Down / Distance");
  await expect(downMatrix).toContainText("5 of 12 cells covered");
  await expect(downMatrix.locator("tbody tr").nth(2).locator("td strong")).toHaveText(["1", "0", "1"]);
  const zones = section(situations, "Field Zones");
  await expect(zones).toContainText("3 of 6 core zones covered");
  await expect(zones.locator(".pb-situation-zone").filter({ hasText: "Green" })).toContainText("1 play");
  await page.screenshot({ path: info.outputPath("situation-matrix-multiple-values.png"), animations: "disabled", scale: "css" });
  await closeReport(page, situations);

  const complements = await openReport(page, ...surfaces[3]);
  await expect(summary(complements, "Complements").locator("strong")).toHaveText("1");
  await expect(summary(complements, "Concept Gaps").locator("strong")).toHaveText("2");
  await expect(section(complements, "Gaps")).toContainText("Thin complement menu • 4 plays");
  await expect(section(complements, "Gaps")).toContainText("No complements • 2 plays");
  await closeReport(page, complements);

  const identity = await openReport(page, ...surfaces[4]);
  await expect(section(identity, "Four-Picture Mix")).toContainText("Wide Zone");
  await expect(section(identity, "Identity Staples")).toContainText(wide.play);
  await expect(summary(identity, "Install Ready")).toContainText("0%");
  await closeReport(page, identity);

  await page.locator('.app-header [data-action="toggleVisionMode"]:visible').first().press("Enter");
  const touches = await openReport(page, ...surfaces[2]);
  await expect(summary(touches, "Weighted Pts").locator("strong")).toHaveText("5");
  const diego = section(touches, "Top Player Table").getByRole("row").filter({ hasText: "Diego" });
  await expect(diego.getByRole("cell").nth(4)).toHaveText("1");
  const opportunity = section(touches, "Opportunity Summary").getByRole("button", { name: /Diego/ });
  await opportunity.press("Enter");
  await expect(opportunity).toHaveAttribute("aria-expanded", "true");
  const detail = section(touches, "Opportunity Summary").locator(".ta-detail:visible");
  await expect(detail).toContainText("KP1: 1");
  await expect(detail).toContainText("Run 1");
  await expect(detail).toContainText("Left 1");
  await page.screenshot({ path: info.outputPath("vision-touch-breakdown.png"), animations: "disabled", scale: "css" });
  await closeReport(page, touches);

  await search(page).fill("No such audit call");
  await expect(rows(page)).toHaveCount(0);
  for (const [action, title] of surfaces) {
    const dialog = await openReport(page, action, title);
    await expect(summary(dialog, "Current View")).toContainText("0 of 6 plays");
    await expect(dialog.locator(".pb-balance-guidance")).toContainText("No plays in this scope");
    await closeReport(page, dialog);
  }
});

test("An empty Playbook gives import guidance for each Analytics report", async ({ page }) => {
  await page.evaluate(async () => {
    plays = [];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not empty the disposable Playbook.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  });
  await expect(rows(page)).toHaveCount(0);
  for (const [action, title] of [["openPlaybookDataHealth", "Playbook Data Health"], ...surfaces]) {
    await selectReportAction(page, action);
    const toast = page.locator(".toast");
    await expect(toast).toHaveText("Import a playbook CSV first");
    await expect(report(page, title)).toBeHidden();
    await expect(analytics(page)).toBeFocused();
    await toast.evaluate((element) => element.remove());
  }
});
