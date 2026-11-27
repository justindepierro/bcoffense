const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

test.beforeEach(async ({ page }) => {
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(() => {
    saveTeamRoster([
      { id: "p1", name: "Alex Smith", number: "1", primaryPosition: "RB" },
      { id: "p2", name: "Alex Smith", number: "2", primaryPosition: "WR" },
      { id: "p3", name: "<Player>", number: "3", primaryPosition: "QB" },
    ]);
    plays = [{ id: "play-1", formation: "Trips", play: "Power", keyPlayer1: "H", keyPlayerName1: "Former Player" }];
    filteredPlays = plays.slice();
    openPlayEditor(0);
  });
});

test("key-player names come from the roster and retain the selected identity", async ({ page }) => {
  const player = page.locator("#pe-keyPlayerName1");
  await expect(player).toHaveValue("legacy");
  await expect(player.locator("option:checked")).toHaveText("Former Player (not linked)");
  await expect(player.locator("option")).toHaveCount(5);
  await expect(player.locator("option[value='roster:p3']")).toHaveText("#3 <Player> (QB)");
  await player.selectOption("roster:p2");
  await page.locator("#pe-keyPlayer1").fill("X");
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(() => ({
    position: plays[0].keyPlayer1, name: plays[0].keyPlayerName1, id: plays[0].keyPlayerRosterId1,
  }))).toEqual({ position: "X", name: "Alex Smith", id: "p2" });
  await expect.poll(async () => page.evaluate(async () => (await storageManager.getPlaybook())[0]?.keyPlayerRosterId1)).toBe("p2");
  const workspace = await page.evaluate(async () => buildCanonicalTeamWorkspace(await storageManager.getAllData()));
  expect(JSON.parse(workspace.playbook)[0].keyPlayerRosterId1).toBe("p2");
  expect(JSON.parse(workspace.teamRoster).find((player) => player.id === "p2").name).toBe("Alex Smith");
  await page.reload();
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  await page.evaluate(() => { filteredPlays = plays.slice(); openPlayEditor(0); });
  await expect(player).toHaveValue("roster:p2");
});

test("unlinked names survive unrelated edits, but cleared names stay cleared", async ({ page }) => {
  await page.locator("#pe-notes").fill("Keep this note");
  expect(await page.evaluate(() => savePlayEditor({ keepOpen: true }))).toBe(true);
  expect(await page.evaluate(() => plays[0].keyPlayerName1)).toBe("Former Player");
  await page.locator("#pe-keyPlayerName1").selectOption({ label: "No player" });
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  expect(await page.evaluate(() => ({
    name: plays[0].keyPlayerName1, id: plays[0].keyPlayerRosterId1, position: plays[0].keyPlayer1,
  }))).toEqual({ name: "", id: "", position: "H" });
});

test("saving rejects a roster player removed while the editor is open", async ({ page }) => {
  await page.locator("#pe-keyPlayerName1").selectOption("roster:p2");
  await page.evaluate(() => saveTeamRoster(getTeamRoster().filter((player) => player.id !== "p2")));
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator(".toast-error")).toContainText("That roster player is no longer available or has a duplicate ID.");
  await expect(page.locator("#playEditorOverlay")).toBeVisible();
  expect(await page.evaluate(() => plays[0].keyPlayerName1)).toBe("Former Player");
});

test("a team-session change cannot attach the previous team's roster selection", async ({ page }) => {
  await page.locator("#pe-keyPlayerName1").selectOption("roster:p1");
  const saved = await page.evaluate(() => {
    const original = window.getCurrentAuthUser;
    const current = original();
    window.getCurrentAuthUser = () => ({ ...current, teamId: "another-team" });
    try { return savePlayEditor(); }
    finally { window.getCurrentAuthUser = original; }
  });
  expect(saved).toBe(false);
  expect(await page.evaluate(() => plays[0].keyPlayerName1)).toBe("Former Player");
  await expect(page.locator(".toast-error")).toContainText("Your team session changed");
});

test("a new play stores roster identity and variants keep inherited key players read-only", async ({ page }) => {
  await page.evaluate(() => closePlayEditor());
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  await page.evaluate(() => addNewPlay());
  await page.locator("#pe-play").fill("New Call");
  await page.locator("#pe-keyPlayer1").fill("Q");
  await page.locator("#pe-keyPlayerName1").selectOption("roster:p3");
  await page.locator("#playEditorOverlay [data-action='savePlayEditor']").click();
  await expect(page.locator("#playEditorOverlay")).not.toBeVisible();
  expect(await page.evaluate(() => ({
    name: plays[1].keyPlayerName1, id: plays[1].keyPlayerRosterId1, position: plays[1].keyPlayer1,
  }))).toEqual({ name: "<Player>", id: "p3", position: "Q" });
  await page.evaluate(() => {
    plays[1].personnel = "11";
    plays[1].personnelVariants = [{ id: "alt", personnel: "10", overrides: { formation: "Trips" } }];
    filteredPlays = plays.slice();
    openPlayEditor(1);
  });
  await page.locator("[data-personnel-variant-id='alt']").click();
  await expect(page.locator("#pe-keyPlayerName1")).toBeDisabled();
  await expect(page.locator("#pe-keyPlayer1")).toBeDisabled();
});
