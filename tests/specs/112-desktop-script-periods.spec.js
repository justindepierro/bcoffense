const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable local practice periods and templates.");

const practice = "Period order audit";
const review = "Pressure Review";
const team = "Team Install";
const note = "Alert the back when the pressure changes.";
const red = "rgb(198, 40, 40)";
const toolbar = (page) => page.locator("#script .period-buttons");
const header = (page, label) => page.getByRole("region", { name: `${label} period`, exact: true });
const actions = (page) => page.locator("#script .page-actions-open-btn");
const calls = (page) => page.locator("#scriptPlays .full-call");
const reps = (page) => page.locator("#scriptPlays .play-reps-input");
const headingLabels = (page) => page.locator("#scriptPlays .ph-label-input").evaluateAll((elements) => elements.map((input) => input.value));

async function expectPeriodSettings(page, label) {
  const period = header(page, label);
  await expect(period.locator(".period-header")).toHaveCSS("background-color", red);
  await expect(period.getByRole("textbox", { name: `Notes for ${label}` })).toHaveValue(note);
  await expect(period.getByRole("spinbutton", { name: `Minutes for ${label}` })).toHaveValue("13");
  await expect(period.locator('[data-action="togglePeriodProtection"]')).toHaveAttribute("aria-label", `Show protection for ${label}`);
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop practice periods only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(({ team, note }) => {
    script = [
      { id: "period-team", isSeparator: true, label: team, minutes: 10, color: "#0b2f63" },
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `period-power-${index}`, formation: "Trips", play: `Power ${index + 1}`, type: "Run", reps: 1,
      })),
      { id: "period-pressure", isSeparator: true, label: "Pressure Drill", minutes: 13, notes: note, color: "#c62828", hideProtection: true },
      { id: "period-check", playbookId: "book-check", formation: "Doubles", protection: "Half Slide", play: "Check", type: "Pass", reps: 3 },
      { id: "period-mesh", playbookId: "book-mesh", formation: "Bunch", protection: "Full Slide", play: "Mesh", type: "Pass", reps: 2 },
    ];
    renderScript();
  }, { team, note });
});

test("create, rename, duplicate, move, jump, and delete practice periods through desktop controls", async ({ page }, info) => {
  const add = toolbar(page).getByRole("button", { name: /Add Period/ });
  const newPeriod = page.getByRole("dialog", { name: /New Period/ });
  await add.click();
  await expect(newPeriod.getByRole("textbox", { name: "Period Name" })).toBeFocused();
  await newPeriod.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(newPeriod).toBeHidden();
  await expect(add).toBeFocused();
  await add.press("Enter");
  await newPeriod.getByRole("button", { name: "2-Minute", exact: true }).click();
  await newPeriod.getByRole("spinbutton", { name: "Time (minutes)" }).fill("7");
  await newPeriod.getByRole("button", { name: "Teal", exact: true }).click();
  await newPeriod.getByRole("button", { name: /Add Period/ }).press("Enter");
  await expect(newPeriod).toBeHidden();
  await expect(add).toBeFocused();
  const newHeader = header(page, "2-Minute");
  await expect(newHeader.getByRole("spinbutton", { name: "Minutes for 2-Minute" })).toHaveValue("7");
  await expect(newHeader.locator(".period-header")).toHaveCSS("background-color", "rgb(0, 124, 122)");

  await header(page, "Pressure Drill").getByRole("textbox", { name: "Name for Pressure Drill" }).fill(review);
  await expectPeriodSettings(page, review);
  await expect(calls(page)).toHaveCount(14);

  await actions(page).press("Enter");
  await page.getByRole("dialog", { name: "Practice Script actions" }).getByRole("button", { name: "Workspace Tools" }).press("Enter");
  const tools = page.getByRole("dialog", { name: "Workspace tools" });
  await tools.locator('details[data-script-tools-section="arrange"] summary').press("Enter");
  const organizer = tools.getByRole("button", { name: "Organize Periods" });
  await organizer.click();
  const manager = page.getByRole("dialog", { name: /Organize Practice Periods/ });
  await expect(manager.getByRole("button", { name: "Close period organizer" })).toBeFocused();
  const sortableNames = manager.locator(".script-period-manager-main strong");
  await expect(sortableNames).toHaveText([team, review, "2-Minute"]);
  const addFromOrganizer = manager.getByRole("button", { name: /Add Period/ });
  await addFromOrganizer.click();
  const name = newPeriod.getByRole("textbox", { name: "Period Name" });
  await expect(name).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(addFromOrganizer).toBeFocused();
  await addFromOrganizer.press("Enter");
  await name.fill("Walkthrough");
  await newPeriod.getByRole("button", { name: /Add Period/ }).press("Enter");
  await expect(addFromOrganizer).toBeFocused();
  await expect(sortableNames).toHaveText([team, review, "2-Minute", "Walkthrough"]);

  const duplicate = manager.getByRole("button", { name: `Duplicate ${review}`, exact: true });
  const copy = `${review} (Copy)`;
  await duplicate.press("Enter");
  await expect(sortableNames).toHaveText([team, review, copy, "2-Minute", "Walkthrough"]);
  await expect(duplicate).toBeFocused();
  await expectPeriodSettings(page, copy);
  await expect(calls(page)).toHaveCount(16);

  const up = manager.getByRole("button", { name: `Move ${copy} up`, exact: true });
  const down = manager.getByRole("button", { name: `Move ${copy} down`, exact: true });
  await up.press("Enter");
  await expect(sortableNames).toHaveText([team, copy, review, "2-Minute", "Walkthrough"]);
  await expect(up).toBeFocused();
  await up.press("Enter");
  await expect(sortableNames).toHaveText([copy, team, review, "2-Minute", "Walkthrough"]);
  await expect(up).toBeDisabled();
  await expect(down).toBeFocused();
  await expectPeriodSettings(page, copy);
  await expect(calls(page).nth(0)).toHaveText("Doubles Check");
  await expect(reps(page).nth(0)).toHaveValue("3");
  await expect(calls(page).nth(1)).toHaveText("Bunch Mesh");
  await expect(reps(page).nth(1)).toHaveValue("2");
  await expect(calls(page).nth(2)).toHaveText("Trips Power 1");
  const remove = manager.getByRole("button", { name: `Delete ${copy} and its plays`, exact: true });
  const confirmation = page.getByRole("dialog", { name: "Delete Period", exact: true });
  await remove.press("Enter");
  await expect(confirmation).toContainText(`Delete "${copy}" and its 2 play(s)?`);
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(confirmation).toBeHidden();
  await expect(remove).toBeFocused();
  await expect(sortableNames).toHaveText([copy, team, review, "2-Minute", "Walkthrough"]);
  await page.screenshot({ path: info.outputPath("period-organizer.png"), animations: "disabled", scale: "css" });
  await remove.press("Enter");
  await confirmation.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(sortableNames).toHaveText([team, review, "2-Minute", "Walkthrough"]);
  await expect(manager.getByRole("button", { name: `Delete ${team} and its plays`, exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(manager).toBeHidden();
  await expect(organizer).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions(page)).toBeFocused();

  const timeline = page.getByRole("region", { name: "Practice timeline" });
  const jump = timeline.getByRole("button", { name: /Pressure Review 2 plays/ });
  const list = page.locator("#scriptPlays");
  await list.evaluate((element) => { element.scrollTop = 0; });
  await jump.press("Enter");
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(header(page, review)).toBeInViewport();
  await expect(jump).toBeFocused();
  await expectPeriodSettings(page, review);
  await expect(calls(page)).toHaveCount(14);
  await expect(calls(page).nth(12)).toHaveText("Doubles Check");
  await expect(calls(page).nth(13)).toHaveText("Bunch Mesh");
  await expect.poll(() => headingLabels(page)).toEqual([team, review, "2-Minute", "Walkthrough"]);

  await page.setViewportSize({ width: 1181, height: 640 });
  const library = page.locator("#scriptPlayRail");
  if (!await library.isVisible()) await page.locator("#scriptPlayRailToggle").click();
  await expect(library).toBeVisible();
  await expect(timeline).not.toContainText("Manage in period");
  await expect(timeline.locator(".script-timeline-jump")).toHaveCount(4);
  await jump.press("Enter");
  await expect(jump).toBeFocused();
  expect(await jump.evaluate((button) => {
    const control = button.getBoundingClientRect();
    const card = button.closest(".script-timeline-card").getBoundingClientRect();
    return control.top >= card.top && control.bottom <= card.bottom;
  })).toBe(true);
  for (const name of ["Build", "Field", "Present All"]) {
    const button = page.locator("#script .script-section-head").getByRole("button", { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 1 });
    expect(await button.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
  }
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("period-timeline-library-open-1181.png"), animations: "disabled", scale: "css" });
});

test("saved period templates restore color, minutes, notes, settings, and the ordered reps after reload", async ({ page }, info) => {
  const source = header(page, "Pressure Drill");
  const template = "Pressure Review Template";
  const legacy = "Legacy Install Template";
  await page.evaluate((name) => {
    periodTemplates = [{ id: 24, name, minutes: 5, plays: [] }];
    storageManager.set(STORAGE_KEYS.PERIOD_TEMPLATES, periodTemplates);
    refreshPeriodTemplateQuickPick();
  }, legacy);
  const more = source.locator(".period-header-more");
  await more.locator("summary").press("Enter");
  const panel = more.locator(".period-header-more-panel");
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1181, height: 640 }]) {
    await page.setViewportSize(viewport);
    await panel.scrollIntoViewIfNeeded();
    const fit = await panel.evaluate((menu) => {
      const labels = [...menu.querySelectorAll(".ph-period-setting, .remove")];
      const notes = menu.closest(".period-header").querySelector(".ph-notes-input").getBoundingClientRect();
      return {
        labelsFit: labels.every((button) => button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight),
        avoidsNotes: menu.getBoundingClientRect().right <= notes.left + 1,
      };
    });
    expect(fit, `Period actions at ${viewport.width}×${viewport.height}`).toEqual({ labelsFit: true, avoidsNotes: true });
    await page.screenshot({ path: info.outputPath(`period-more-${viewport.width}.png`), animations: "disabled", scale: "css" });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const saveTemplate = more.getByRole("button", { name: "Save Pressure Drill as a template", exact: true });
  await saveTemplate.press("Enter");
  const prompt = page.getByRole("dialog", { name: "Save Template" });
  const promptInput = prompt.getByRole("textbox");
  await expect(promptInput).toBeFocused();
  await expect(promptInput).toHaveValue("Pressure Drill");
  await promptInput.fill(template);
  await promptInput.press("Enter");
  await expect(prompt).toBeHidden();
  await expect(saveTemplate).toBeFocused();

  const fromTemplate = toolbar(page).getByRole("button", { name: /From Template/ });
  const picker = page.getByRole("dialog", { name: /Insert from Template/ });
  await fromTemplate.click();
  const filter = picker.getByRole("textbox", { name: "Search period templates" });
  await expect(filter).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(fromTemplate).toBeFocused();
  await fromTemplate.press("Enter");
  await picker.getByRole("button", { name: /Manage/ }).press("Enter");
  const back = page.getByRole("dialog", { name: /Manage Period Templates/ }).getByRole("button", { name: /Back to Insert/ });
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(picker.getByRole("button", { name: /Manage/ })).toBeFocused();
  await filter.fill("No matching template");
  await expect(picker).toContainText("No templates match this search");
  await filter.fill("Pressure Review");
  const preview = picker.getByRole("button", { name: `Preview template ${template}` });
  await preview.press("Enter");
  await expect(preview).toBeFocused();
  await expect(picker.locator(".template-preview-line")).toHaveCount(2);
  await expect(picker.locator(".template-preview-line").first()).toContainText("Check");
  await expect(picker.locator(".template-preview-line").nth(1)).toContainText("Mesh");
  await page.screenshot({ path: info.outputPath("period-template-picker.png"), animations: "disabled", scale: "css" });
  await picker.getByRole("button", { name: "Insert Selected", exact: true }).press("Enter");
  await expect(picker).toBeHidden();
  await expect(fromTemplate).toBeFocused();
  await expectPeriodSettings(page, template);
  await expect(calls(page)).toHaveCount(16);
  await expect(calls(page).nth(14)).toHaveText("Doubles Check");
  await expect(calls(page).nth(15)).toHaveText("Bunch Mesh");
  await expect(reps(page).nth(14)).toHaveValue("3");
  await expect(reps(page).nth(15)).toHaveValue("2");

  const title = page.getByRole("textbox", { name: "Practice Title" });
  await title.fill(practice);
  await page.getByRole("group", { name: "Primary script actions" }).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast.show")).toContainText(practice);
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await actions(page).press("Enter");
  await page.getByRole("dialog", { name: "Practice Script actions" }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Load practice script" }).getByRole("button", { name: /Period order audit/ }).first().press("Enter");
  await expect(title).toHaveValue(practice);
  await expect.poll(() => headingLabels(page)).toEqual([team, "Pressure Drill", template]);
  await expectPeriodSettings(page, template);
  const quick = toolbar(page).getByRole("combobox", { name: "Quick insert period template" });
  await quick.selectOption({ label: `${template} (2)` });
  await expect(quick).toHaveValue("");
  await expect(header(page, template)).toHaveCount(2);
  await expect(calls(page)).toHaveCount(18);
  await expect(calls(page).nth(16)).toHaveText("Doubles Check");
  await expect(calls(page).nth(17)).toHaveText("Bunch Mesh");
  await expect(reps(page).nth(16)).toHaveValue("3");
  await expect(reps(page).nth(17)).toHaveValue("2");
  await expect(header(page, template).last().locator(".period-header")).toHaveCSS("background-color", red);
  await quick.selectOption({ label: `${legacy} (0)` });
  await expect(header(page, legacy).locator(".period-header")).toHaveCSS("background-color", "rgb(23, 58, 106)");
  await expect(header(page, legacy).getByRole("spinbutton", { name: `Minutes for ${legacy}` })).toHaveValue("5");
  await assertNoHorizontalOverflow(page);
});

test("Template previews preserve legacy records, source links and nested practice edits", async ({ page }) => {
  const result = await page.evaluate(() => {
    const source = { id: "legacy-play", type: "Option", formation: "Wing", play: "Power", preferredDown: "2, 3" };
    plays = [source];
    invalidatePlaybookRuntimeIndex();
    const row = { ...source, type: "Pass", preferredDown: "1", reps: "3", playerAssignments: { qb: "original" } };
    script = [{ isSeparator: true, id: "p1", label: "Team" }, row];
    const legacy = { old: { name: "Old install", plays: safeDeepClone(script), extra: "keep" } };
    storageManager.set(STORAGE_KEYS.SCRIPT_TEMPLATES, legacy);
    const [day] = getScriptTemplates();
    const dayPreview = scriptTemplateSummary(day.rows);
    const period = { name: "Team", plays: [cloneScriptPeriodPlay(getPeriodPlays(0)[0], null)] };
    periodTemplates = [period];
    storageManager.set(STORAGE_KEYS.PERIOD_TEMPLATES, periodTemplates);
    const lines = getTemplatePreviewLines(period);
    doInsertTemplate(0);
    script.at(-1).playerAssignments.qb = "changed";
    const originalSet = storageManager.set;
    storageManager.set = () => false;
    let failed;
    try { failed = commitPeriodTemplates([...periodTemplates, { name: "Failed" }]); }
    finally { storageManager.set = originalSet; }
    return {
      dayPreview, lines, failed, source: script.at(-1).playbookId, draftType: getScriptPlanningPlay(script.at(-1)).type,
      count: periodTemplates.length, quarterback: period.plays[0].playerAssignments.qb,
      untouched: JSON.stringify(legacy) === JSON.stringify(storageManager.get(STORAGE_KEYS.SCRIPT_TEMPLATES)),
    };
  });
  expect(result).toMatchObject({ dayPreview: "3 planned reps · 1R/0P by call", failed: false,
    count: 1, source: "legacy-play", draftType: "Option", quarterback: "original", untouched: true });
  expect(result.lines[0]).toContain("Option · 2nd / 3rd · 3 reps");
});
