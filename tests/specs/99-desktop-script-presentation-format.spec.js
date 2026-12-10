const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const install = {
  id: "format-install", mediaId: "play:format-install", formation: "Trips", play: "Audit Counter",
  type: "Run", personnel: "11", protection: "Copper Slide", lineCall: "Echo Line",
  shift: "Zoom", motion: "Jet", respQ: "Ride the mesh",
};
const team = {
  id: "format-team", mediaId: "play:format-team", formation: "Wing", play: "Audit Power",
  type: "Run", personnel: "21", protection: "Silver Scan",
};
const practiceName = "Audit Formatting Practice";
const scriptRows = (page) => page.locator("#scriptPlays .script-item:not(.period-header)");
const presenter = (page) => page.locator("#playPresentationOverlay");
const title = (page) => presenter(page).locator("#playPresentationTitle");
const modes = [
  ["Minimum", ".pp-minimum-call"],
  ["Player", ".pp-player-call"],
  ["Coaches", ".pp-coach-call"],
];

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Exercises a disposable desktop practice on loopback.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());

  const diagram = readFileSync(join(__dirname, "../../icons/icon-192.png"));
  const manifest = { ok: true, published: true, available: true, contentType: "image/png", version: "format-v1", size: diagram.length };
  await page.route((url) => url.pathname === "/images/manifest", (route) => route.fulfill({ json: manifest }));
  await page.route((url) => url.pathname === "/images/batch-manifest", (route) => {
    const { sigs } = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true, manifests: Object.fromEntries(sigs.map((sig) => [sig, manifest])) } });
  });
  await page.route((url) => url.pathname === "/images/file", (route) => route.fulfill({ body: diagram, contentType: "image/png" }));

  const login = await context.request.post("/auth/login", { data: { username: "coach", password: "local-test" } });
  expect(login.ok()).toBe(true);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await page.evaluate(async ([first, second]) => {
    plays = [first, second];
    await storageManager.setPlaybook(plays, { skipCloudAutoPush: true });
    invalidatePlaybookRuntimeIndex();
    script = [
      { id: "format-period-install", isSeparator: true, label: "Install Period" },
      { ...first, id: "format-rep-install", originalPlayId: first.id },
      { id: "format-period-team", isSeparator: true, label: "Team Period" },
      { ...second, id: "format-rep-team", originalPlayId: second.id },
    ];
    filterPlays();
    renderScript();
  }, [install, team]);
  await goToTab(page, "script");
  await page.getByRole("textbox", { name: "Practice Title" }).fill(practiceName);
});

test("Script Presentation keeps hidden protection scoped to its period across modes", async ({ page }, testInfo) => {
  const first = scriptRows(page).nth(0).locator(".full-call");
  const second = scriptRows(page).nth(1).locator(".full-call");
  await expect(first).toContainText(install.protection);
  const period = page.getByRole("region", { name: "Install Period period", exact: true });
  await period.locator(".period-header-more > summary").press("Enter");
  await period.getByRole("button", { name: "Hide protection for Install Period", exact: true }).press("Enter");
  await expect(first).not.toContainText(install.protection);
  await expect(first).toContainText(install.lineCall);
  await expect(second).toContainText(team.protection);

  await page.getByRole("button", { name: "Present All", exact: true }).press("Enter");
  await expect(presenter(page)).toBeVisible();
  await expect(title(page)).toContainText(install.play);
  await expect(title(page)).not.toContainText(install.protection);
  await expect(page.locator("#liveAnnouncer")).not.toContainText(install.protection);
  await expect(presenter(page).locator(".pp-diagram-canvas")).toHaveAccessibleName(new RegExp(install.play));
  await expect(presenter(page).locator(".pp-diagram-canvas")).not.toHaveAccessibleName(new RegExp(install.protection));
  for (const [name, selector] of modes) {
    await presenter(page).getByRole("button", { name, exact: true }).press("Enter");
    const call = presenter(page).locator(selector);
    await expect(call).toContainText(install.play);
    await expect(call).not.toContainText(install.protection);
    await expect(call.locator(".line-call")).toHaveText(`[${install.lineCall}]`);
    await expect(call.locator("b")).toHaveText(install.shift);
    await expect(call.locator("i")).toHaveText(install.motion);
  }

  const structure = presenter(page).locator("#playPresentationBody .pp-coach-section-call");
  await expect(structure).toBeVisible();
  await expect(structure).not.toContainText(install.protection);
  await expect(structure).toContainText(install.lineCall);
  await presenter(page).getByRole("button", { name: "Show play detail" }).press("Enter");
  const detail = presenter(page).getByRole("dialog", { name: "Play detail" });
  await expect(detail).toBeVisible();
  await expect(detail).not.toContainText(install.protection);
  await detail.getByRole("button", { name: "Close play detail" }).press("Enter");

  await presenter(page).getByRole("button", { name: "Presentation setup" }).press("Enter");
  const setup = presenter(page).getByRole("dialog", { name: "Presentation setup" });
  const start = setup.getByLabel("Starting play");
  await expect(start.locator("option")).toHaveText([
    /^1\. (?!.*Copper Slide).*Audit Counter/,
    /^2\. .*Silver Scan.*Audit Power/,
  ]);
  await setup.getByRole("button", { name: "Close setup" }).press("Enter");
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toContainText(team.protection);
  await expect(presenter(page).locator(".pp-coach-call")).toContainText(team.protection);
  await expect(structure).toContainText(team.protection);
  await page.keyboard.press("ArrowLeft");
  await expect(title(page)).not.toContainText(install.protection);
  await page.screenshot({ path: testInfo.outputPath("script-presentation-period-protection.png"), animations: "disabled", scale: "css" });
});

test("Saved Script-only wording paints the title and call in each staff presentation mode", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const row = scriptRows(page).nth(0);
  await row.locator(".script-row-actions > summary").press("Enter");
  await row.getByRole("button", { name: /^Add script-only call wording/ }).press("Enter");
  const wording = page.getByRole("dialog", { name: "Script-only call wording", exact: true });
  const prefix = "Check <Left>";
  const customCall = "Touchdown & Reset";
  const suffix = "On two";
  const fullWording = `${prefix} ${customCall} ${suffix}`;
  await wording.getByLabel("Prefix", { exact: true }).fill(prefix);
  await wording.getByRole("button", { name: "Purple prefix color" }).click();
  await wording.getByLabel(/^Custom call/).fill(customCall);
  await wording.getByLabel("Suffix / tag", { exact: true }).fill(suffix);
  await wording.getByRole("button", { name: "Green suffix color" }).click();
  await wording.getByRole("button", { name: "Save wording", exact: true }).press("Enter");
  await expect(wording).toBeHidden();
  await expect(row.locator(".full-call")).toHaveText(fullWording);

  await page.locator("#script .script-workbench-primary-actions").getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => page.evaluate((name) => getSavedScripts().find((entry) => entry.name === name)?.plays[1]?.scriptCallOverride, practiceName)).toBe(customCall);
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.locator("#script .page-actions-open-btn").click();
  const actions = page.locator("#pageActionsSheet");
  await actions.getByRole("button", { name: /^Load\b/ }).click();
  await actions.getByRole("button", { name: new RegExp(`^${practiceName}`) }).click();
  await expect(row.locator(".full-call")).toHaveText(fullWording);
  await expect(row.locator(".script-call-prefix")).toHaveCSS("color", "rgb(109, 40, 217)");
  await expect(row.locator(".script-call-suffix")).toHaveCSS("color", "rgb(21, 128, 61)");

  await row.locator(".script-present-btn").press("Enter");
  for (const [name, selector] of modes) {
    await presenter(page).getByRole("button", { name, exact: true }).press("Enter");
    const call = presenter(page).locator(selector);
    await expect(title(page)).toHaveText(fullWording);
    await expect(call).toContainText(fullWording);
    await expect(call).not.toContainText(install.play);
    await expect(call.locator(".script-call-prefix")).toHaveCSS("color", "rgb(109, 40, 217)");
    await expect(call.locator(".script-call-suffix")).toHaveCSS("color", "rgb(21, 128, 61)");
    await expect.poll(() => call.evaluate((headline) => {
      const bounds = headline.getBoundingClientRect();
      const wording = document.createRange();
      wording.selectNodeContents(headline);
      return Array.from(wording.getClientRects()).every((line) => line.left >= bounds.left - 1 && line.right <= bounds.right + 1);
    }), { message: `${name} shows the full authored call width` }).toBe(true);
  }
  await expect(presenter(page).locator(".pp-coach-section-call")).toContainText(fullWording);
  await page.screenshot({ path: testInfo.outputPath("script-presentation-saved-wording.png"), animations: "disabled", scale: "css" });
  await presenter(page).getByRole("button", { name: "Close presentation" }).press("Enter");

  await goToTab(page, "playbook");
  const bookRow = page.locator("#playbookTable tbody tr").filter({ hasText: install.play });
  await bookRow.getByRole("button", { name: /Present .*Audit Counter/ }).click();
  await expect(title(page)).toContainText(install.play);
  await expect(presenter(page).locator("#playPresentationBody")).toContainText(install.protection);
  await expect(presenter(page)).not.toContainText(customCall);
});
