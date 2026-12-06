// @ts-check
/**
 * Opposite / same-as play relationships: the editor's Related Plays section
 * and the shared relation picker (js/play-relations.js).
 */
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const MODAL_SETTLE_MS = 300;
const FIXTURE = [
  { id: "rel-rip", type: "Run", personnel: "11", formation: "Rip", play: "Inside Zone Rt" },
  { id: "rel-liz", type: "Run", personnel: "11", formation: "Liz", play: "Inside Zone Lt" },
  { id: "rel-deuce", type: "Run", personnel: "11", formation: "Deuce Hag", play: "Inside Zone Rt" },
  { id: "rel-trips", type: "Pass", personnel: "11", formation: "Trips", play: "Mesh" },
  { id: "rel-rex", type: "Run", personnel: "12", formation: "Rex", play: "Power Rt" },
];

async function seed(page) {
  await page.evaluate(async (fixture) => {
    plays = fixture.map((play) => ({ ...play }));
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not save relation fixture.");
    filteredPlays = plays.slice();
    currentPage = 0;
    invalidateFilterCache();
    filterPlays();
  }, FIXTURE);
}

async function openEditorFor(page, id) {
  await page.evaluate((playId) => openPlayEditor(filteredPlays.findIndex((play) => play.id === playId)), id);
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  await expect(page.locator("#peRelations")).toBeVisible();
  await page.waitForTimeout(MODAL_SETTLE_MS);
}

const relationsOf = (page, id) => page.evaluate((playId) => {
  const play = plays.find((candidate) => candidate.id === playId);
  const relations = getPlayRelations(play);
  return {
    opposite: relations.opposite?.id || null,
    sameAs: relations.sameAs.map((item) => item.id).sort(),
    storedOpposite: play.oppositeId || null,
  };
}, id);

const picker = (page) => page.locator("#playRelationPickerOverlay");

test.beforeEach(async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires isolated local storage.");
  await login(page, { role: "coach", username: "coach", password: "password" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await seed(page);
});

test("Data menu opens opposite and same-as cleanup directly", async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "phone-narrow"].includes(testInfo.project.name), "Desktop and phone menus.");
  await page.locator("#searchPlay").fill("11 Rip");
  if (testInfo.project.name === "phone-narrow") {
    await page.locator("#pbActionSheetToggle").click();
    await page.locator('#pbActionSheet [data-action="openPlaybookRelatedPlaysCleanup"]').click();
  } else {
    await page.getByRole("button", { name: "Open data management menu" }).click();
    await page.locator('.tool-menu [data-action="openPlaybookRelatedPlaysCleanup"]').click();
  }
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await expect(cleanup).toBeVisible();
  await expect(cleanup.locator("#playbookSanitizeField")).toHaveValue("relatedPlays");
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(5);
  await cleanup.locator("#playbookSanitizeFilteredToggle").check();
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(1);
  await cleanup.getByRole("button", { name: /Find or create opposite for Rip/ }).click();
  await picker(page).locator("#playRelationSearch").fill("Liz");
  await picker(page).locator(".pb-rel-result", { hasText: "Liz" }).click();
  await expect(picker(page)).toHaveCount(0);
  expect(await relationsOf(page, "rel-rip")).toMatchObject({ opposite: "rel-liz" });
  expect(await relationsOf(page, "rel-liz")).toMatchObject({ opposite: "rel-rip" });
  await cleanup.getByRole("button", { name: /Find or create same-as for Rip/ }).click();
  await picker(page).locator("#playRelationSearch").fill("Deuce");
  await picker(page).locator(".pb-rel-result", { hasText: "Deuce" }).click();
  await expect(picker(page)).toHaveCount(0);
  expect((await relationsOf(page, "rel-rip")).sameAs).toContain("rel-deuce");
  expect((await relationsOf(page, "rel-deuce")).sameAs).toContain("rel-rip");
});

test("phone staff can find filtered relationship cleanup and retain links after reload", async ({ page }, testInfo) => {
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Phone workflow.");
  await page.locator("#searchPlay").fill("11 Rip");
  await expect(page.locator("#pbCards .pb-card")).toHaveCount(1);
  await page.locator("#pbActionSheetToggle").click();
  await page.locator('#pbActionSheet [data-action="openPlaybookSanitizeFiltered"]').click();
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await expect(cleanup).toBeVisible();
  await expect(cleanup.locator("#playbookSanitizeFilteredToggle")).toBeChecked();
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(1);
  await cleanup.locator("#playbookSanitizeOppositeFilter").selectOption("none");
  await cleanup.getByRole("button", { name: /Find or create opposite for Rip/ }).click();
  await picker(page).locator("#playRelationSearch").fill("Liz");
  await picker(page).locator(".pb-rel-result", { hasText: "Liz" }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(0);
  await expect(cleanup).toContainText("No plays match these relationship filters.");
  await cleanup.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  expect(await relationsOf(page, "rel-rip")).toMatchObject({ opposite: "rel-liz" });
  expect(await relationsOf(page, "rel-liz")).toMatchObject({ opposite: "rel-rip" });
});

test("an empty filtered review never expands to the full playbook", async ({ page }, testInfo) => {
  test.skip(!["webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Phone workflow.");
  await page.locator("#searchPlay").fill("no matching play xyz");
  await expect(page.locator("#pbCards .pb-card")).toHaveCount(0);
  await page.locator("#pbActionSheetToggle").click();
  await page.locator('#pbActionSheet [data-action="openPlaybookSanitizeFiltered"]').click();
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await expect(cleanup.locator("#playbookSanitizeFilteredToggle")).toBeChecked();
  await expect(cleanup).toContainText("No plays in the filtered review set.");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await expect(cleanup.locator("#playbookSanitizeStatus")).toHaveText("0/0 shown");
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(0);
  await cleanup.locator("#playbookSanitizeFilteredToggle").uncheck();
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(5);
  await cleanup.locator("#playbookSanitizeFilteredToggle").check();
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(0);
  await expect(cleanup.locator("#playbookSanitizeStatus")).toHaveText("0/0 shown");
  await cleanup.getByRole("button", { name: "Done" }).click();
});

test("relationship cleanup keeps long play names and controls usable on a narrow Safari viewport", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "webkit-iphone", "Narrow Safari viewport.");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(async () => {
    plays[0].play = "A".repeat(90);
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not save long-name fixture.");
    filterPlays();
    await openPlaybookSanitize();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  const body = cleanup.locator("#playbookSanitizeBody");
  expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect((await body.boundingBox()).height).toBeGreaterThanOrEqual(150);
  const row = cleanup.locator('.pb-sanitize-rel-row[data-master-idx="0"]');
  await expect(row.locator(".pb-sanitize-row-name")).toContainText("A".repeat(90));
  for (const control of await cleanup.locator(".pb-sanitize-rel-filters select, .pb-sanitize-rel-actions button").all()) {
    await expect.poll(async () => (await control.boundingBox()).width).toBeGreaterThanOrEqual(44);
    await expect.poll(async () => (await control.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  await row.getByRole("button", { name: /Find or create same-as/ }).click();
  await expect(picker(page)).toBeVisible();
  await picker(page).getByRole("button", { name: "Cancel" }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(row.getByRole("button", { name: /Find or create same-as/ })).toBeFocused();
  await cleanup.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
});

test("related-play cleanup filters a fixed workset and manages reciprocal links", async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "webkit-iphone", "phone-narrow", "ipad-portrait", "ipad-landscape"].includes(testInfo.project.name), "Desktop and mobile coverage.");
  await page.evaluate(async () => {
    await linkPlaySameAs(plays[0], plays[2]);
    filteredPlays = [plays[0], plays[2]];
    await openPlaybookSanitizeFiltered();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  const rows = cleanup.locator(".pb-sanitize-rel-row");
  await expect(rows).toHaveCount(2);
  await expect(cleanup.locator("#playbookSanitizeStatus")).toContainText("2/2 shown");
  await expect(cleanup.locator("#playbookSanitizeHideLabel")).not.toBeVisible();
  await cleanup.locator("#playbookSanitizeSameAsFilter").selectOption("has");
  await cleanup.locator("#playbookSanitizeOppositeFilter").selectOption("none");
  await expect(rows).toHaveCount(2);
  await cleanup.locator('[data-action="openSanitizePlayRelation"][data-arg="opposite:0"]').click();
  await expect(picker(page)).toBeVisible();
  await page.locator("#playRelationSearch").fill("Liz");
  await page.locator(".pb-rel-result", { hasText: "Liz" }).first().click();
  await expect(picker(page)).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Suggested via same-as group: Liz Inside Zone Lt (not linked)");
  await expect(cleanup.locator("#playbookSanitizeField")).toBeFocused();
  await expect(page.locator("body")).toHaveClass(/app-layer-locked/);
  expect(await relationsOf(page, "rel-rip")).toMatchObject({ opposite: "rel-liz" });
  expect(await relationsOf(page, "rel-liz")).toMatchObject({ opposite: "rel-rip" });
  expect((await relationsOf(page, "rel-deuce")).opposite).toBeNull();
  await cleanup.locator("#playbookSanitizeOppositeFilter").selectOption("has");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Rip");
  await rows.first().getByRole("button", { name: "Manage opposite" }).click();
  await picker(page).getByRole("button", { name: /Unlink/ }).click();
  await expect(picker(page).locator("#playRelationCurrent")).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(0);
  await expect(cleanup).toBeVisible();
  expect(await relationsOf(page, "rel-liz")).toMatchObject({ opposite: null, storedOpposite: null });
  await cleanup.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  const stored = await page.evaluate(async () => (await storageManager.getPlaybook()).find((play) => play.id === "rel-rip"));
  expect(stored.oppositeId).toBeFalsy();
  expect(stored.sameAsIds).toContain("rel-deuce");
});

test("related-play cleanup creates a play and retains its filtered scope", async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "phone-narrow"].includes(testInfo.project.name), "Desktop and narrow phone coverage.");
  await page.evaluate(async () => {
    filteredPlays = [plays[4]];
    await openPlaybookSanitizeFiltered();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await cleanup.getByRole("button", { name: "Find or create opposite" }).click();
  await picker(page).locator(".pb-rel-create-row").click();
  await expect(picker(page).locator('[data-rel-field="formation"]')).toHaveValue("Lex");
  await picker(page).locator('[data-action="submitPlayRelationCreate"]').click();
  await expect(picker(page)).toHaveCount(0);
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(1);
  await expect(cleanup).toContainText("Lex Power Lt");
  await expect(cleanup.locator("#playbookSanitizeStatus")).toContainText("1/1 shown");
  expect((await relationsOf(page, "rel-rex")).opposite).toBeTruthy();
  await expect(cleanup.locator(".pb-sanitize-modal").evaluate((el) => el.scrollWidth <= el.clientWidth)).resolves.toBe(true);
  if (testInfo.project.name === "phone-narrow") {
    expect((await cleanup.locator("#playbookSanitizeBody").boundingBox()).height).toBeGreaterThanOrEqual(150);
    for (const control of await cleanup.locator(".pb-sanitize-rel-filters select, .pb-sanitize-rel-actions button").all()) {
      const box = await control.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }
  await expect(page.getByRole("button", { name: "Add details" })).toHaveCount(0);
});

test("cleanup creates a same-as play without expanding the filtered review", async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "webkit-iphone"].includes(testInfo.project.name), "Desktop and Safari coverage.");
  await page.evaluate(async () => {
    filteredPlays = [plays[0]];
    await openPlaybookSanitizeFiltered();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await cleanup.getByRole("button", { name: "Find or create same-as" }).click();
  await picker(page).locator(".pb-rel-create-row").click();
  await picker(page).locator('[data-rel-field="formation"]').fill("Ace");
  await picker(page).getByRole("button", { name: "Create & link" }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(1);
  await expect(cleanup).toContainText("Ace Inside Zone Rt");
  const records = await page.evaluate(() => storageManager.getPlaybook());
  const original = records.find((play) => play.id === "rel-rip");
  const created = records.find((play) => play.formation === "Ace");
  expect(original.sameAsIds).toContain(created.id);
  expect(created.sameAsIds).toContain(original.id);
});

test("cleanup replaces an opposite and clears the previous reciprocal link", async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "webkit-iphone"].includes(testInfo.project.name), "Desktop and Safari coverage.");
  await page.evaluate(async () => {
    await linkPlayOpposite(plays[0], plays[1]);
    await openPlaybookSanitize();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await cleanup.locator('.pb-sanitize-rel-row[data-master-idx="0"]').getByRole("button", { name: "Manage opposite" }).click();
  await picker(page).locator("#playRelationSearch").fill("Rex");
  await picker(page).locator(".pb-rel-result", { hasText: "Rex" }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(cleanup.locator('.pb-sanitize-rel-row[data-master-idx="0"]')).toContainText("Rex Power Rt");
  const records = await page.evaluate(() => storageManager.getPlaybook());
  expect(records.find((play) => play.id === "rel-rip").oppositeId).toBe("rel-rex");
  expect(records.find((play) => play.id === "rel-rex").oppositeId).toBe("rel-rip");
  expect(records.find((play) => play.id === "rel-liz").oppositeId).toBeFalsy();
});

test("related-play cleanup links same-as plays and updates missing filters", async ({ page }, testInfo) => {
  test.skip(!["chromium-desktop", "webkit-iphone", "phone-narrow"].includes(testInfo.project.name), "Desktop and phone coverage.");
  await page.evaluate(() => openPlaybookSanitize());
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await cleanup.locator("#playbookSanitizeSameAsFilter").selectOption("none");
  await cleanup.locator('[data-action="openSanitizePlayRelation"][data-arg="sameAs:0"]').click();
  await picker(page).locator("#playRelationSearch").fill("Deuce");
  await picker(page).locator(".pb-rel-result", { hasText: "Deuce" }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(3);
  const persisted = await page.evaluate(async () => await storageManager.getPlaybook());
  expect(persisted.find((play) => play.id === "rel-rip").sameAsIds).toContain("rel-deuce");
  expect(persisted.find((play) => play.id === "rel-deuce").sameAsIds).toContain("rel-rip");
  await cleanup.locator("#playbookSanitizeSameAsFilter").selectOption("has");
  await expect(cleanup.locator(".pb-sanitize-rel-row")).toHaveCount(2);
  await expect(cleanup.locator("#playbookSanitizeBody")).toContainText("Rip Inside Zone Rt");
  await expect(cleanup.locator("#playbookSanitizeBody")).toContainText("Deuce Hag Inside Zone Rt");
});

test("related-play cleanup distinguishes transitive groups and conflicting hints", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Relationship graph behavior.");
  await page.evaluate(async () => {
    await linkPlaySameAs(plays[0], plays[2]);
    await linkPlaySameAs(plays[2], plays[3]);
    await linkPlayOpposite(plays[0], plays[1]);
    await linkPlayOpposite(plays[2], plays[4]);
    await openPlaybookSanitize();
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await cleanup.locator("#playbookSanitizeOppositeFilter").selectOption("none");
  await cleanup.locator("#playbookSanitizeSameAsFilter").selectOption("has");
  const row = cleanup.locator('.pb-sanitize-rel-row[data-master-idx="3"]');
  await expect(row).toContainText("Rip Inside Zone Rt");
  await expect(row).toContainText("Deuce Hag Inside Zone Rt");
  await expect(row).toContainText("Same-as group has different opposites; review before linking.");
  expect((await relationsOf(page, "rel-trips")).opposite).toBeNull();
});

test("related-play cleanup keeps the picker open when a link cannot be saved", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium-desktop", "Save failure behavior.");
  await page.evaluate(async () => {
    await openPlaybookSanitize();
    window.originalRelationSave = storageManager.setPlaybook;
    storageManager.setPlaybook = async () => false;
  });
  const cleanup = page.locator("#playbookSanitizeOverlay");
  await cleanup.locator("#playbookSanitizeField").selectOption("relatedPlays");
  await cleanup.locator('[data-action="openSanitizePlayRelation"][data-arg="opposite:0"]').click();
  await picker(page).locator("#playRelationSearch").fill("Liz");
  await picker(page).locator(".pb-rel-result", { hasText: "Liz" }).click();
  await expect(page.locator(".toast-error").getByText("Could not confirm the play link was saved. Please try again.")).toBeVisible();
  await expect(picker(page)).toBeVisible();
  expect((await relationsOf(page, "rel-rip")).opposite).toBeNull();
  await page.evaluate(() => { storageManager.setPlaybook = window.originalRelationSave; });
  await picker(page).locator(".pb-rel-result", { hasText: "Liz" }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(cleanup.locator('.pb-sanitize-rel-row[data-master-idx="0"]')).toContainText("Liz Inside Zone Lt");
});

test.describe("Play relations", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "chromium-desktop", "Desktop behavior; touch targets are covered on iPad below.");
  });

  test("find the opposite by fuzzy search, save, persist across reload, then unlink", async ({ page }) => {
    await openEditorFor(page, "rel-rip");
    await page.locator('#peRelations [data-action="findPlayEditorOpposite"]').click();
    await expect(picker(page)).toBeVisible();
    const search = page.locator("#playRelationSearch");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("Liz Inside Zone Lt");
    await expect(page.locator(".pb-rel-result").first()).toContainText("Liz Inside Zone Lt");

    // Typo-tolerant search still puts the mirror image first.
    await search.fill("insde zon");
    await expect(page.locator(".pb-rel-result").first()).toContainText("Liz Inside Zone Lt");
    await search.fill("deuce");
    await expect(page.locator(".pb-rel-result").first()).toContainText("Deuce Hag");
    await search.fill("liz");
    await search.press("ArrowDown");
    await search.press("ArrowUp");
    await search.press("Enter");
    await expect(picker(page)).toHaveCount(0);
    await expect(page.locator("#peRelations .pb-rel-chip-text")).toHaveText("Liz Inside Zone Lt");
    expect(await relationsOf(page, "rel-rip")).toMatchObject({ opposite: "rel-liz", storedOpposite: "rel-liz" });
    expect(await relationsOf(page, "rel-liz")).toMatchObject({ opposite: "rel-rip", storedOpposite: "rel-rip" });

    // The editor's own Save is not blocked by the relation write.
    await page.locator('#playEditorOverlay [data-action="savePlayEditor"]').click();
    await expect(page.locator("#playEditorOverlay")).not.toBeVisible();

    await page.reload();
    await dismissFirstUse(page);
    await goToTab(page, "playbook");
    expect(await relationsOf(page, "rel-rip")).toMatchObject({ opposite: "rel-liz" });

    await openEditorFor(page, "rel-liz");
    await expect(page.locator("#peRelations .pb-rel-chip-text")).toHaveText("Rip Inside Zone Rt");
    await page.locator('#peRelations [data-action="unlinkPlayEditorRelation"]').click();
    await expect(page.locator("#peRelations .pb-rel-chip")).toHaveCount(0);
    expect(await relationsOf(page, "rel-rip")).toMatchObject({ opposite: null, storedOpposite: null });
    expect(await relationsOf(page, "rel-liz")).toMatchObject({ opposite: null, storedOpposite: null });
  });

  test("creating a new opposite from the picker produces a reciprocal pair", async ({ page }) => {
    await openEditorFor(page, "rel-rex");
    await page.locator('#peRelations [data-action="findPlayEditorOpposite"]').click();
    await expect(picker(page)).toBeVisible();
    await page.locator(".pb-rel-create-row").click();
    await expect(page.locator('[data-rel-field="formation"]')).toHaveValue("Lex");
    await expect(page.locator('[data-rel-field="play"]')).toHaveValue("Power Lt");
    await page.locator('[data-action="submitPlayRelationCreate"]').click();
    await expect(picker(page)).toHaveCount(0);
    await expect(page.locator("#peRelations .pb-rel-chip-text")).toHaveText("Lex Power Lt");

    const pair = await page.evaluate(() => {
      const rex = plays.find((play) => play.id === "rel-rex");
      const lex = plays.find((play) => play.formation === "Lex");
      return {
        count: plays.length,
        reciprocal: rex.oppositeId === lex.id && lex.oppositeId === rex.id,
        copiedIdentity: lex.id === rex.id || lex.mediaId === rex.mediaId,
        type: lex.type,
        personnel: lex.personnel,
      };
    });
    expect(pair).toEqual({ count: 6, reciprocal: true, copiedIdentity: false, type: "Run", personnel: "12" });
    // The editor stays usable (no stale-snapshot conflict) after the create.
    await page.locator('#playEditorOverlay [data-action="savePlayEditor"]').click();
    await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  });

  test("Save & add opposite saves a new play, then finishes the opposite in one pass", async ({ page }) => {
    await page.evaluate(() => addNewPlay());
    await expect(page.locator("#playEditorOverlay")).toBeVisible();
    await page.locator("#pe-formation").fill("Ray");
    await page.locator("#pe-play").fill("Counter Rt");
    await page.locator("#playEditorSaveAddOppositeBtn").click();
    await expect(picker(page)).toBeVisible();
    await expect(page.locator('[data-rel-field="formation"]')).toHaveValue("Lou");
    await expect(page.locator('[data-rel-field="play"]')).toHaveValue("Counter Lt");
    await page.locator('[data-action="submitPlayRelationCreate"]').click();
    await expect(picker(page)).toHaveCount(0);
    const pair = await page.evaluate(() => {
      const ray = plays.find((play) => play.formation === "Ray");
      const lou = plays.find((play) => play.formation === "Lou");
      return { reciprocal: Boolean(ray && lou && ray.oppositeId === lou.id && lou.oppositeId === ray.id) };
    });
    expect(pair).toEqual({ reciprocal: true });
    await expect(page.locator("#playEditorTitle")).toHaveText("Edit Play");
  });

  test("an unsaved play defers its same-as link until Save; same-as groups resolve transitively", async ({ page }) => {
    await page.evaluate(() => addNewPlay());
    await page.locator("#pe-formation").fill("Trips");
    await page.locator("#pe-play").fill("Mesh Lt");
    await page.locator('#peRelations [data-action="addPlayEditorSameAs"]').click();
    await expect(picker(page)).toBeVisible();
    await expect(page.locator(".pb-rel-create-row")).toHaveCount(0);
    await page.locator("#playRelationSearch").fill("mesh");
    await page.locator(".pb-rel-result", { hasText: "Trips Mesh" }).first().click();
    await expect(picker(page)).toHaveCount(0);
    await expect(page.locator("#peRelations .pb-rel-chip-text")).toHaveText("Trips Mesh");
    expect((await relationsOf(page, "rel-trips")).sameAs).toEqual([]);
    await page.locator('#playEditorOverlay [data-action="savePlayEditor"]').click();
    await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
    const linked = await page.evaluate(() => {
      const added = plays.find((play) => play.play === "Mesh Lt");
      return { id: added.id, trips: getPlayRelations(plays.find((play) => play.id === "rel-trips")).sameAs.map((play) => play.id) };
    });
    expect(linked.trips).toEqual([linked.id]);

    // Saved play: link a second same-as; the two others see each other.
    await openEditorFor(page, "rel-trips");
    await page.locator('#peRelations [data-action="addPlayEditorSameAs"]').click();
    await page.locator("#playRelationSearch").fill("deuce");
    await page.locator(".pb-rel-result", { hasText: "Deuce Hag" }).first().click();
    await expect(picker(page)).toHaveCount(0);
    await expect(page.locator('#peRelations [data-action="unlinkPlayEditorRelation"]')).toHaveCount(2);
    expect((await relationsOf(page, "rel-deuce")).sameAs).toEqual([linked.id, "rel-trips"].sort());
  });

  test("the playbook marks plays that have an opposite or belong to a same-as family", async ({ page }) => {
    // Rip <-> Liz are opposites; Rip, Deuce share a same-as family; Trips and Rex have nothing.
    await page.evaluate(async () => {
      await linkPlayOpposite(plays.find((play) => play.id === "rel-rip"), plays.find((play) => play.id === "rel-liz"));
      await linkPlaySameAs(plays.find((play) => play.id === "rel-rip"), plays.find((play) => play.id === "rel-deuce"));
      // Reload the stored playbook through the real restore path so the table renders.
      await restoreStoredPlaybookSession(JSON.parse(JSON.stringify(plays)));
    });
    // Rip: opposite and same-as markers; Liz: opposite only; Deuce: same-as only.
    await expect(page.locator("#playbookTable tbody tr.pb-loading-row")).toHaveCount(0);
    await expect(page.locator("#playbookTable tbody tr")).toHaveCount(5);
    const marks = await page.evaluate(() => Array.from(document.querySelectorAll("#playbookTable tbody tr")).map((tr) => ({
      play: tr.querySelector(".play-cell strong")?.textContent || "",
      formation: tr.querySelector(".col-formation")?.textContent || "",
      opposite: Boolean(tr.querySelector(".pb-rel-mark--opposite")),
      same: Boolean(tr.querySelector(".pb-rel-mark--same")),
    })));
    const byFormation = (name) => marks.find((mark) => mark.formation.trim() === name);
    expect(byFormation("Rip")).toMatchObject({ opposite: true, same: true });
    expect(byFormation("Liz")).toMatchObject({ opposite: true, same: false });
    expect(byFormation("Deuce Hag")).toMatchObject({ opposite: false, same: true });
    expect(byFormation("Trips")).toMatchObject({ opposite: false, same: false });
    expect(byFormation("Rex")).toMatchObject({ opposite: false, same: false });

    // The marker explains itself and leads into the editor.
    const ripRow = page.locator("#playbookTable tbody tr", { has: page.locator(".col-formation", { hasText: /^Rip$/ }) });
    const badge = ripRow.locator(".pb-rel-badge");
    await expect(badge).toHaveAttribute("title", /Opposite: Liz Inside Zone Lt.*Same as 1 other play: Deuce Hag Inside Zone Rt/);
    await badge.click();
    const dialog = page.locator(".custom-modal-overlay.visible .custom-modal");
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toContainText("Opposite: Liz Inside Zone Lt");
    await expect(dialog).toContainText("Deuce Hag Inside Zone Rt");
    // Only administrators edit plays, so a coach gets a read-only explanation.
    await expect(dialog.locator(".custom-modal-btn", { hasText: "Edit relations" })).toHaveCount(0);
    await dialog.locator(".custom-modal-btn", { hasText: /^OK$/ }).click();
    await expect(page.locator(".custom-modal-overlay.visible")).toHaveCount(0);
  });

  test("cancelling the picker changes nothing and Escape closes only the picker", async ({ page }) => {
    await openEditorFor(page, "rel-rip");
    const before = await page.evaluate(() => JSON.stringify(plays));
    await page.locator('#peRelations [data-action="findPlayEditorOpposite"]').click();
    await expect(picker(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker(page)).toHaveCount(0);
    await expect(page.locator("#playEditorOverlay")).toBeVisible();
    expect(await page.evaluate(() => JSON.stringify(plays))).toBe(before);
  });
});

test("relation controls meet the 44px touch target floor on iPad", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "ipad-landscape", "Touch-target contract runs on the iPad landscape project.");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(async () => {
    const rip = plays.find((play) => play.id === "rel-rip");
    const liz = plays.find((play) => play.id === "rel-liz");
    if (!await linkPlayOpposite(rip, liz)) throw new Error("Fixture link failed.");
  });
  await openEditorFor(page, "rel-rip");
  const measure = (selector) => page.locator(selector).evaluateAll((elements) => elements
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0)
    .map((box) => ({ width: Math.round(box.width), height: Math.round(box.height) })));
  const expectTargets = async (selector, minimum) => {
    await expect.poll(async () => {
      const boxes = await measure(selector);
      return boxes.length >= minimum && boxes.every((box) => box.width >= 44 && box.height >= 44);
    }, { message: selector }).toBe(true);
  };

  await expectTargets("#peRelations .pb-rel-add", 2);
  await expectTargets("#peRelations .pb-rel-chip-remove", 1);
  await expectTargets("#peRelations .pb-rel-chip", 1);
  await expectTargets("#playEditorSaveAddOppositeBtn, #playEditorSaveAddSameAsBtn", 2);

  await page.locator('#peRelations [data-action="addPlayEditorSameAs"]').click();
  await expect(picker(page)).toBeVisible();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await expectTargets("#playRelationPickerOverlay .pb-rel-search", 1);
  await expectTargets("#playRelationPickerOverlay .pb-rel-result", 1);
  await expectTargets("#playRelationPickerOverlay .pb-rel-create-row", 1);
  await expectTargets("#playRelationPickerOverlay .pb-rel-close", 1);
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);

  await page.locator('#peRelations [data-action="findPlayEditorOpposite"]').click();
  await expect(picker(page)).toBeVisible();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await expectTargets("#playRelationPickerOverlay .pb-rel-unlink", 1);
  await page.locator(".pb-rel-create-row").click();
  await expectTargets("#playRelationPickerOverlay .pb-rel-field input, #playRelationPickerOverlay .pb-rel-field select", 4);
  await expectTargets("#playRelationPickerOverlay .custom-modal-actions .btn", 2);
});

test("relations survive a CSV export and import", async ({ page }) => {
  await seed(page);
  const result = await page.evaluate(async () => {
    const byId = (id) => plays.find((play) => play.id === id);
    await linkPlayOpposite(byId("rel-rip"), byId("rel-liz"));
    await linkPlaySameAs(byId("rel-rip"), byId("rel-deuce"));
    let captured = null;
    const realCreate = URL.createObjectURL;
    URL.createObjectURL = (blob) => { captured = blob; return "blob:test"; };
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    try { exportPlaybookCSV(); } finally {
      URL.createObjectURL = realCreate;
      HTMLAnchorElement.prototype.click = realClick;
    }
    const csv = (await captured.text()).replace(/^\uFEFF/, "");
    const imported = parseCSV(csv).plays;
    ensurePlaybookPlayIds(imported);
    const outcome = applyCsvPlayRelations(imported);
    const find = (name) => imported.find((play) => play.formation === name);
    return {
      header: csv.split("\n")[0].split(",").slice(-2),
      outcome,
      opposite: imported.find((play) => play.oppositeId === find("Rip")?.id)?.formation || null,
      ripOpposite: imported.find((play) => play.id === find("Rip").oppositeId)?.formation || null,
      sameAs: (find("Deuce Hag").sameAsIds || []).map((id) => imported.find((play) => play.id === id)?.formation),
      leaked: imported.some((play) => "csvOpposite" in play || "csvSameAs" in play),
    };
  });
  expect(result.header).toEqual(["Opposite", "SameAs"]);
  expect(result.ripOpposite).toBe("Liz");
  expect(result.opposite).toBe("Liz");
  expect(result.sameAs).toEqual(["Rip"]);
  expect(result.outcome.unresolved).toBe(0);
  expect(result.leaked).toBe(false);
});
