const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

const calls = [
  { id: "editor-alpha", play: "Audit Alpha", personnel: "11", formation: "Ace", type: "Run", notes: "Alpha notes" },
  { id: "editor-bravo", play: "Audit Bravo", personnel: "11", formation: "Ace", type: "Run", notes: "Bravo notes" },
  { id: "editor-charlie", play: "Audit Charlie", personnel: "11", formation: "Ace", type: "Pass", notes: "Charlie notes" },
  { id: "editor-delta", play: "Unrelated Delta", personnel: "10", formation: "Bunch", type: "Pass", notes: "Delta notes" },
];

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 480 } });

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses an isolated desktop Playbook.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Playbook fixture did not save.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, calls);
  await goToTab(page, "playbook");
  await expect(edit(page, calls[0].play)).toBeVisible();
});

const editor = (page) => page.locator("#playEditorOverlay");
const add = (page) => page.getByRole("button", { name: "Add new play", exact: true });
const edit = (page, call) => page.locator("#playbookTable").getByRole("button", { name: `Edit ${call}`, exact: true });
const control = (page, name) => editor(page).getByRole("button", { name, exact: true });
const playName = (page) => editor(page).locator("#pe-play");
const notes = (page) => editor(page).locator("#pe-notes");

async function reloadPlaybook(page) {
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
}

async function expectShortEditorBounds(page) {
  await expect.poll(() => editor(page).evaluate((layer) => {
    const body = layer.querySelector(".pb-editor-body");
    const bodyBox = body.getBoundingClientRect();
    const header = layer.querySelector(".pb-editor-header").getBoundingClientRect();
    const footer = layer.querySelector(".pb-editor-actions").getBoundingClientRect();
    return body.scrollTop > 0 && bodyBox.height >= 140 && header.top >= 0 &&
      header.bottom <= bodyBox.top + 1 && footer.top >= bodyBox.bottom - 1 && footer.bottom <= innerHeight;
  })).toBe(true);
  await assertNoHorizontalOverflow(page);
}

test("The Playbook dialog announces New Play and Edit Play", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const toolbarAdd = page.locator("#playbook").getByRole("button", { name: "Add a new play to the playbook", exact: true });
  await toolbarAdd.press("Enter", { timeout: 4000 });
  await expect(editor(page)).toBeVisible();
  await expect(editor(page)).toHaveAccessibleName("New Play", { timeout: 2000 });
  await control(page, "Cancel").press("Enter");
  await expect(toolbarAdd).toBeFocused();
  await edit(page, calls[0].play).press("Enter");
  await expect(editor(page)).toHaveAccessibleName("Edit Play");
  await control(page, "Cancel").press("Enter");
});

test("Save & Add Another resets the short editor and keeps both new calls after reload", async ({ page }, info) => {
  const first = 'Audit New Counter, "é"';
  const second = "Audit New Mesh";
  const firstNotes = 'Check the edge, "patient".\nRead the safety.';
  await add(page).click({ timeout: 4000 });
  await playName(page).fill(first);
  await notes(page).fill(firstNotes);
  await expectShortEditorBounds(page);
  await expect(page.locator(".toast.show").filter({ hasText: /^Logged in as / })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("short-new-play-editor.png"), animations: "disabled", scale: "css" });
  await control(page, "Save & Add Another").click();
  await expect(editor(page)).toBeVisible();
  await expect(playName(page)).toHaveValue("");
  await expect(notes(page)).toHaveValue("");
  await expect(editor(page).locator("[data-field]").first()).toBeFocused();
  await expect(control(page, "Previous play")).toBeHidden();

  await playName(page).fill(second);
  await notes(page).fill("Only the second call");
  await control(page, "Save").click();
  await expect(editor(page)).toBeHidden();
  await expect(add(page)).toBeFocused();
  await expect(edit(page, first)).toHaveCount(1);
  await expect(edit(page, second)).toHaveCount(1);

  await reloadPlaybook(page);
  for (const [call, value] of [[first, firstNotes], [second, "Only the second call"]]) {
    await edit(page, call).press("Enter");
    await expect(playName(page)).toHaveValue(call);
    await expect(notes(page)).toHaveValue(value);
    await expect(control(page, "Save & Add Another")).toBeHidden();
    await control(page, "Cancel").press("Enter");
  }
});

test("Previous and Next save the intended filtered calls and restore the original edit control", async ({ page }) => {
  await page.locator('#playbookTable th[data-arg="play"]').click();
  await page.locator("#searchPlay").fill("Audit");
  await expect(edit(page, calls[3].play)).toHaveCount(0);
  const openingCall = edit(page, calls[1].play);
  await openingCall.press("Enter");
  await expect(editor(page).locator("#playEditorPos")).toHaveText("2 / 3");

  await notes(page).fill("Bravo saved during Previous");
  await expectShortEditorBounds(page);
  await control(page, "Previous play").press("Enter");
  await expect(playName(page)).toHaveValue(calls[0].play);
  await expect(control(page, "Previous play")).toBeDisabled();
  await playName(page).fill("Audit Zulu");
  await control(page, "Next play").press("Enter");
  await expect(playName(page)).toHaveValue(calls[1].play);
  await expect(notes(page)).toHaveValue("Bravo saved during Previous");
  await control(page, "Next play").press("Enter");
  await expect(playName(page)).toHaveValue(calls[2].play);
  await notes(page).fill("Charlie saved by the footer");
  await control(page, "Save").press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(edit(page, "Audit Zulu")).toBeVisible();
  await expect(openingCall).toBeFocused({ timeout: 2000 });

  await reloadPlaybook(page);
  await expect(edit(page, calls[0].play)).toHaveCount(0);
  await expect(edit(page, "Audit Zulu")).toBeVisible();
  for (const [call, value] of [[calls[1].play, "Bravo saved during Previous"], [calls[2].play, "Charlie saved by the footer"]]) {
    await edit(page, call).press("Enter");
    await expect(notes(page)).toHaveValue(value);
    await control(page, "Cancel").press("Enter");
  }
});

test("The dirty close prompt keeps a rejected draft and returns focus after Discard", async ({ page }) => {
  const pencil = edit(page, calls[1].play);
  await pencil.click();
  await notes(page).fill("Unsaved draft to discard");
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("dialog", { name: "Discard Play Changes", exact: true });
  const keep = confirm.getByRole("button", { name: "Cancel", exact: true });
  await expect(keep).toBeFocused();
  await keep.press("Enter");
  await expect(notes(page)).toHaveValue("Unsaved draft to discard");
  await expect(notes(page)).toBeFocused();
  await control(page, "Cancel").press("Enter");
  await confirm.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  await expect(editor(page)).toBeHidden();
  await expect(pencil).toBeFocused({ timeout: 2000 });

  await reloadPlaybook(page);
  await pencil.press("Enter");
  await expect(notes(page)).toHaveValue(calls[1].notes);
});
