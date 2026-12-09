// @ts-check
const { expect, test } = require("@playwright/test");
const { dismissFirstUse, login } = require("./helpers");

async function openTeamSettings(page, surface) {
  await page.locator('.header-action-btn[data-action="showUpload"]').click();
  await page.locator(`[data-action="setTeamSettingsSurface"][data-arg="${surface}"]`).click();
  await expect(page.locator(".team-settings-shell")).toHaveAttribute("data-team-settings-surface", surface);
}

test.describe("Desktop Team Settings", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(
      process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
      "Edits disposable local Team Settings in a desktop profile.",
    );
    await login(page, { role: "admin", username: "admin", password: "password" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      saveTeamRoster([
        { id: "settings-riley", name: "Riley Arc", number: "12", primaryPosition: "Q", positionGroup: "skill", accountUsername: "riley", tags: ["varsity"] },
        { id: "settings-avery", name: "Avery Bend", number: "41", tags: ["redzone"] },
        { id: "settings-jordan", name: "Jordan Edge", number: "76", primaryPosition: "LT", positionGroup: "linemen" },
      ]);
      saveTeamPersonnelPackages([
        { personnel: "Flex", depthChart: { qb: ["settings-riley", "settings-avery"] } },
        { personnel: "Heavy", depthChart: { qb: ["settings-jordan"] } },
      ]);
      saveTeamSwapGroups([
        { id: "settings-changeup", name: "Changeup", depthChart: { qb: ["settings-avery"] } },
        { id: "settings-four-minute", name: "Four minute", depthChart: { qb: ["settings-jordan"] } },
      ]);
      renderTeamSettings();
    });
  });

  test("roster filters and keyboard edits preserve player identity through a rename", async ({ page }) => {
    await openTeamSettings(page, "roster");
    const healthFilter = page.getByTitle("Show players missing a position");
    const rosterFilter = page.getByRole("combobox", { name: "Filter roster" });
    const total = page.locator("#teamRosterVisibleCount");
    await healthFilter.click();
    await expect(healthFilter).toHaveAttribute("aria-pressed", "true");
    await expect(rosterFilter).toHaveValue("missing-position");
    await expect(total).toHaveText("1 of 3");
    await page.locator("#teamRosterSearchInput").fill("redzone");
    await expect(page.locator("#teamRosterList")).toContainText("Avery Bend");
    await page.locator("#teamRosterSearchInput").clear();

    await rosterFilter.selectOption("linked");
    await expect(healthFilter).toHaveAttribute("aria-pressed", "false");
    await expect(total).toHaveText("1 of 3");
    const row = page.locator('.team-roster-row[data-player-id="settings-riley"]');
    await row.getByRole("button", { name: "Edit", exact: true }).press("Enter");
    await expect(row.getByRole("button", { name: "Done", exact: true })).toBeFocused();
    const originalName = row.getByRole("textbox", { name: "Name for Riley Arc" });
    await originalName.press("ControlOrMeta+a");
    await originalName.press("Backspace");
    await expect.poll(() => page.evaluate(() => getTeamPlayerById("settings-riley")?.name)).toBe("Riley Arc");
    await originalName.pressSequentially("Riley Updated");
    await originalName.press("Tab");
    await expect(row).toContainText("Riley Updated");
    await expect(row).toContainText("#varsity");
    await expect(row.getByRole("button", { name: "riley", exact: true })).toBeVisible();

    await row.getByRole("button", { name: "Done", exact: true }).press("Space");
    await expect(row.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
    await page.reload();
    await openTeamSettings(page, "roster");
    await expect(row).toContainText("Riley Updated");
    expect(await page.evaluate(() => getTeamPlayerById("settings-riley"))).toMatchObject({
      name: "Riley Updated", number: "12", accountUsername: "riley", tags: ["varsity"],
    });
    expect(await page.evaluate(() => getPersonnelPackageDepthChart("Flex").qb)).toEqual(["settings-riley", "settings-avery"]);
  });

  test("package names reject blanks and duplicates without changing either lineup", async ({ page }) => {
    await openTeamSettings(page, "personnel");
    await page.getByRole("button", { name: "Expand Flex personnel package" }).press("Enter");
    const label = page.locator('#teamPersonnelPackages .is-expanded [data-field="teamPackagePersonnel"]');

    await label.fill("");
    await label.press("Tab");
    await expect(label).toHaveValue("Flex");
    await label.fill(" Heavy ");
    await label.press("Tab");
    await expect(label).toHaveValue("Flex");

    await label.press("ControlOrMeta+a");
    await label.press("Backspace");
    await label.pressSequentially("Spread Flex");
    await label.press("Tab");
    await expect(page.getByRole("button", { name: "Collapse Spread Flex personnel package" })).toBeVisible();
    await expect(label).toHaveValue("Spread Flex");
    await page.reload();
    await openTeamSettings(page, "personnel");
    await expect(page.getByRole("button", { name: "Collapse Spread Flex personnel package" })).toBeVisible();
    expect(await page.evaluate(() => [getPersonnelPackageDepthChart("Spread Flex").qb, getPersonnelPackageDepthChart("Heavy").qb]))
      .toEqual([["settings-riley", "settings-avery"], ["settings-jordan"]]);

    await page.getByRole("button", { name: "Expand 11 personnel package" }).press("Enter");
    const playbookPackageName = page.locator(".team-package-card").filter({
      has: page.getByRole("button", { name: "Collapse 11 personnel package" }),
    }).getByRole("textbox", { name: "Personnel package name" });
    await expect(playbookPackageName).toHaveAttribute("readonly", "");
  });

  test("sub package names can be replaced without moving depth chart assignments", async ({ page }) => {
    await openTeamSettings(page, "personnel");
    await page.getByRole("button", { name: "Expand Changeup sub package" }).press("Enter");
    const name = page.locator('#teamSwapGroups .is-expanded [data-field="teamSwapGroupName"]');
    await name.fill("");
    await name.press("Tab");
    await expect(name).toHaveValue("Changeup");
    await name.press("ControlOrMeta+a");
    await name.press("Backspace");
    await name.pressSequentially("Changeup Two");
    await name.press("Tab");
    await expect(page.getByRole("button", { name: "Collapse Changeup Two sub package" })).toBeVisible();
    expect(await page.evaluate(() => getTeamSwapGroups().map(({ id, name, depthChart }) => ({ id, name, qb: depthChart.qb }))))
      .toEqual([
        { id: "settings-changeup", name: "Changeup Two", qb: ["settings-avery"] },
        { id: "settings-four-minute", name: "Four minute", qb: ["settings-jordan"] },
      ]);
  });
});
