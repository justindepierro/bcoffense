const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 800 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable practice scripts.");

const title = "Wednesday Install & Review";
const date = "2026-12-09";
const calls = (page) => page.locator("#scriptPlays .full-call");
const actions = (page) => page.locator("#script .page-actions-open-btn");

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop workbench only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
});

test("workbench views preserve the working practice and the timeline scrolls the rep list", async ({ page }, info) => {
  await page.evaluate(() => {
    script = [
      { id: "audit-warmup", isSeparator: true, label: "Warmup", minutes: 8 },
      ...Array.from({ length: 18 }, (_, index) => ({
        id: `audit-run-${index}`, formation: "Trips", play: `Counter ${index + 1}`, type: "Run", reps: 2,
      })),
      { id: "audit-review", isSeparator: true, label: "Team Review", minutes: 12 },
      { id: "audit-review-play", formation: "Doubles", play: "Mesh Review", type: "Pass", reps: 3 },
    ];
    renderScript();
  });
  await page.getByRole("textbox", { name: "Practice Title" }).fill(title);
  await page.locator("#scriptDate").fill(date);

  const view = page.getByRole("combobox", { name: "View", exact: true });
  const toggle = page.getByRole("group", { name: "Script view mode" });
  const field = toggle.getByRole("button", { name: "Field", exact: true });
  const build = toggle.getByRole("button", { name: "Build", exact: true });
  const timeline = page.getByRole("region", { name: "Practice timeline" });
  const edit = page.locator('#scriptPlays .script-item[data-idx="1"] [data-field="defFront"]');
  await expect(view).toHaveValue("basic");
  await expect(edit).toBeHidden();
  const getCallFont = () => calls(page).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const gridFont = await getCallFont();
  await view.selectOption({ label: "Expanded" });
  await expect(edit).toBeVisible();
  await view.selectOption({ label: "Run View" });
  await expect(edit).toBeHidden();
  await expect(calls(page)).toHaveCount(19);

  await view.focus();
  await view.selectOption({ label: "Field View" });
  await expect(view).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-pressed", "true");
  await expect(build).toHaveAttribute("aria-pressed", "false");
  await expect(timeline).toBeHidden();
  await expect(calls(page)).toHaveCount(19);
  expect(await getCallFont()).toBeGreaterThan(gridFont);
  await expect(page.getByRole("textbox", { name: "Name for Warmup" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("practice-field-view.png"), animations: "disabled", scale: "css" });
  await build.press("Enter");
  await expect(view).toHaveValue("basic");
  await expect(build).toBeFocused();
  await expect(build).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("textbox", { name: "Practice Title" })).toHaveValue(title);
  await expect(page.locator("#scriptDate")).toHaveValue(date);
  await expect(timeline).toContainText("2 periods • 39 reps • 20 min");

  const list = page.locator("#scriptPlays");
  const tab = page.getByTestId("tab-script");
  const tabBefore = await tab.boundingBox();
  const jump = timeline.getByRole("button", { name: /Team Review 1 play • 3 reps • 12 min/ });
  const review = list.getByRole("region", { name: "Team Review period" });
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
  await jump.press("Enter");
  await expect.poll(() => review.evaluate((el) => {
    const period = el.getBoundingClientRect();
    const list = document.getElementById("scriptPlays");
    const viewport = list.getBoundingClientRect();
    return {
      periodVisible: period.top >= viewport.top && period.bottom <= viewport.bottom,
      scrolled: list.scrollTop > 0,
      periodTop: period.top, periodBottom: period.bottom,
      listTop: viewport.top, listBottom: viewport.bottom,
      scrollTop: list.scrollTop, maxScroll: list.scrollHeight - list.clientHeight,
    };
  })).toMatchObject({ periodVisible: true, scrolled: true });
  expect((await tab.boundingBox()).y).toBeCloseTo(tabBefore.y, 0);
  await expect(jump).toBeFocused();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("practice-timeline-jump.png"), animations: "disabled", scale: "css" });
});

test("saved scripts and packet setup stay in the working practice context", async ({ page }, info) => {
  await page.evaluate(() => {
    script = [
      { id: "audit-context-period", isSeparator: true, label: "Team Install", minutes: 12 },
      { id: "audit-context-counter", formation: "Trips", play: "Counter Review", type: "Run" },
      { id: "audit-context-mesh", formation: "Doubles", play: "Mesh Review", type: "Pass" },
    ];
    renderScript();
  });
  const nameInput = page.getByRole("textbox", { name: "Practice Title" });
  const dateInput = page.locator("#scriptDate");
  const save = page.getByRole("group", { name: "Primary script actions" }).getByRole("button", { name: "Save", exact: true });
  await nameInput.fill("Coach Install Library Copy");
  await dateInput.fill("2026-12-08");
  await save.click();
  await expect(page.locator(".toast.show")).toContainText("Coach Install Library Copy");
  await nameInput.fill(title);
  await dateInput.fill(date);

  const hub = page.getByRole("dialog", { name: "Practice Script actions", exact: true });
  const load = hub.getByRole("button", { name: "Load", exact: true });
  const library = page.getByRole("dialog", { name: "Load practice script", exact: true });
  await actions(page).press("Enter");
  await load.press("Enter");
  const back = library.getByRole("button", { name: /Back/ });
  await expect(back).toBeFocused();
  await expect(library.locator('[data-action="loadScriptFromActions"]')).toHaveCount(1);
  await back.press("Enter");
  await expect(load).toBeFocused();
  await expect(nameInput).toHaveValue(title);
  await expect(dateInput).toHaveValue(date);

  await hub.getByRole("button", { name: "Workspace Tools" }).press("Enter");
  const tools = page.getByRole("dialog", { name: "Workspace tools" });
  await expect(tools.getByRole("button", { name: "Close script tools" })).toBeFocused();
  await tools.locator('details[data-script-tools-section="output"] summary').press("Enter");
  const packet = tools.getByRole("button", { name: "Print Packet", exact: true });
  await packet.press("Enter");
  const setup = page.getByRole("dialog", { name: "Diagram packet" });
  await expect(setup.getByRole("textbox", { name: "Packet title" })).toHaveValue(`${title} Diagram Packet`);
  await setup.getByRole("button", { name: "Build Preview" }).click();
  const preview = page.getByRole("dialog", { name: "Practice Script Packet Print Preview" });
  await expect(preview.locator(".script-packet-page-context").first()).toContainText("Dec 9, 2026");
  await expect(preview.locator(".script-packet-page-context").first()).toContainText(title);
  await expect(preview).toContainText("Counter Review");
  await expect(preview).toContainText("Mesh Review");
  await page.screenshot({ path: info.outputPath("current-practice-packet.png"), animations: "disabled", scale: "css" });
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(packet).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions(page)).toBeFocused();
  await expect(nameInput).toHaveValue(title);
  await expect(dateInput).toHaveValue(date);
  await expect(calls(page)).toHaveText(["Trips Counter Review", "Doubles Mesh Review"]);

  await save.click();
  await expect(page.locator(".toast.show")).toContainText(title);
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await actions(page).press("Enter");
  await load.press("Enter");
  const saved = library.getByRole("button", { name: /Wednesday Install & Review/ }).first();
  await expect(saved).toContainText("2 plays");
  await saved.press("Enter");
  await expect(library).toBeHidden();
  await expect(nameInput).toHaveValue(title);
  await expect(dateInput).toHaveValue(date);
  await expect(calls(page)).toHaveText(["Trips Counter Review", "Doubles Mesh Review"]);
  const surface = page.getByRole("group", { name: "Script view mode" });
  await surface.getByRole("button", { name: "Field" }).press("Enter");
  const fieldLoad = page.locator("#script .script-field-load-btn");
  await fieldLoad.press("Enter");
  await expect(tools.locator("#savedScriptsList")).toContainText(title);
  await page.keyboard.press("Escape");
  await expect(fieldLoad).toBeFocused();
  await surface.getByRole("button", { name: "Build" }).press("Enter");
  await expect(nameInput).toHaveValue(title);
  await expect(dateInput).toHaveValue(date);
  await assertNoHorizontalOverflow(page);
});
