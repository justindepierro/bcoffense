const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

const alpha = { id: "collections-alpha", play: "Audit Alpha", type: "Run", formation: "Trips", personnel: "11", preferredDown: "1", preferredHash: "left" };
const zulu = { ...alpha, id: "collections-zulu", play: "Audit Zulu" };
const local = { ...alpha, id: "collections-local", play: "Audit Local" };
const other = { ...alpha, id: "collections-other", play: "Audit Other", formation: "Doubles" };
const added = { ...alpha, id: "collections-added", play: "Audit New Play" };

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 6000 });
test.beforeEach(({}, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses an isolated desktop Playbook.");
});

const search = (page) => page.locator("#searchPlay");
const playSort = (page) => page.locator('#playbookTable th[data-arg="play"]');
const rows = (page) => page.locator("#playbookTable tbody tr[data-idx] .play-cell strong");
const drawer = (page) => page.locator("#pbFilterDrawer");
const collectionList = (page) => page.getByRole("dialog", { name: "Saved collections" });
const card = (page, name) => collectionList(page).locator(".pb-coll-card").filter({ has: page.getByText(name, { exact: true }) });
const action = (page, name, button) => card(page, name).getByRole("button", { name: button, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });

async function seedPlays(page, fixture) {
  await page.evaluate(async (fixture) => {
    plays = fixture;
    if (!await storageManager.setPlaybook(plays)) throw new Error("Could not seed Playbook.");
    invalidateFilterCache();
    populateFilters();
    filterPlays();
  }, fixture);
}

async function openPlaybook(page, fixture) {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await seedPlays(page, fixture);
  await goToTab(page, "playbook");
}

async function openFilters(page) {
  await page.locator("#pbFilterToggleBtn").press("Enter");
  await expect(drawer(page)).toHaveAttribute("aria-hidden", "false");
  await expect(drawer(page).getByRole("button", { name: "Close filters drawer", exact: true })).toBeFocused();
}

async function openCollections(page) {
  await drawer(page).locator("#pbCollectionsTrigger").press("Enter");
  await expect(collectionList(page).getByRole("button", { name: "Close collections", exact: true })).toBeFocused();
}

async function saveCollection(page, name) {
  await drawer(page).getByRole("button", { name: /Save Collection/ }).press("Enter");
  const prompt = dialog(page, "Save Collection");
  await prompt.locator("input").fill(name);
  await prompt.locator("input").press("Enter");
  await expect(prompt).toBeHidden();
}

async function sortPlayDescending(page) {
  const header = playSort(page);
  await header.click();
  await header.click();
  await expect(header).toHaveAttribute("aria-sort", "descending");
}

test("Load filters use live matching while saved plays preserve exact membership and order after reload", async ({ page }, info) => {
  await openPlaybook(page, [alpha, zulu, other]);
  await search(page).fill("Audit");
  await sortPlayDescending(page);
  await openFilters(page);
  await drawer(page).getByRole("button", { name: "Run", exact: true }).press("Enter");
  await drawer(page).locator("#pbMoreToggle").press("Enter");
  await drawer(page).locator("#filterFormation").selectOption("Trips");
  await expect(rows(page)).toHaveText([zulu.play, alpha.play]);
  await saveCollection(page, "Trips Run Package");
  await expect(drawer(page).locator("#pbCollectionCount")).toHaveText("1");

  await drawer(page).getByRole("button", { name: "Close filters drawer", exact: true }).press("Enter");
  await playSort(page).click();
  await search(page).fill(other.play);
  await seedPlays(page, [alpha, { ...zulu, type: "Pass" }, other, added]);
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await openFilters(page);
  await openCollections(page);

  const saved = action(page, "Trips Run Package", "Saved plays for Trips Run Package");
  await saved.press("Enter");
  await expect(saved).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, "Trips Run Package").getByRole("listitem")).toHaveText([
    `Trips ${zulu.play} (11)`, `Trips ${alpha.play} (11)`,
  ]);
  await page.screenshot({ path: info.outputPath("saved-collection-order.png"), animations: "disabled", scale: "css" });
  await action(page, "Trips Run Package", "Load collection Trips Run Package filters").press("Enter");
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toHaveAttribute("aria-hidden", "false");
  await expect(drawer(page).locator("#filterFormation")).toHaveValue("Trips");
  await expect(drawer(page).getByRole("button", { name: "Run", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(search(page)).toHaveValue("Audit");
  await expect(rows(page)).toHaveText([alpha.play, added.play]);

  await seedPlays(page, [alpha, { ...zulu, id: "collections-same-call" }, other, added]);
  await openCollections(page);
  await saved.press("Enter");
  await expect(card(page, "Trips Run Package").getByRole("listitem")).toHaveText([`Trips ${alpha.play} (11)`]);
  await expect(card(page, "Trips Run Package")).toContainText("1 saved play is unavailable.");
});

test("Rename checks duplicates and cancels safely, and confirmed removal survives reload", async ({ page }, info) => {
  await page.setViewportSize({ width: 1190, height: 625 });
  await openPlaybook(page, [alpha, zulu]);
  await openFilters(page);
  await saveCollection(page, "Friday Calls");
  await saveCollection(page, "Backup Calls");
  await saveCollection(page, "  bAckup calls  ");
  await expect(page.locator(".toast")).toContainText("already exists");
  await openCollections(page);
  await expect(collectionList(page).locator(".pb-coll-card")).toHaveCount(2);
  await expect(card(page, "Friday Calls").getByRole("button", { name: "Share Friday Calls to Bulletin Board" })).toHaveCount(0);

  const rename = action(page, "Friday Calls", "Rename collection Friday Calls");
  const prompt = dialog(page, "Rename Collection");
  await rename.click();
  await expect(prompt.locator("input")).toBeFocused();
  await expect(prompt.locator("input")).toHaveValue("Friday Calls");
  await prompt.locator("input").fill("Cancelled name");
  await page.keyboard.press("Escape");
  await expect(prompt).toBeHidden();
  await expect(rename).toBeFocused();
  await rename.press("Enter");
  await prompt.locator("input").fill("  BACKUP calls  ");
  await prompt.locator("input").press("Enter");
  await expect(page.locator(".toast")).toContainText("already exists");
  await expect(rename).toBeFocused();

  const newName = 'Blue <A> & "Gold"';
  await rename.press("Enter");
  await prompt.locator("input").fill(`  ${newName}  `);
  await prompt.locator("input").press("Enter");
  await expect(action(page, newName, `Rename collection ${newName}`)).toBeFocused();
  await expect(card(page, newName).locator(".pb-coll-meta")).toContainText("2 plays");
  await page.screenshot({ path: info.outputPath("collections-short-desktop-renamed.png"), animations: "disabled", scale: "css" });

  const remove = action(page, "Backup Calls", "Delete collection Backup Calls");
  const confirm = dialog(page, "Delete Collection");
  await remove.press("Enter");
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
  await remove.press("Enter");
  await confirm.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(card(page, "Backup Calls")).toHaveCount(0);
  await expect(card(page, newName)).toBeVisible();
  await expect(drawer(page).locator("#pbCollectionCount")).toHaveText("1");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await openFilters(page);
  await openCollections(page);
  await expect(collectionList(page).locator(".pb-coll-name")).toHaveText([newName]);
  await action(page, newName, `Saved plays for ${newName}`).press("Enter");
  await expect(card(page, newName).getByRole("listitem")).toHaveText([`Trips ${alpha.play} (11)`, `Trips ${zulu.play} (11)`]);
});

test("Saved collection order follows the calls to Script and Sheet and the released plays to Bulletin Board", async ({ page }, info) => {
  const scriptErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().startsWith("renderScript error:")) scriptErrors.push(message.text());
  });
  const released = [zulu, alpha].map((play) => ({ id: `play:${play.id}`, label: `${play.formation} ${play.play}`, type: "Run", available: true }));
  const actor = "audit-collections-coach";
  const seasonId = "audit-collections-season";
  const releaseRevision = "c".repeat(64);
  const requests = [];
  const posts = [];
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true, user: { username: "coach", role: "coach", label: "Fixture coach", teamId: "team-e2e", d1UserId: actor },
  } }));
  await page.route((url) => url.pathname === "/api/team-stream", (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: {
      ok: true, seasonId, releaseRevision, posts, canPublish: true, plays: released, practices: [], nextCursor: null,
    } });
    const body = request.postDataJSON();
    expect(body).toMatchObject({ expectedActor: actor, expectedTeamId: "team-e2e" });
    requests.push(body);
    const plays = body.playIds.map((id) => released.find((entry) => entry.id === id)).filter(Boolean);
    if (body.action === "preview-share") return route.fulfill({ json: {
      ok: true, seasonId, releaseRevision, plays, unavailableCount: body.playIds.length - plays.length,
    } });
    const post = { id: body.id, body: body.body, authorName: "Fixture coach", createdAt: 1796563380, plays, mentions: [], feedback: {} };
    posts.unshift(post);
    return route.fulfill({ status: 201, json: { ok: true, post } });
  });

  await openPlaybook(page, [alpha, local, zulu, other]);
  await sortPlayDescending(page);
  await openFilters(page);
  await drawer(page).locator("#pbMoreToggle").press("Enter");
  await drawer(page).locator("#filterFormation").selectOption("Trips");
  await expect(rows(page)).toHaveText([zulu.play, local.play, alpha.play]);
  await saveCollection(page, "Friday Install");
  await openCollections(page);
  await action(page, "Friday Install", "Send Friday Install to script").press("Enter");
  await dialog(page, "Send to Script").getByRole("button", { name: "Add All", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => script.filter((item) => !item.isSeparator).map(getStablePlaySourceId)))
    .toEqual([zulu.id, local.id, alpha.id]);
  expect(scriptErrors).toEqual([]);
  await action(page, "Friday Install", "Send Friday Install to call sheet").press("Enter");
  await dialog(page, "Send to Call Sheet").getByRole("button", { name: "Place Plays", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => callSheet["p-and-10"].left.map((item) => item.id)))
    .toEqual([zulu.id, local.id, alpha.id]);

  const share = action(page, "Friday Install", "Share Friday Install to Bulletin Board");
  await share.press("Enter");
  const composer = dialog(page, "New team post");
  const preview = composer.locator("#teamStreamComposerShare");
  const draft = composer.getByRole("textbox", { name: "Message" });
  await expect(preview).toContainText("1 play is unavailable in the current release.");
  await expect(preview).not.toContainText(local.play);
  expect(requests[0]).toMatchObject({ action: "preview-share", playIds: [zulu, local, alpha].map((play) => `play:${play.id}`) });
  await preview.getByRole("button", { name: "Add to draft", exact: true }).press("Enter");
  const selected = composer.locator("#teamStreamComposerSelected li");
  await expect(selected).toHaveCount(2);
  await expect(selected.nth(0)).toContainText(zulu.play);
  await expect(selected.nth(1)).toContainText(alpha.play);
  await draft.fill("Review the saved calls before walkthrough.");
  await page.screenshot({ path: info.outputPath("collection-bulletin-draft.png"), animations: "disabled", scale: "css" });
  await composer.getByRole("button", { name: "Post to Bulletin Board", exact: true }).press("Enter");
  await expect(composer.getByText("Posted to Bulletin Board", { exact: true })).toBeVisible();
  expect(requests[1].playIds).toEqual(released.map((play) => play.id));
  await composer.getByRole("button", { name: "Close team post composer", exact: true }).press("Enter");
  await expect(share).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(collectionList(page)).toBeHidden();
  await drawer(page).getByRole("button", { name: "Close filters drawer", exact: true }).press("Enter");
  await goToTab(page, "bulletinboard");
  const posted = page.locator("#bulletinboard [data-team-stream-post]").filter({ hasText: "Review the saved calls before walkthrough." });
  await expect(posted).toContainText(zulu.play);
  await expect(posted).toContainText(alpha.play);
  await expect(posted).not.toContainText(local.play);

  await goToTab(page, "script");
  await expect(page.locator("#scriptPlays .script-item[data-idx] .full-call")).toHaveText([
    `Trips ${zulu.play}`, `Trips ${local.play}`, `Trips ${alpha.play}`,
  ]);
  await goToTab(page, "callsheet");
  await page.locator("#callsheet").getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator('#callSheetGrid .callsheet-play[data-category="p-and-10"][data-hash="left"]')).toHaveText([
    /Audit Zulu/, /Audit Local/, /Audit Alpha/,
  ]);
});
