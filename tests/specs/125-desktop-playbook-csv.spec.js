const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const power = {
  id: "csv-power", mediaId: "private-media-csv-power", type: "Run", personnel: "11",
  formation: 'Trips, "East"', play: 'Audit Power, "Crème" 🏈', basePlay: "Power",
  notes: '  Read "the edge", then check the sideline.\r\nRep two is live.  ',
  playerNotes: 'Ask about "the edge".\nEyes up.', respQ: "Private assignment",
  personnelVariants: [{ id: "private-variant-csv", personnel: "12", overrides: { formation: "Heavy" } }],
};
const counter = {
  id: "csv-counter", type: "Run", personnel: "21", formation: "Wing",
  play: "Audit Counter", basePlay: "Counter", notes: "Read the guard\rThen read the tackle",
};
const settings = (page) => page.getByRole("region", { name: "File upload and settings", exact: true });
const csvInput = (page) => page.getByTestId("csv-upload");
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const preview = (page) => dialog(page, "Import Playbook CSV");
const stored = (page) => page.evaluate(() => storageManager.getPlaybook());
const payload = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses disposable desktop Playbook CSV files.");
  await login(page, { role: "admin", username: "admin" });
  await dismissFirstUse(page);
});

async function seedPlaybook(page, records) {
  await page.evaluate(async (records) => {
    plays = records;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not save the CSV fixture.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, records);
  await goToTab(page, "playbook");
}

async function openSettings(page, fromMore = false) {
  if (fromMore) {
    await page.getByTestId("tab-utilities").press("Enter");
    await page.getByRole("menuitem", { name: "Load New CSV", exact: true }).press("Enter");
  } else {
    await page.locator('.header-action-btn[data-action="showUpload"]').press("Enter");
  }
  await expect(settings(page)).toBeVisible();
}

async function chooseCsv(page, file) {
  const chooserEvent = page.waitForEvent("filechooser");
  await settings(page).getByRole("button", { name: "Choose CSV File", exact: true }).click();
  const chooser = await chooserEvent;
  await chooser.setFiles(file);
}

async function dropCsv(page, file) {
  await page.getByTestId("upload-box").evaluate((target, { name, text }) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([text], name, { type: "text/csv" }));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  }, file);
}

test("The Playbook download round-trips quotes, multiline notes and line endings through the chooser", async ({ page }, info) => {
  await seedPlaybook(page, [{ ...power, preShifts: "Hag,Zip" }, counter]);
  await page.getByRole("button", { name: "Open data management menu", exact: true }).press("Enter");
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export CSV", exact: true }).press("Enter");
  const download = await downloadEvent;
  const path = info.outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const csv = await readFile(path, "utf8");
  expect(csv).toContain('"Audit Power, ""Crème"" 🏈"');
  expect(csv).not.toMatch(/private-media-csv-power|private-variant-csv|Private assignment/);

  await openSettings(page);
  await chooseCsv(page, path);
  await expect(preview(page)).toContainText("Found 2 plays");
  await expect(preview(page)).toContainText(power.play);
  await expect(preview(page)).toContainText(counter.play);
  await expect(preview(page)).not.toContainText("rows skipped");
  await page.screenshot({ path: info.outputPath("download-import-review.png"), animations: "disabled", scale: "css" });
  await preview(page).getByRole("button", { name: /Full Replace/ }).click();
  const replace = dialog(page, /Full Replace/);
  await expect(replace.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await replace.getByRole("button", { name: "Replace All", exact: true }).click();
  await expect(settings(page)).toBeHidden();
  const restored = await stored(page);
  expect(restored).toHaveLength(2);
  expect(restored[0]).toMatchObject({ play: power.play, formation: power.formation, preShifts: "Hag,Zip", notes: power.notes, playerNotes: power.playerNotes });
  expect(restored[1]).toMatchObject({ play: counter.play, notes: counter.notes });
});

test("The More menu opens the review with rejected row numbers before merge and allows same-file retry", async ({ page }, info) => {
  await seedPlaybook(page, [counter]);
  await openSettings(page, true);
  const file = payload("mixed.csv", '\uFEFFPlayType,Personnel,Formation,Play,Notes,Scout Color\r\n' +
    'Run,11,Trips,"Audit Import, ""Power""","Line one\nLine two",red\r\n' +
    'bad,row\r\n,12,,,,blue\r\nPass,10,Wing,Audit Mesh,Keep blue,blue\r\n' +
    'Pass,21,Wing,Audit Counter\r\nRun,11,Trips,"Unclosed');
  await chooseCsv(page, file);
  await expect(preview(page)).toContainText("Found 3 plays");
  await expect(preview(page)).toContainText("3 rows skipped");
  await expect(preview(page)).toContainText("Scout Color");
  await expect(preview(page)).toContainText("Row 4: Too few columns");
  await expect(preview(page)).toContainText("Row 5: Missing formation, play, and type");
  await expect(preview(page)).toContainText("Row 8: Unclosed quoted field");
  await page.screenshot({ path: info.outputPath("rejected-rows-before-merge.png"), animations: "disabled", scale: "css" });
  await preview(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(preview(page)).toBeHidden();
  await expect(csvInput(page)).toHaveValue("");
  expect(await stored(page)).toEqual([counter]);

  await chooseCsv(page, file);
  await preview(page).getByRole("button", { name: /Smart Merge/ }).click();
  await expect(dialog(page, "Merge Complete")).toBeVisible();
  const merged = await stored(page);
  expect(merged.map((play) => play.play)).toEqual([counter.play, 'Audit Import, "Power"', "Audit Mesh"]);
  expect(merged[0]).toMatchObject({ type: "Pass", notes: counter.notes });
  expect(merged[1].notes).toBe("Line one\nLine two");
  expect(merged[1]).not.toHaveProperty("scoutcolor");
});

test("Drop rejects an unsupported extension and shows why an invalid CSV cannot change the Playbook", async ({ page }, info) => {
  await seedPlaybook(page, [counter]);
  await openSettings(page);
  await dropCsv(page, { name: "audit.txt", text: "Not a CSV file" });
  await expect(page.locator(".toast")).toContainText("Choose a .csv file");
  await dropCsv(page, { name: "audit.CSV", text: "PlayType,Personnel,Formation,Play\rbroken,row\r,11,," });
  const invalid = dialog(page, "No Valid Plays Found");
  await expect(invalid).toContainText("Row 2: Too few columns");
  await expect(invalid).toContainText("Row 3: Missing formation, play, and type");
  await page.screenshot({ path: info.outputPath("invalid-csv-review.png"), animations: "disabled", scale: "css" });
  await invalid.getByRole("button", { name: "OK", exact: true }).click();
  await expect(settings(page)).toBeVisible();
  expect(await stored(page)).toEqual([counter]);
});

test("First import accepts one legacy positional call and commits only after confirmation", async ({ page }) => {
  await page.evaluate(async () => {
    await _idbClearPlaybook();
    localStorage.removeItem(STORAGE_KEYS.PLAYBOOK);
    plays = [];
    filteredPlays = [];
  });
  if (!(await settings(page).isVisible())) await openSettings(page);
  const file = payload("first.csv", ['Run', '11', 'Trips', '', '', '', '', '', '', '', '', 'First Audit Play'].join(","));
  await chooseCsv(page, file);
  const first = dialog(page, "Confirm CSV Import");
  await expect(first).toContainText("Found 1 play");
  expect(await stored(page)).toBeNull();
  await first.getByRole("button", { name: "Import 1 Play", exact: true }).click();
  await expect(settings(page)).toBeHidden();
  expect(await stored(page)).toMatchObject([{ play: "First Audit Play", personnel: "11", formation: "Trips" }]);
});

test("A large review excludes another upload and refuses replacement after a competing write", async ({ page }) => {
  await seedPlaybook(page, [counter]);
  await openSettings(page);
  const rows = Array.from({ length: 1500 }, (_, index) =>
    `Run,11,Trips,Audit Bulk ${index + 1},"Read the edge\nCheck the weak side"`);
  const file = payload("large.csv", ["PlayType,Personnel,Formation,Play,Notes", ...rows].join("\r\n"));
  await chooseCsv(page, file);
  await expect(preview(page)).toContainText("Found 1500 plays");
  await dropCsv(page, { name: "other.csv", text: "PlayType,Personnel,Formation,Play\nPass,10,Wing,Other Call" });
  await expect(page.locator(".toast")).toContainText("Finish the current CSV import");
  await expect(preview(page)).toHaveCount(1);
  await expect(preview(page)).not.toContainText("Other Call");
  const competing = { ...counter, play: "Competing edit" };
  await page.evaluate(async (record) => {
    if (!await storageManager.setPlaybook([record])) throw new Error("Could not apply the competing fixture write.");
  }, competing);
  await preview(page).getByRole("button", { name: /Full Replace/ }).click();
  await dialog(page, /Full Replace/).getByRole("button", { name: "Replace All", exact: true }).click();
  await expect(page.locator(".toast-error")).toContainText("The playbook or team session changed during import");
  expect(await stored(page)).toEqual([competing]);
});

test("CSV read and save status stay accurate through a failed save and same-file retry", async ({ page }, info) => {
  await seedPlaybook(page, [counter]);
  await openSettings(page);
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsText;
    const save = storageManager.setPlaybook;
    const audit = { readCount: 0, saveCount: 0 };
    window.auditCsvImport = audit;
    FileReader.prototype.readAsText = function (file, encoding) {
      audit.readCount += 1;
      if (audit.readCount === 1) {
        audit.resumeRead = () => read.call(this, file, encoding);
        return;
      }
      return read.call(this, file, encoding);
    };
    storageManager.setPlaybook = async function (records, options) {
      if (options && Object.hasOwn(options, "expectedPlaybookJson")) {
        audit.saveCount += 1;
        if (audit.saveCount === 1) return new Promise((resolve) => { audit.rejectSave = () => resolve(false); });
      }
      return save.call(this, records, options);
    };
  });

  const status = page.getByRole("status").filter({ hasText: /Playbook/ }).and(page.locator("#globalLoadingOverlay"));
  const csv = payload("held.csv", "PlayType,Personnel,Formation,Play\nPass,12,Trips,Audit Cross");
  await chooseCsv(page, csv);
  await expect(status).toHaveText("Reading Playbook CSV…");
  await expect(status).toHaveClass(/visible/);
  await expect(preview(page)).toBeHidden();
  expect(await stored(page)).toEqual([counter]);
  await page.screenshot({ path: info.outputPath("csv-reading.png"), animations: "disabled", scale: "css" });
  await page.evaluate(() => window.auditCsvImport.resumeRead());

  await expect(preview(page)).toContainText("Audit Cross");
  await expect(status).toBeHidden();
  await preview(page).getByRole("button", { name: /Smart Merge/ }).press("Enter");
  await expect(status).toHaveText("Saving Playbook…");
  await expect(status).toHaveClass(/visible/);
  await dropCsv(page, { name: "other.csv", text: "PlayType,Personnel,Formation,Play\nRun,10,Wing,Other Call" });
  await expect(page.locator(".toast")).toContainText("Finish the current CSV import");
  expect(await page.evaluate(() => window.auditCsvImport.readCount)).toBe(1);
  expect(await stored(page)).toEqual([counter]);
  await page.screenshot({ path: info.outputPath("csv-saving.png"), animations: "disabled", scale: "css" });
  await page.evaluate(() => window.auditCsvImport.rejectSave());

  await expect(status).toBeHidden();
  await expect(page.locator(".toast-error")).toContainText("The playbook was not confirmed saved");
  expect(await stored(page)).toEqual([counter]);
  await chooseCsv(page, csv);
  await expect(preview(page)).toContainText("Audit Cross");
  await preview(page).getByRole("button", { name: /Smart Merge/ }).press("Enter");
  await expect(dialog(page, "Merge Complete")).toBeVisible();
  await expect(status).toBeHidden();
  expect(await page.evaluate(() => window.auditCsvImport.saveCount)).toBe(2);
  expect(await stored(page)).toMatchObject([counter, { play: "Audit Cross", type: "Pass", personnel: "12", formation: "Trips" }]);
});

test("Smart Merge skips ambiguous calls and updates only the right saved copies in reverse order", async ({ page }) => {
  const records = [
    { ...counter, id: "east", motion: "Jet", preferredDown: "1" },
    { ...counter, id: "west", motion: "Orbit", preferredDown: "2" },
    { ...counter, id: "first", play: "Same" },
    { ...counter, id: "second", play: "Same" },
  ];
  await seedPlaybook(page, records);
  await page.evaluate(() => {
    const copies = [
      { ...plays[0], play: "Friday wording", id: "row", playbookId: "east" },
      { ...plays[1], id: undefined },
      { ...plays[0], id: "deleted" },
      { ...plays[0], preferredDown: "4" },
      { ...plays[0], seasonMediaIsolated: true, mediaId: "east" },
      { formation: "Wing", play: "Audit Counter" },
    ];
    storageManager.set(STORAGE_KEYS.SAVED_WRISTBANDS, [{ cards: [{ data: copies }] }]);
    storageManager.set(STORAGE_KEYS.CALL_SHEET, { run: { left: copies, right: [] } });
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{ id: 23, name: "Practice", plays: copies }]);
  });
  await openSettings(page);
  await chooseCsv(page, payload("duplicates.csv", [
    "PlayType,Personnel,Formation,Play,Motion,PreferredDown",
    "Run,21,Wing,Audit Counter,Orbit,1",
    "Run,21,Wing,Audit Counter,Jet,3",
    "Run,21,Wing,Same,,3",
  ].join("\n")));
  await expect(preview(page)).toContainText("Smart Merge skips 1 ambiguous CSV row");
  await preview(page).getByRole("button", { name: /Smart Merge/ }).click();
  await expect(dialog(page, "Merge Complete")).toContainText("Smart Merge skips 1 ambiguous CSV row");
  expect((await stored(page)).map((p) => [p.id, p.preferredDown])).toEqual([
    ["east", "3"], ["west", "1"], ["first", undefined], ["second", undefined],
  ]);
  const groups = await page.evaluate(() => [
    storageManager.get(STORAGE_KEYS.SAVED_WRISTBANDS)[0].cards[0].data,
    storageManager.get(STORAGE_KEYS.CALL_SHEET).run.left,
    storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS)[0].plays,
  ]);
  for (const rows of groups) {
    expect(rows.map((p) => p.preferredDown)).toEqual(["3", "1", "1", "4", "1", undefined]);
    expect(rows[0].play).toBe("Friday wording");
  }
});
