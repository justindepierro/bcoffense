const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });

const common = { play: "Audit Mirror Power", formation: "Ace", type: "Run", personnel: "11", preferredDown: "1" };
const placed = { ...common, id: "audit-mirror-existing", preferredHash: "left" };
const tagged = { ...common, id: "audit-mirror-tagged", preferredHash: "right", playTag1: "Slice", mediaId: "play:mirror-slice" };
const twin = { ...common, id: "audit-mirror-twin", preferredHash: "right", mediaId: "play:mirror-twin" };
const excluded = { id: "audit-excluded-cross", play: "Audit Excluded Cross", formation: "Ace", type: "Pass", preferredDown: "1", preferredHash: "right" };
const expectedScript = ["Individual Audit", "Team Audit", tagged.id, placed.id, twin.id];
const callSheetRows = (page) => page.evaluate(() => Object.fromEntries(["left", "right"].map((side) => [
  side, callSheet["p-and-10"][side].map((play) => ({
    source: getStablePlaySourceId(play), tag: play.playTag1 || "", note: play.cellNote || "", media: play.mediaId || "",
  })),
])));
const scriptRows = (page) => page.evaluate(() =>
  script.map((row) => row.isSeparator ? row.label : getStablePlaySourceId(row)));
const dialog = (page, name) => page.getByRole("dialog", { name, exact: typeof name === "string" });

async function openFilteredDrawer(page) {
  await goToTab(page, "playbook");
  await page.locator("#searchPlay").fill("Audit Mirror");
  await expect(page.locator("#playbookTable tbody tr[data-idx]")).toHaveCount(3);
  await page.locator("#pbFilterToggleBtn").click();
  return page.locator("#pbFilterDrawer");
}

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop workspace.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  await login(page, { role: "admin", username: "admin" });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await page.evaluate(async ({ tagged, placed, twin, excluded }) => {
    const options = { skipCloudAutoPush: true };
    if (!await storageManager.setPlaybook([tagged, excluded, placed, twin], options)) throw new Error("Could not seed audit Playbook.");
    await reloadAppFromStorage({ targetTab: "playbook" });
    setWorkspaceSurface("app", { initModules: true });
    script = [
      { isSeparator: true, id: "audit-individual", label: "Individual Audit" },
      { isSeparator: true, id: "audit-team", label: "Team Audit" },
    ];
    renderScript();
    ensureCallSheetReady();
    callSheet["p-and-10"].left = [copyPlayForCallSheet(placed, { cellNote: "Retain the original row" })];
    callSheet["p-and-10"].right = [];
    if (!saveCallSheet()) throw new Error("Could not seed the saved Call Sheet.");
  }, { tagged, placed, twin, excluded });
});

test("Playbook Send to Script confirms both steps and keeps the exact workset and order", async ({ page }, info) => {
  const drawer = await openFilteredDrawer(page);
  const send = drawer.getByRole("button", { name: /Send to Script/ });
  const review = dialog(page, "Send to Script");
  const period = dialog(page, /Add To Period/i);
  await send.click();
  await expect(review).toContainText("Add 3 filtered plays");
  await review.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(review).toBeHidden();
  await expect(send).toBeFocused();
  expect(await scriptRows(page)).toEqual(expectedScript.slice(0, 2));

  await send.press("Enter");
  await review.getByRole("button", { name: "Add All", exact: true }).press("Enter");
  await expect(period.getByRole("button", { name: /^Team Audit,/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("filtered-script-period-picker.png"), animations: "disabled", scale: "css" });
  await period.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(period).toBeHidden();
  await expect(send).toBeFocused();
  expect(await scriptRows(page)).toEqual(expectedScript.slice(0, 2));

  await send.press("Enter");
  await review.getByRole("button", { name: "Add All", exact: true }).press("Enter");
  await period.getByRole("button", { name: /^Team Audit,/ }).press("Enter");
  await expect.poll(() => scriptRows(page)).toEqual(expectedScript);
  await expect(send).toBeFocused();
  await drawer.getByRole("button", { name: "Close filters drawer" }).press("Enter");
  await goToTab(page, "script");
  await expect(page.locator("#scriptPlays .script-item:not(.period-header)")).toHaveCount(3);
  await expect(page.locator("#scriptPlays")).not.toContainText(excluded.play);
  expect(await page.evaluate(() => script.find((play) => getStablePlaySourceId(play) === "audit-mirror-tagged"))).toMatchObject({
    playTag1: tagged.playTag1, mediaId: tagged.mediaId,
  });
  await assertNoHorizontalOverflow(page);
});

test("Playbook Send to Call Sheet keeps distinct source calls and is safe to repeat", async ({ page }, info) => {
  const drawer = await openFilteredDrawer(page);
  const send = drawer.getByRole("button", { name: /Send to Call Sheet/ });
  const review = dialog(page, "Send to Call Sheet");
  const previous = { left: [{ source: placed.id, tag: "", note: "Retain the original row", media: `play:${placed.id}` }], right: [] };
  const expected = {
    left: previous.left,
    right: [
      { source: tagged.id, tag: tagged.playTag1, note: "", media: tagged.mediaId },
      { source: twin.id, tag: "", note: "", media: twin.mediaId },
    ],
  };
  await send.click();
  await expect(review).toContainText("Auto-place 3 filtered plays");
  await review.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(review).toBeHidden();
  await expect(send).toBeFocused();
  expect(await callSheetRows(page)).toEqual(previous);
  await send.press("Enter");
  await review.getByRole("button", { name: "Place Plays", exact: true }).press("Enter");
  await expect.poll(() => callSheetRows(page)).toEqual(expected);
  await expect(send).toBeFocused();
  await expect(page.locator(".toast.show")).toContainText("Placed 8 entries on call sheet");

  await send.press("Enter");
  await review.getByRole("button", { name: "Place Plays", exact: true }).press("Enter");
  await expect(review).toBeHidden();
  await expect(page.locator(".toast.show")).toContainText("No new entries to place on the Call Sheet");
  expect(await callSheetRows(page)).toEqual(expected);
  await drawer.getByRole("button", { name: "Close filters drawer" }).press("Enter");
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "callsheet");
  await page.locator("#callsheet").getByRole("button", { name: "Back", exact: true }).click();
  await page.locator('#callsheet [data-action="openPageActions"]:visible').first().click();
  await page.locator("#pageActionsSheet").getByRole("button", { name: /^Display\b/ }).click();
  const display = page.locator("#csDisplayPanel");
  await display.getByRole("checkbox", { name: "Play Tags", exact: true }).check();
  await display.getByRole("button", { name: "Close", exact: true }).click();
  const category = page.locator('#callSheetGrid .callsheet-category[data-category="p-and-10"]');
  await expect(category.getByRole("group", { name: "Left Hash" })).toContainText(placed.play);
  await expect(category.getByRole("group", { name: "Right Hash" })).toContainText(tagged.playTag1);
  await expect(category).not.toContainText(excluded.play);
  expect(await callSheetRows(page)).toEqual(expected);
  await page.screenshot({ path: info.outputPath("filtered-call-sheet-distinct-sources.png"), animations: "disabled", scale: "css" });
});
