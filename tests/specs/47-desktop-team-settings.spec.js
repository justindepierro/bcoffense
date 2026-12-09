// @ts-check
const { expect, test } = require("@playwright/test");
const { dismissFirstUse, login } = require("./helpers");

async function openTeamSettings(page, surface) {
  await page.locator('.header-action-btn[data-action="showUpload"]').click();
  await page.locator(`[data-action="setTeamSettingsSurface"][data-arg="${surface}"]`).click();
  await expect(page.locator(".team-settings-shell")).toHaveAttribute("data-team-settings-surface", surface);
}

test.describe("Desktop Team Settings", () => {
  test.use({ serviceWorkers: "block" });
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

  test("portal logo validation and failed saves keep the saved branding intact", async ({ page }) => {
    await openTeamSettings(page, "portal");
    const logo = page.getByRole("textbox", { name: "Team Logo URL" });
    const welcome = page.getByRole("textbox", { name: "Custom Welcome Message" });
    const status = page.locator("#teamSettingsSaveStatus");
    const savedLogo = () => page.evaluate(() => getPortalBranding().logoUrl);
    const localLogo = "/icons/icon-192.png";
    for (const field of [logo, welcome]) {
      await expect.poll(() => field.evaluate((input) => input.getBoundingClientRect().height)).toBeLessThan(60);
    }
    for (const url of ["data:image/png;base64,AA==", "https://customer-example.cloudflarestream.com/play/thumbnails/thumbnail.jpg", localLogo]) {
      await logo.fill(url);
      await logo.press("Tab");
      await expect.poll(savedLogo).toBe(url);
    }

    for (const url of ["unfinished logo", "https://example.com/logo.png"]) {
      await logo.fill(url);
      await logo.press("Tab");
      await expect(logo).toHaveAttribute("aria-invalid", "true");
      await expect(logo).toHaveValue(url);
      await expect(status).toHaveText("Could not save changes");
      expect(await savedLogo()).toBe(localLogo);
    }

    await page.evaluate(() => {
      const original = storageManager.set;
      storageManager.set = function (key, value, options) {
        return key === STORAGE_KEYS.PLAYER_PORTAL_BRANDING ? false : original.call(this, key, value, options);
      };
    });
    await welcome.fill("Unsaved welcome");
    await expect(welcome).toHaveValue("Unsaved welcome");
    await expect(status).toHaveText("Could not save changes");
    expect(await page.evaluate(() => getPortalBranding().welcomeMessage)).not.toBe("Unsaved welcome");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(status).toHaveText("Could not save changes");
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
    const search = page.locator("#teamRosterSearchInput");
    for (const query of ["redzone", "#redzone", "41", "#41"]) {
      await search.fill(query);
      await expect(total).toHaveText("1 of 3");
      await expect(page.locator("#teamRosterList")).toContainText("Avery Bend");
    }
    await search.clear();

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

  test("roster account linking keeps focus in the drawer and returns to the rebuilt roster", async ({ page }) => {
    await page.context().route("**/auth/players", (route) => route.fulfill({ json: {
      ok: true,
      players: [
        { id: "account-avery", displayName: "Avery Bend", email: "avery@example.test", role: "player", status: "active" },
        { id: "account-riley", displayName: "Riley Arc", email: "riley", role: "player", status: "active" },
        { id: "account-staff", displayName: "Coach QA", email: "coach@example.test", role: "coach", status: "active" },
      ],
    } }));
    await openTeamSettings(page, "roster");
    const rosterRow = page.locator('.team-roster-row[data-player-id="settings-avery"]');
    const link = rosterRow.getByRole("button", { name: "Link account", exact: true });
    const linkedAccount = rosterRow.getByRole("button", { name: "avery@example.test", exact: true });
    const accounts = page.getByRole("dialog", { name: /Player Accounts & Roster Links/ });
    const choice = accounts.getByRole("combobox", { name: "Portal account for Avery Bend" });
    const rosterFilter = page.getByRole("combobox", { name: "Filter roster" });

    await link.press("Enter");
    await expect(choice.locator('option[value="riley"]')).toHaveJSProperty("disabled", true);
    await expect(choice.locator('option[value="coach@example.test"]')).toHaveCount(0);
    await choice.focus();
    await choice.selectOption("avery@example.test");
    await expect(choice).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(accounts).toBeHidden();
    await expect(linkedAccount).toBeFocused();
    await page.reload();
    await openTeamSettings(page, "roster");
    await expect(linkedAccount).toBeVisible();

    await rosterFilter.selectOption("linked");
    await linkedAccount.press("Enter");
    await expect(choice).toHaveValue("avery@example.test");
    await choice.focus();
    await choice.selectOption("");
    await expect(choice).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(accounts).toBeHidden();
    await expect(rosterRow).toHaveCount(0);
    await expect(rosterFilter).toBeFocused();

    await rosterFilter.selectOption("all");
    await page.getByRole("button", { name: "Manage links", exact: true }).click();
    const accountRowChoice = accounts.getByRole("combobox", { name: "Roster link for Avery Bend" });
    await accountRowChoice.focus();
    await accountRowChoice.selectOption("settings-avery");
    await expect(accountRowChoice).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(linkedAccount).toBeVisible();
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

test("player release applies and clears the portal accent while Home is open", async ({ page }, testInfo) => {
  test.skip(
    process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name),
    "Uses a disposable player release in a desktop profile.",
  );
  const teamId = "team-settings-branding";
  const player = { username: "player", role: "player", teamId, d1UserId: "branding-player", label: "Player" };
  const play = { id: "branding-power", type: "Run", personnel: "11", formation: "Trips", play: "Power" };
  let branding = { accent: "#147c64", welcomeMessage: "Welcome to the player portal" };
  let revision = "a".repeat(64);
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: player } }));
  await page.route("**/api/notifications**", (route) => route.fulfill({ json: { ok: true, notifications: [], unread: 0 } }));
  await page.route("**/api/quiz-assignments", (route) => route.fulfill({ json: { ok: true, assignments: [] } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release: {
    schema: "bcoffense.player-release/v1",
    release: { teamId, revision },
    team: { name: "Ridgeview Football", branding },
    playbook: [play], scripts: [], media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
  } } }));

  await page.goto("/");
  const hero = page.locator(".player-home-hero");
  await expect(hero.getByRole("heading", { name: branding.welcomeMessage })).toBeVisible();
  const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--color-primary"));
  await expect.poll(accent).toBe("#147c64");
  await page.waitForFunction(() => !playerTeamRefreshPromise);

  branding = { accent: "#713acd", welcomeMessage: "Updated player portal" };
  revision = "b".repeat(64);
  const details = page.locator(".player-home-details").filter({ has: page.locator(".player-home-details__refresh") });
  const refresh = details.getByRole("button", { name: "Check for coach updates" });
  await details.locator("summary").click();
  await refresh.click();
  await expect(hero.getByRole("heading", { name: branding.welcomeMessage })).toBeVisible();
  await expect.poll(accent).toBe("#713acd");
  await page.waitForFunction(() => !playerTeamRefreshPromise);

  branding = { accent: "", welcomeMessage: "" };
  revision = "c".repeat(64);
  if (!(await refresh.isVisible())) await details.locator("summary").click();
  await refresh.click();
  await expect(hero.getByRole("heading", { name: "Ridgeview Football" })).toBeVisible();
  await expect.poll(accent).toBe("");
});
