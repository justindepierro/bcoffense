const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const cell = (page, index) => page.locator(`#wristbandGrid [data-cell-idx="${index}"]`);
const editor = (page) => page.locator("#cellPopupOverlay");
const search = (page) => editor(page).locator("#cellPlaySearch");
const variant = (page) => editor(page).getByRole("combobox", { name: "Active personnel variant" });
const editorButton = (page, name) => editor(page).getByRole("button", { name });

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

async function seedCards(page, { player = false, materialized = false } = {}) {
  await page.locator(player
    ? '#wristband [data-action="startPlayerWristband"]'
    : '#wristband [data-action="startClassicWristband"][data-arg="2"]').click();
  await page.evaluate(async (materialized) => {
    const play = (id, name, formation, extra = {}) => ({ id, play: name, formation, type: "Run", personnel: "11", ...extra });
    plays = [
      play("editor-power", "Editor Power", "Rip", {
        personnelVariants: [{ id: "editor-heavy", personnel: "22", overrides: { formation: "Heavy Rip", lineCall: "Heavy Line" } }],
      }),
      play("editor-jet", "Editor Jet", "Trips", {
        respQ: "Read the flat",
        personnelVariants: [{ id: "editor-spread", personnel: "10", overrides: { formation: "Spread Trips", playerRules: { respQ: "Throw the glance" } } }],
      }),
      play("editor-neighbor", "Editor Neighbor", "Wing"),
      play("editor-counter", "Editor Counter", "Liz"),
      play("editor-same", "Editor Same", "Doubles"),
      play("editor-can", "Editor Alert", "Bunch"),
    ];
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed the test playbook");
    const data = createEmptyWristbandCardData();
    data[0] = materialized
      ? { ...getEffectivePlayVariant(plays[0], "editor-heavy"), formation: "Frozen Heavy Rip", sourcePlayId: plays[0].id, cellNote: "Keep the note" }
      : plays[0];
    data[2] = plays[2];
    wristbandCards = [{ id: "cell-editor-test", name: "Opening", data }];
    currentCardIndex = 0;
    cellCustomizations = {};
    refreshWristbandCardView();
  }, materialized);
}

async function pickCall(page, call, { keyboard = false } = {}) {
  await search(page).fill(call);
  const option = editor(page).locator(".cell-play-option", { hasText: call });
  await expect(option).toHaveCount(1);
  if (keyboard) {
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  } else {
    await option.click();
  }
}

async function saveAndReload(page, name) {
  await page.getByTestId("save-wristband").press("Enter");
  const save = page.getByRole("dialog", { name: "Save Wristband As", exact: true });
  await save.getByRole("textbox").fill(name);
  await save.getByRole("button", { name: "OK", exact: true }).press("Enter");
  await expect(save).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);

  await page.reload();
  await expect(page.locator("body")).toHaveClass(/\bapp-ready\b/);
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "wristband");
  const landingLibrary = page.locator('#wristband [data-action="openSavedWristbandManager"]:visible');
  if (await landingLibrary.isVisible()) {
    await landingLibrary.press("Enter");
  } else {
    await page.locator('#wristband [data-action="openPageActions"]:visible').press("Enter");
    await page.locator("#pageActionsSheet").getByRole("button", { name: /^Load$/ }).press("Enter");
  }
  const library = page.locator("#wbSavedManagerOverlay");
  await library.locator(".saved-script-card", { hasText: name }).getByRole("button", { name: "Load", exact: true }).press("Enter");
  await expect(library).toBeHidden();
  await expect(page.locator("#wbActiveSaveTitle")).toHaveText(name);
}

test("Choosing a play on an empty card contains focus and restores the empty prompt on Cancel", async ({ page }) => {
  await page.locator('#wristband [data-action="startClassicWristband"][data-arg="2"]').click();
  const emptyPrompt = page.getByRole("button", { name: "Choose a Play", exact: true });
  await emptyPrompt.press("Enter");
  await expect(search(page)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(editorButton(page, /^Apply$/)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(search(page)).toBeFocused();
  await pickCall(page, "Buck Sweep", { keyboard: true });
  await editorButton(page, /^Cancel$/).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(emptyPrompt).toBeVisible();
  await expect(emptyPrompt).toBeFocused();
  await expect(cell(page, 0)).toHaveAccessibleName(/number 11, empty/);
});

test("Popup Paste enables after Copy and preserves call and formatting as one undoable edit", async ({ page }, testInfo) => {
  await seedCards(page);
  const copy = editorButton(page, /Copy Cell/);
  const paste = editorButton(page, /Paste Cell/);
  const undo = page.locator("#wristbandUndoBtn");
  const redo = page.locator("#wristbandRedoBtn");

  await cell(page, 1).press("Enter");
  await expect(copy).toBeDisabled();
  await expect(paste).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(cell(page, 1)).toBeFocused();

  await cell(page, 0).press("Enter");
  await variant(page).selectOption("editor-heavy");
  await editorButton(page, "Sky background").press("Enter");
  await editor(page).locator("#cellCustomWriteIn").fill("Outside shoulder");
  await copy.press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 0)).toBeFocused();
  await expect(cell(page, 0)).toContainText("Heavy Rip Editor Power");
  await expect(cell(page, 0)).toContainText("Outside shoulder");

  await cell(page, 1).press("Enter");
  await expect(paste).toBeEnabled();
  await paste.press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 1)).toBeFocused();
  await expect(cell(page, 1)).toContainText("Heavy Rip Editor Power");
  await expect(cell(page, 1)).toContainText("Outside shoulder");
  await expect(cell(page, 1)).toHaveCSS("background-color", await cell(page, 0).evaluate((el) => getComputedStyle(el).backgroundColor));

  const previousColor = await cell(page, 2).evaluate((el) => getComputedStyle(el).backgroundColor);
  await cell(page, 2).press("Enter");
  await editorButton(page, "Rose background").press("Enter");
  await expect(editorButton(page, "Rose background")).toHaveAttribute("aria-pressed", "true");
  await paste.click();
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 2)).toBeFocused();
  await expect(cell(page, 2)).toContainText("Heavy Rip Editor Power");
  await undo.press("Enter");
  await expect(cell(page, 2)).toContainText("Editor Neighbor");
  await expect(cell(page, 2)).toHaveCSS("background-color", previousColor, { timeout: 3000 });
  await expect(cell(page, 1)).toContainText("Heavy Rip Editor Power");
  await redo.press("Enter");
  await expect(cell(page, 2)).toContainText("Heavy Rip Editor Power");
  await page.screenshot({ path: testInfo.outputPath("wristband-popup-pasted-cell.png"), animations: "disabled", scale: "css" });

  await saveAndReload(page, "Popup Paste Audit");
  await cell(page, 2).press("Enter");
  await expect(variant(page)).toHaveValue("editor-heavy");
  await expect(editorButton(page, "Sky background")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page).locator("#cellCustomWriteIn")).toHaveValue("Outside shoulder");
  await page.keyboard.press("Escape");
  await expect(cell(page, 2)).toBeFocused();
});

test("cell discussion opens the correct thread and returns to the same cell", async ({ page }) => {
  const threadId = "11::Rip::Editor Power";
  const threadRequests = [];
  await page.route("**/api/threads/**", (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1));
    if (id === "batch-counts") return route.fulfill({ json: { ok: true, counts: {} } });
    threadRequests.push(id);
    return route.fulfill({ json: {
      ok: true,
      thread: { id, total: 1, locked: false },
      posts: [{ id: "wristband-note", authorId: "coach", authorName: "Audit Coach", authorRole: "coach",
        body: "Check the inside handoff on Editor Power.", postType: "comment", moderationStatus: "approved",
        createdAt: Math.floor(Date.now() / 1000) - 90, replies: [], reactions: [] }],
      hasMore: false,
    } });
  });
  await seedCards(page);
  await cell(page, 0).press("Enter");
  const opener = editorButton(page, /^Discussion$/);
  await opener.press("Enter");
  const discussion = page.getByRole("dialog", { name: "Play Discussion", exact: true });
  await expect(discussion).toContainText("Rip Editor Power");
  await expect(discussion).toContainText("Check the inside handoff on Editor Power.");
  await expect(discussion.getByRole("button", { name: "Close discussion" })).toBeFocused();
  expect([...new Set(threadRequests)]).toEqual([threadId]);

  await page.keyboard.press("Escape");
  await expect(discussion).toBeHidden();
  await expect(opener).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 0)).toBeFocused();
  await expect(cell(page, 2)).toContainText("Editor Neighbor");
});

test("Apply commits the chosen play while Cancel and Escape preserve the exact cells", async ({ page }, testInfo) => {
  await seedCards(page);
  await cell(page, 1).press("E");
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue("E");
  await pickCall(page, "Editor Jet", { keyboard: true });
  await expect(editor(page)).toContainText("Editor Jet");
  await editorButton(page, /^Cancel$/).click();
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 1)).not.toContainText("Editor Jet");
  await expect(cell(page, 1)).toBeFocused();

  await cell(page, 0).click({ button: "right" });
  await expect(editor(page)).toHaveAccessibleName(/Edit Cell #11/);
  await editorButton(page, /Change Play/).click();
  await pickCall(page, "Editor Jet");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 0)).toContainText("Editor Power");
  await expect(cell(page, 0)).toBeFocused();

  await cell(page, 1).click();
  await expect(editor(page)).toHaveAccessibleName(/Add Play to Cell #12/);
  await search(page).fill("no result test");
  await expect(editor(page)).toContainText("No plays match filters");
  await pickCall(page, "Editor Jet");
  await editorButton(page, /^Apply$/).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 1)).toContainText("Editor Jet");
  await expect(cell(page, 1)).toBeFocused();
  await expect(cell(page, 2)).toContainText("Editor Neighbor");

  await cell(page, 1).press("Space");
  await editorButton(page, /Remove Play/).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 1)).not.toContainText("Editor Jet");
  await expect(cell(page, 1)).toBeFocused();
  await expect(cell(page, 0)).toContainText("Editor Power");
  await expect(cell(page, 2)).toContainText("Editor Neighbor");
  await page.screenshot({ path: testInfo.outputPath("cleared-classic-cell.png"), animations: "disabled", scale: "css" });
});

test("Replace shows the chosen play's personnel options and preserves keyboard controls", async ({ page }, testInfo) => {
  await seedCards(page);
  await cell(page, 0).press("Enter");
  await expect(variant(page).locator("option")).toHaveText(["11 · Primary", "22"]);
  await editorButton(page, /Change Play/).press("Enter");
  await pickCall(page, "Editor Jet", { keyboard: true });
  await expect(variant(page).locator("option")).toHaveText(["11 · Primary", "10"]);
  await expect(variant(page)).toHaveValue("base");
  await expect(variant(page)).toBeFocused();
  await variant(page).selectOption("editor-spread");
  await expect(variant(page)).toBeFocused();
  await editor(page).getByRole("checkbox", { name: "11", exact: true }).press("Space");
  await expect(editor(page).getByRole("checkbox", { name: "11", exact: true })).toBeChecked();
  await expect(editorButton(page, /^Apply$/)).toBeInViewport({ ratio: 1 });
  await expect(editorButton(page, /^Cancel$/)).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".toast", { hasText: "Logged in as Coach" })).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("replacement-personnel.png"), animations: "disabled", scale: "css" });
  await editorButton(page, /^Apply$/).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 0)).toContainText("Spread Trips");
  await expect(cell(page, 0)).toContainText("Editor Jet");
  await expect(cell(page, 0)).toBeFocused();
  await saveAndReload(page, "Classic Cell Editor Audit");
  await cell(page, 0).press("Enter");
  await expect(variant(page)).toHaveValue("editor-spread");
  await expect(editor(page).getByRole("checkbox", { name: "11", exact: true })).toBeChecked();
  await editorButton(page, /^Cancel$/).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 0)).toBeFocused();
});

test("Short desktop keeps Apply and Cancel visible while the cell editor scrolls", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 650 });
  await seedCards(page);
  await cell(page, 0).click();
  await expect(editorButton(page, /^Apply$/)).toBeInViewport({ ratio: 1 });
  await expect(editorButton(page, /^Cancel$/)).toBeInViewport({ ratio: 1 });
  await editorButton(page, /Change Play/).press("Enter");
  await pickCall(page, "Editor Jet", { keyboard: true });
  await expect(variant(page)).toBeFocused();
  await expect(variant(page)).toBeInViewport({ ratio: 1 });
  await expect(editorButton(page, /^Apply$/)).toBeInViewport({ ratio: 1 });
  await expect(editorButton(page, /^Cancel$/)).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".toast", { hasText: "Logged in as Coach" })).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("short-desktop-cell-actions.png"), animations: "disabled", scale: "css" });
  await editorButton(page, /^Cancel$/).click();
  await expect(cell(page, 0)).toHaveAccessibleName(/Editor Power/);
});

test("Cell palette selections expose their pressed state and follow Apply or Cancel", async ({ page }) => {
  await seedCards(page);
  await cell(page, 0).press("Enter");
  const noBackground = editorButton(page, "No background color");
  const greenBackground = editorButton(page, "Light Green background");
  const purpleText = editorButton(page, "Purple text");
  const blueBorder = editorButton(page, "Border color: Blue");
  await expect(noBackground).toHaveAttribute("aria-pressed", "true");
  await greenBackground.press("Space");
  await purpleText.press("Space");
  await blueBorder.press("Space");
  await expect(noBackground).toHaveAttribute("aria-pressed", "false");
  for (const selection of [greenBackground, purpleText, blueBorder]) {
    await expect(selection).toHaveAttribute("aria-pressed", "true");
  }
  await editorButton(page, /^Apply$/).press("Enter");
  await cell(page, 0).press("Enter");
  for (const selection of [greenBackground, purpleText, blueBorder]) {
    await expect(selection).toHaveAttribute("aria-pressed", "true");
  }
  await noBackground.press("Space");
  await editorButton(page, /^Cancel$/).press("Enter");
  await cell(page, 0).press("Enter");
  await expect(greenBackground).toHaveAttribute("aria-pressed", "true");
  await expect(noBackground).toHaveAttribute("aria-pressed", "false");
});

test("Explicit Primary restores the canonical call while format-only Apply preserves a saved alternate", async ({ page }) => {
  await seedCards(page, { materialized: true });
  await expect(cell(page, 0)).toContainText("Frozen Heavy Rip");
  await cell(page, 0).press("Enter");
  await expect(variant(page)).toHaveValue("editor-heavy", { timeout: 3500 });
  await editorButton(page, /^Apply$/).press("Enter");
  await expect(cell(page, 0)).toContainText("Frozen Heavy Rip");

  await cell(page, 0).press("Enter");
  await variant(page).selectOption("base");
  await expect(editor(page).locator("#cellPopupPlayName")).not.toContainText("Heavy Rip");
  await page.keyboard.press("Escape");
  await expect(cell(page, 0)).toContainText("Frozen Heavy Rip");

  await cell(page, 0).press("Enter");
  await variant(page).selectOption("base");
  await editorButton(page, /^Apply$/).press("Enter");
  await expect(cell(page, 0)).toContainText("Rip Editor Power");
  await expect(cell(page, 0)).not.toContainText("Heavy Rip");
  expect(await page.evaluate(() => {
    const play = wristbandCards[0].data[0];
    return { source: getStablePlaySourceId(play), note: play.cellNote, line: play.lineCall || "" };
  })).toEqual({ source: "editor-power", note: "Keep the note", line: "" });
  await saveAndReload(page, "Primary from Frozen Alternate");
  await expect(cell(page, 0)).toContainText("Rip Editor Power");
  await expect(cell(page, 0)).not.toContainText("Heavy Rip");
  await cell(page, 0).press("Enter");
  await expect(variant(page)).toHaveValue("base");
  await page.keyboard.press("Escape");
});

test("Opposite, Same as and Can use the exact source and destination with nested keyboard focus", async ({ page }, testInfo) => {
  await seedCards(page);
  await cell(page, 0).press("Enter");
  const picker = page.locator("#playRelationPickerOverlay");
  const relationSearch = picker.locator("#playRelationSearch");

  for (const [name, call, previouslyFilled] of [
    [/Opposite/, "Editor Counter", 2],
    [/Same as/, "Editor Same", 3],
    [/Can$/, "Editor Alert", 4],
  ]) {
    const trigger = editor(page).locator("#cellPopupPlayInfo").getByRole("button", { name });
    await trigger.click();
    await expect(relationSearch).toBeFocused();
    await relationSearch.fill(call);
    const option = picker.getByRole("option", { name: new RegExp(call) });
    await expect(option).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await expect(editor(page)).toBeVisible();
    await expect(trigger).toBeFocused();
    await expect(page.locator("#wristbandGrid .filled")).toHaveCount(previouslyFilled);

    await trigger.press("Enter");
    await relationSearch.fill(call);
    await expect(option).toHaveCount(1);
    await option.click();
    await expect(picker).toBeHidden();
    await expect(trigger).toBeFocused();
  }

  await expect(cell(page, 0).locator(".play-can-line")).toContainText("Editor Alert");
  await expect(cell(page, 1)).toContainText("Editor Counter");
  await expect(cell(page, 2)).toContainText("Editor Neighbor");
  await expect(cell(page, 3)).toContainText("Editor Same");
  await expect(page.locator("#wristbandGrid .filled")).toHaveCount(4);
  await expect(editorButton(page, "Merge Can into next cell")).toBeVisible();
  await editorButton(page, /Opposite/).press("Enter");
  await relationSearch.fill("Editor Counter");
  await picker.getByRole("option", { name: /Editor Counter/ }).click();
  await expect(picker).toBeHidden();
  await expect(page.locator("#wristbandGrid .filled")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeHidden();
  await expect(cell(page, 0)).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("related-plays-exact-cells.png"), animations: "disabled", scale: "css" });
});

test("Player format keeps the chosen cell, personnel and assignment through save and reload", async ({ page }, testInfo) => {
  await seedCards(page, { player: true });
  await expect(page.locator("#wristbandGrid [data-cell-idx]")).toHaveCount(20);
  await cell(page, 1).press("Enter");
  await pickCall(page, "Editor Jet", { keyboard: true });
  await expect(variant(page).locator("option")).toHaveText(["11 · Primary", "10"]);
  await expect(editor(page).locator("#cellPopupMergeBtn")).toBeHidden();
  await variant(page).selectOption("editor-spread");
  await editorButton(page, /^Apply$/).press("Enter");
  await expect(cell(page, 1)).toBeFocused();
  await expect(cell(page, 1)).toContainText("Spread Trips");
  const assignment = page.getByRole("textbox", { name: "Assignment for wristband number 12" });
  await expect(assignment).toHaveValue("Throw the glance");
  await cell(page, 1).press("Enter");
  await variant(page).selectOption("base");
  await page.keyboard.press("Escape");
  await expect(cell(page, 1)).toBeFocused();
  await expect(assignment).toHaveValue("Throw the glance");
  await saveAndReload(page, "Player Cell Editor Audit");
  await expect(page.locator("#wristbandGrid [data-cell-idx]")).toHaveCount(20);
  await expect(cell(page, 1)).toContainText("Spread Trips");
  await expect(cell(page, 2)).toContainText("Editor Neighbor");
  await expect(assignment).toHaveValue("Throw the glance");
  await page.screenshot({ path: testInfo.outputPath("reloaded-player-variant.png"), animations: "disabled", scale: "css" });

  await assignment.fill("Manual wristband rule");
  await assignment.press("Tab");
  await expect(assignment).toHaveValue("Manual wristband rule");
  await cell(page, 1).press("Enter");
  await variant(page).selectOption("base");
  await editorButton(page, /^Apply$/).press("Enter");
  await expect(assignment).toHaveValue("Manual wristband rule");
  await page.getByRole("button", { name: /Reset wristband number 12 to .* rule/ }).press("Enter");
  await expect(assignment).toHaveValue("Read the flat");
});
