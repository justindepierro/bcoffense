const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires a disposable loopback workspace.");

const first = { id: "handoff-audit-sweep", mediaId: "play:handoff-audit-sweep", play: "Audit Sweep",
  formation: "Trips", type: "Run", personnel: "11", preferredDown: "1", preferredHash: "left" };
const tracked = { id: "handoff-audit-counter", mediaId: "play:handoff-audit-counter", play: "Audit Counter",
  formation: "Doubles", type: "Run", personnel: "11", lineCall: "Base Bob", preferredDown: "1", preferredHash: "left",
  personnelVariants: [{ id: "handoff-counter-heavy", personnel: "21", overrides: { formation: "Wing Tight", lineCall: "Heavy Bob" } }] };
const practiceName = "Wristband Audit Practice";
const wristbandName = "Wristband Audit Calls";

test("Script sends the approved personnel call to the same saved Wristband slot", async ({ context, page, baseURL }, testInfo) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Desktop browsers only.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
  const login = await context.request.post("/auth/login", { data: { username: "admin", password: "local-test" } });
  expect(login.ok()).toBe(true);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="admin"]')).toBeAttached();
  await dismissFirstUse(page);
  // Only the Playbook is seeded. The normal controls create every downstream artifact.
  await page.evaluate(async (fixture) => {
    const options = { skipCloudAutoPush: true };
    storageManager.set(STORAGE_KEYS.FIRST_USE_DISMISSED, true, options);
    if (!await storageManager.setPlaybook(fixture, options)) throw new Error("Could not seed the audit Playbook.");
    await reloadAppFromStorage({ targetTab: "playbook" });
    setWorkspaceSurface("app", { initModules: true });
    showTab("playbook");
  }, [first, tracked]);

  // Set the format through the real chooser before building the first card.
  await page.getByTestId("tab-wristband").click();
  await page.locator('#wbTypeChoice [data-action="startClassicWristband"][data-arg="2"]').click();
  await page.getByTestId("tab-playbook").click();
  for (const call of [first, tracked]) {
    const row = page.locator("#playbookTable tbody tr").filter({ hasText: call.play });
    await row.getByRole("button", { name: new RegExp(`^Add .*${call.play}.* to week$`) }).click();
    await page.getByRole("dialog", { name: "Add to Week" }).getByRole("button", { name: "Practice Script", exact: true }).click();
  }
  await page.getByTestId("tab-script").click();
  await page.locator("#scriptName").fill(practiceName);
  const scriptRows = page.locator("#scriptPlays .script-item");
  const trackedRow = scriptRows.filter({ hasText: tracked.play });
  await trackedRow.locator('.script-row-actions > summary').click();
  await trackedRow.getByRole("button", { name: /^Change script-only personnel color/ }).click();
  const variant = page.getByRole("dialog", { name: "Script Personnel" });
  await variant.getByRole("button", { name: "21", exact: true }).click();
  await expect(trackedRow).toContainText("Wing Tight");
  const scriptActions = page.locator("#script .script-workbench-primary-actions");
  await scriptActions.getByRole("button", { name: "Save", exact: true }).click();
  const savedScript = await page.evaluate(() => {
    const saved = getSavedScripts().find(({ id }) => id === activeScriptSaveId);
    return saved?.plays.filter((call) => !call.isSeparator).map((call) => ({
      id: getStablePlaySourceId(call), mediaId: call.mediaId, play: call.play, variantId: getScriptPersonnelVariantId(call),
    }));
  });
  expect(savedScript).toEqual([
    { id: first.id, mediaId: first.mediaId, play: first.play, variantId: "base" },
    { id: tracked.id, mediaId: tracked.mediaId, play: tracked.play, variantId: tracked.personnelVariants[0].id },
  ]);

  await scriptActions.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("button", { name: /^Workspace Tools/ }).click();
  const tools = page.locator("#scriptToolsDrawer");
  const integrations = tools.locator('details[data-script-tools-section="integrations"]');
  if (!await integrations.evaluate((details) => details.open)) await integrations.locator("summary").click();
  await integrations.getByRole("button", { name: "Wristband", exact: true }).click();
  const handoff = page.getByRole("dialog", { name: "Send Script to Wristband" });
  await expect(handoff).toContainText("2 unique Script plays");
  await handoff.getByRole("button", { name: "Build new card(s)", exact: true }).click();
  await page.getByRole("dialog", { name: "Save Wristband?" }).getByRole("button", { name: "Save to Wristband Library" }).click();
  const save = page.getByRole("dialog", { name: "Save Wristband As" });
  await save.getByRole("textbox").fill(wristbandName);
  await save.getByRole("button", { name: "OK", exact: true }).click();
  await expect(save).toBeHidden();

  const grid = page.locator("#wristbandGrid");
  await expect(grid.getByRole("gridcell", { name: /^Wristband number 11, 11 Trips Audit Sweep/ })).toBeVisible();
  const trackedCell = grid.getByRole("gridcell", { name: /^Wristband number 12, 21 Wing Tight Audit Counter Heavy Bob/ });
  await expect(trackedCell).toBeVisible();
  await expect(trackedCell).toContainText("Wing Tight Audit Counter");
  await expect(trackedCell).toContainText("Heavy Bob");
  const savedCells = await page.evaluate((title) => {
    const record = storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS, []).find((saved) => saved.title === title);
    return record?.cards.flatMap(({ data }, cardIndex) => data.flatMap((call, cellIndex) => call ? [{
      number: getWristbandRecordCellNumber(record, cardIndex, cellIndex),
      id: getStablePlaySourceId(call), mediaId: call.mediaId, play: call.play,
      personnel: call.personnel, formation: call.formation, lineCall: call.lineCall || "",
      variantId: call.personnelVariantId || "base",
    }] : []));
  }, wristbandName);
  expect(savedCells).toEqual([
    { number: 11, id: first.id, mediaId: first.mediaId, play: first.play, personnel: "11", formation: "Trips", lineCall: "", variantId: "base" },
    { number: 12, id: tracked.id, mediaId: tracked.mediaId, play: tracked.play, personnel: "21", formation: "Wing Tight",
      lineCall: "Heavy Bob", variantId: tracked.personnelVariants[0].id },
  ]);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("script-wristband-21-personnel.png"), animations: "disabled", scale: "css" });

  await page.getByTestId("tab-script").click();
  await scriptActions.getByRole("button", { name: /Wristband Numbers/ }).click();
  const numbers = page.getByRole("dialog", { name: /Wristband Numbers/ });
  await numbers.getByLabel("Saved wristband:").selectOption({ label: `${wristbandName} · 2 plays` });
  await numbers.getByRole("button", { name: /Show Numbers/ }).click();
  await expect(scriptRows.filter({ hasText: first.play }).locator(".wb-badge")).toHaveText("#11");
  await expect(trackedRow.locator(".wb-badge")).toHaveText("#12");
});
