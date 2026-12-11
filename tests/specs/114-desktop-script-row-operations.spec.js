const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable loopback practice rows.");

const first = "Inside Run";
const second = "Team Pass";
const third = "Red Zone";
const list = (page) => page.getByTestId("script-plays");
const row = (page, name) => list(page).locator("[data-drag='scriptStart']").filter({
  has: page.getByText(name, { exact: true }),
});
const header = (page, name) => list(page).getByRole("region", { name: `${name} period`, exact: true });
const selected = (page) => list(page).locator(".bulk-selected .full-call");
const selectionCount = (page) => page.locator("#bulkEditIndicator");

function rowOrder(page) {
  return list(page).locator(".ph-label-input, .full-call").evaluateAll((elements) =>
    elements.map((element) => element.value ?? element.textContent.trim()));
}

async function openHistory(page) {
  await page.locator("#script .page-actions-open-btn").press("Enter");
  await page.getByRole("dialog", { name: "Practice Script actions" }).getByRole("button", { name: "Workspace Tools" }).press("Enter");
  const tools = page.getByRole("dialog", { name: "Workspace tools" });
  const disclosure = tools.locator('[data-script-tools-section="history"] summary');
  if (!await disclosure.evaluate((element) => element.parentElement.open)) await disclosure.press("Enter");
  return tools;
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Script editing only.");
  await page.route(/https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, (route) => route.abort());
  await page.route("**/videos/manifest", (route) => route.fulfill({ json: { mediaIds: [] } }));
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.evaluate(({ first, second, third }) => {
    const add = (id, formation, play, reps = 1) => ({
      id, formation, play, reps, type: "Run", playbookId: `source-${id}`, mediaId: `media-${id}`,
    });
    script = [
      { id: "period-a", isSeparator: true, label: first, minutes: 7 },
      add("counter", "Zulu", "Counter", 3),
      add("power", "Alpha", "Power"),
      add("slice", "Mike", "Slice", 2),
      { id: "period-b", isSeparator: true, label: second, minutes: 9 },
      add("mesh", "Trips", "Mesh"),
      add("check", "Bunch", "Checkdown"),
      { id: "period-c", isSeparator: true, label: third, minutes: 5 },
      add("option", "Doubles", "Option"),
      add("jet", "Wing", "Jet"),
    ];
    renderScript();
  }, { first, second, third });
});

test("period selection, sort and move keep exactly the checked reps through history", async ({ page }, info) => {
  const selectAll = page.getByRole("checkbox", { name: "Select All", exact: true });
  await selectAll.check();
  await expect(selectionCount(page)).toHaveText("7 selected");
  await selectAll.uncheck();
  const organize = header(page, first).locator(".period-tools-menu");
  await organize.locator("summary").press("Enter");
  await organize.getByRole("button", { name: `Select or deselect plays in ${first}`, exact: true }).press("Enter");
  await expect(selectionCount(page)).toHaveText("3 selected");
  await row(page, "Alpha Power").getByRole("checkbox").uncheck();
  await expect(selected(page)).toHaveText(["Zulu Counter", "Mike Slice"]);

  await page.locator("#scriptSortField").selectOption({ label: "Formation" });
  await page.getByRole("button", { name: "Sort All", exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Alpha Power", "Mike Slice", "Zulu Counter", second, "Bunch Checkdown", "Trips Mesh", third, "Doubles Option", "Wing Jet",
  ]);
  await expect(selected(page)).toHaveText(["Mike Slice", "Zulu Counter"]);
  const move = row(page, "Zulu Counter").getByRole("button", { name: "Open move options for Zulu Counter", exact: true });
  const moveMenu = page.locator(".script-move-menu");
  const toPeriod = moveMenu.getByRole("button", { name: /Move 2 plays to another period/ });
  await move.press("Enter");
  await expect(toPeriod).toBeFocused();
  await page.screenshot({ path: info.outputPath("selection-move-menu.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(move).toBeFocused();
  await expect(moveMenu).toBeHidden();
  await move.press("Enter");
  await toPeriod.press("Enter");
  const picker = page.getByRole("dialog", { name: /Move Selection To Period/ });
  await picker.getByRole("button", { name: /Cancel/ }).press("Enter");
  await expect(picker).toBeHidden();
  await expect(move).toBeFocused();
  await move.press("Enter");
  await toPeriod.press("Enter");
  await picker.getByRole("button", { name: new RegExp(second) }).press("Enter");
  const moved = [first, "Alpha Power", second, "Bunch Checkdown", "Trips Mesh", "Mike Slice", "Zulu Counter", third, "Doubles Option", "Wing Jet"];
  await expect.poll(() => rowOrder(page)).toEqual(moved);
  await expect(selected(page)).toHaveText(["Mike Slice", "Zulu Counter"]);
  await expect(move).toBeFocused();
  await expect(page.locator("#scriptSortStatus")).toHaveText(`Moved 2 plays to ${second}`);

  const tools = await openHistory(page);
  await tools.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Alpha Power", "Mike Slice", "Zulu Counter", second, "Bunch Checkdown", "Trips Mesh", third, "Doubles Option", "Wing Jet",
  ]);
  await expect(selected(page)).toHaveText(["Mike Slice", "Zulu Counter"]);
  await tools.getByRole("button", { name: "Redo", exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(moved);
  await expect(selected(page)).toHaveText(["Mike Slice", "Zulu Counter"]);
  await page.keyboard.press("Escape");
  await page.screenshot({ path: info.outputPath("selected-reps-after-period-move.png"), scale: "css", animations: "disabled" });

  await move.press("Enter");
  await expect(moveMenu.getByRole("button", { name: /Move 2 plays down/ })).toBeDisabled();
  await moveMenu.getByRole("button", { name: /Move 2 plays to top/ }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Alpha Power", second, "Mike Slice", "Zulu Counter", "Bunch Checkdown", "Trips Mesh", third, "Doubles Option", "Wing Jet",
  ]);
  await expect(selected(page)).toHaveText(["Mike Slice", "Zulu Counter"]);

  const teamMenu = header(page, second).locator(".period-tools-menu");
  await teamMenu.locator("summary").press("Enter");
  await teamMenu.getByRole("button", { name: `Sort plays in ${second}`, exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Alpha Power", second, "Bunch Checkdown", "Mike Slice", "Trips Mesh", "Zulu Counter", third, "Doubles Option", "Wing Jet",
  ]);
  await expect(selected(page)).toHaveText(["Mike Slice", "Zulu Counter"]);
  const chosenReps = row(page, "Zulu Counter").getByRole("spinbutton", { name: "Reps for Zulu Counter" });
  await chosenReps.fill("6");
  await expect(chosenReps).toHaveValue("6");
  await page.getByRole("textbox", { name: "Practice Title" }).click();
  await expect(row(page, "Mike Slice").getByRole("spinbutton", { name: "Reps for Mike Slice" })).toHaveValue("6");
  await expect(row(page, "Trips Mesh").getByRole("spinbutton", { name: "Reps for Trips Mesh" })).toHaveValue("1");
  await expect(selectionCount(page)).toBeEmpty();

  await teamMenu.locator("summary").press("Enter");
  const reorder = teamMenu.getByRole("button", { name: `Reorder plays in ${second}`, exact: true });
  const orderDialog = page.getByRole("dialog", { name: `Reorder ${second}`, exact: true });
  await reorder.press("Enter");
  await expect(orderDialog.getByRole("button", { name: "Close reorder modal" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(reorder).toBeFocused();
  await reorder.press("Enter");
  await orderDialog.locator('[data-reorder-move="down"][data-idx="0"]').press("Enter");
  await orderDialog.getByRole("button", { name: /Apply Order/ }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Alpha Power", second, "Mike Slice", "Bunch Checkdown", "Trips Mesh", "Zulu Counter", third, "Doubles Option", "Wing Jet",
  ]);
  await expect(teamMenu.locator("summary")).toBeFocused();
});

test("period Preferred and Copy use the chosen period and preserve existing metadata", async ({ page }) => {
  await page.evaluate(() => {
    Object.assign(script[0], { hideProtection: true });
    Object.assign(script[1], {
      hash: "L", preferredHash: "R", practiceFront: "Odd", practiceCoverage: "Cover 3",
      practiceStunt: "Twist", practiceBlitz: "Sam", protection: "Slide", tempo: "Quick",
    });
    Object.assign(script[2], { preferredHash: "M", defCoverage: "Cover 2", practiceCoverage: "Cover 0" });
    Object.assign(script[5], { preferredHash: "R", practiceFront: "Even" });
    window.auditPeriodClipboard = [];
    navigator.clipboard.writeText = async (text) => { window.auditPeriodClipboard.push(text); };
    renderScript();
  });

  const fields = () => page.evaluate(() => Object.fromEntries(script.filter((item) => !item.isSeparator).map((item) => [
    item.id, [item.hash, item.defFront, item.defCoverage, item.defStunt, item.defBlitz].map((value) => value || ""),
  ])));
  const initial = await fields();
  const menu = header(page, first).locator(".period-tools-menu");
  const preferred = menu.getByRole("button", { name: `Apply preferred metadata to ${first}` });
  const confirm = page.getByRole("dialog", { name: "Apply Preferred" });
  await menu.locator("summary").press("Enter");
  await preferred.press("Enter");
  await expect(confirm).toContainText(`Apply preferred metadata to 3 play(s) in ${first}?`);
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(preferred).toBeFocused();
  expect(await fields()).toEqual(initial);

  await preferred.press("Enter");
  await confirm.getByRole("button", { name: "Apply", exact: true }).press("Enter");
  await expect(page.locator("#scriptSortStatus")).toHaveText(`${first}: 2 play(s) updated`);
  await expect(preferred).toBeFocused();
  expect(await fields()).toEqual({
    ...initial, counter: ["L", "Odd", "Cover 3", "Twist", "Sam"], power: ["M", "", "Cover 2", "", ""],
  });

  const copy = menu.getByRole("button", { name: `Copy ${first} as text` });
  await copy.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("3 plays copied");
  const expectedText = [first, "─".repeat(first.length),
    "1. Zulu Counter  [Run | L | Quick]", "2. Alpha Power  [Run | M]", "3. Mike Slice  [Run]"].join("\n");
  expect(await page.evaluate(() => window.auditPeriodClipboard)).toEqual([expectedText]);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error("Denied by the sandbox fixture"); };
  });
  await copy.press("Enter");
  await expect(page.locator(".toast.show")).toContainText("Clipboard not available");
  await expect(copy).toBeFocused();
  expect(await page.evaluate(() => window.auditPeriodClipboard)).toEqual([expectedText]);
});

test("period Reverse retains selection and returns keyboard focus to the same period", async ({ page }) => {
  const before = await rowOrder(page);
  await row(page, "Zulu Counter").getByRole("checkbox").check();
  await row(page, "Trips Mesh").getByRole("checkbox").check();
  const menu = header(page, first).locator(".period-tools-menu");
  const launcher = menu.locator("summary");
  await launcher.press("Enter");
  await menu.getByRole("button", { name: `Reverse play order in ${first}` }).press("Enter");
  const reversed = [first, "Mike Slice", "Alpha Power", "Zulu Counter", ...before.slice(4)];
  await expect.poll(() => rowOrder(page)).toEqual(reversed);
  await expect(selected(page)).toHaveText(["Zulu Counter", "Trips Mesh"]);
  await expect(page.locator("#scriptSortStatus")).toHaveText(`${first} reversed`);
  await expect(launcher).toBeFocused();

  const tools = await openHistory(page);
  await tools.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(before);
  await expect(selected(page)).toHaveText(["Zulu Counter", "Trips Mesh"]);
  await tools.getByRole("button", { name: "Redo", exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(reversed);
});

test("Backspace edits text while bulk deletion and row More actions target the exact reps", async ({ page }, info) => {
  await row(page, "Zulu Counter").getByRole("checkbox").check();
  await row(page, "Trips Mesh").getByRole("checkbox").check();
  const name = header(page, first).getByRole("textbox", { name: `Name for ${first}` });
  await name.focus();
  await name.evaluate((input) => input.setSelectionRange(input.value.length, input.value.length));
  await name.press("Backspace");
  await expect(page.getByRole("dialog", { name: "Delete Plays" })).toHaveCount(0);
  await expect(header(page, "Inside Ru").getByRole("textbox", { name: "Name for Inside Ru" })).toHaveValue("Inside Ru");

  const confirm = page.getByRole("dialog", { name: "Delete Plays" });
  const checked = row(page, "Zulu Counter").getByRole("checkbox");
  await checked.press("Delete");
  await expect(confirm).toContainText("Delete 2 selected plays?");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(checked).toBeFocused();
  await expect(selected(page)).toHaveText(["Zulu Counter", "Trips Mesh"]);
  await list(page).press("Delete");
  await confirm.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  const afterDelete = ["Inside Ru", "Alpha Power", "Mike Slice", second, "Bunch Checkdown", third, "Doubles Option", "Wing Jet"];
  await expect.poll(() => rowOrder(page)).toEqual(afterDelete);
  await expect(selectionCount(page)).toBeEmpty();
  await list(page).press("ControlOrMeta+z");
  await expect(row(page, "Zulu Counter")).toBeVisible();
  await expect(row(page, "Trips Mesh")).toBeVisible();
  await list(page).press("ControlOrMeta+Shift+Z");
  await expect.poll(() => rowOrder(page)).toEqual(afterDelete);

  await row(page, "Alpha Power").locator(".play-num").click({ button: "right" });
  const contextMenu = page.locator(".cs-context-menu");
  await expect(contextMenu.getByRole("button", { name: /Move Up/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(contextMenu).toBeHidden();
  await expect(row(page, "Alpha Power").getByRole("button", { name: "Open move options for Alpha Power" })).toBeFocused();

  const more = row(page, "Alpha Power").locator(".script-row-actions");
  await more.locator("summary").press("Enter");
  await more.getByRole("button", { name: "Duplicate Alpha Power", exact: true }).press("Enter");
  await expect(row(page, "Alpha Power")).toHaveCount(2);
  await expect(more.first().locator("summary")).toBeFocused();
  const identities = await page.evaluate(() => script.filter((play) => play.play === "Power").map(({ id, playbookId, mediaId }) => ({ id, playbookId, mediaId })));
  expect(new Set(identities.map((play) => play.id)).size).toBe(2);
  expect(identities.map((play) => [play.playbookId, play.mediaId])).toEqual([
    ["source-power", "media-power"], ["source-power", "media-power"],
  ]);
  const copy = row(page, "Alpha Power").nth(1).locator(".script-row-actions");
  await copy.locator("summary").click();
  await copy.getByRole("button", { name: "Remove Alpha Power", exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual(afterDelete);
  await expect(row(page, "Mike Slice").locator(".script-row-actions > summary")).toBeFocused();
  await page.screenshot({ path: info.outputPath("row-more-delete-preserves-periods.png"), scale: "css", animations: "disabled" });
});

test("native row drag resolves the displayed target after a collapsed period", async ({ page }, info) => {
  await header(page, second).getByRole("button", { name: `Collapse ${second}`, exact: true }).press("Enter");
  await expect(row(page, "Trips Mesh")).toHaveCount(0);
  await row(page, "Wing Jet").getByRole("checkbox").check();
  const target = row(page, "Doubles Option");
  await row(page, "Wing Jet").locator(".play-num").dragTo(target, { targetPosition: { x: 65, y: 5 } });
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Zulu Counter", "Alpha Power", "Mike Slice", second, third, "Wing Jet", "Doubles Option",
  ]);
  await expect(selected(page)).toHaveText(["Wing Jet"]);
  await header(page, second).getByRole("button", { name: `Expand ${second}`, exact: true }).press("Enter");
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Zulu Counter", "Alpha Power", "Mike Slice", second, "Trips Mesh", "Bunch Checkdown", third, "Wing Jet", "Doubles Option",
  ]);
  await row(page, "Wing Jet").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("row-drag-period-order.png"), scale: "css", animations: "disabled" });
  await list(page).evaluate((element) => { element.scrollTop = 0; });
  const source = row(page, "Mike Slice").locator(".play-num");
  const firstHeader = header(page, first).locator(".period-header");
  await expect(source).toBeInViewport({ ratio: 1 });
  await expect(firstHeader).toBeInViewport({ ratio: 1 });
  await source.dragTo(firstHeader, { targetPosition: { x: 65, y: 3 } });
  await expect.poll(() => rowOrder(page)).toEqual([
    first, "Mike Slice", "Zulu Counter", "Alpha Power", second, "Trips Mesh", "Bunch Checkdown", third, "Wing Jet", "Doubles Option",
  ]);
  await expect(selected(page)).toHaveText(["Wing Jet"]);
});
