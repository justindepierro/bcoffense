// @ts-check
/**
 * Header, app chrome, and toolbar professionalization checks.
 *
 * These tests intentionally seed a tiny in-memory playbook so they can run
 * against a local static server without production data.
 */
const { test, expect } = require("@playwright/test");
const { login, goToTab, dismissFirstUse, assertNoHorizontalOverflow } = require("./helpers");

const SAMPLE_PLAYS = [
  {
    type: "Run",
    personnel: "11",
    formation: "Trips",
    play: "Buck Sweep",
    basePlay: "Buck",
    motion: "Jet",
    protection: "Slide",
    tempo: "Fast",
    preferredDown: "1",
    preferredDistance: "Medium",
  },
  {
    type: "Pass",
    personnel: "10",
    formation: "Doubles",
    play: "Four Verts",
    basePlay: "Verts",
    motion: "",
    protection: "Half Slide",
    tempo: "NASCAR",
    preferredDown: "2",
    preferredDistance: "Long",
  },
  {
    type: "Screen",
    personnel: "11",
    formation: "Trips",
    play: "Bubble",
    basePlay: "Bubble",
    motion: "Orbit",
    protection: "Quick",
    tempo: "Fast",
    preferredDown: "3",
    preferredDistance: "Short",
  },
];

const BUSY_GAME_PLAN_PLAYS = Array.from({ length: 72 }, (_, index) => {
  const types = ["Run", "Pass", "Screen", "Quick", "Play Action", "RPO", "Run Option", "Movement"];
  const formations = ["Trips", "Doubles", "Bunch", "Empty", "Pro", "Navy Rt"];
  const downs = ["1", "2", "3", "3", "3", "4"];
  const distances = ["Short", "Medium", "Long"];
  const fieldPositions = ["Green", "Lo-RZ", "Hi-RZ", "Goal Line", "Backed Up"];
  const situations = ["", "2 Minute", "4 Minute", "Short Yardage"];
  return {
    type: types[index % types.length],
    personnel: String([10, 11, 12, 20, 21][index % 5]),
    formation: formations[index % formations.length],
    play: `${["Buck", "Verts", "Bubble", "Stick", "Boot", "Zone Read", "Counter", "Hack"][index % 8]} ${index + 1}`,
    basePlay: ["Buck", "Verts", "Bubble", "Stick", "Boot", "Zone", "Counter", "Hack"][index % 8],
    preferredDown: downs[index % downs.length],
    preferredDistance: distances[index % distances.length],
    preferredFieldPosition: fieldPositions[index % fieldPositions.length],
    preferredSituation: situations[index % situations.length],
    keyPlayerName1: ["Marco", "Lucas", "Lebron", "Ali", "Warren", "Michael"][index % 6],
  };
});

async function seedTinyPlaybook(page) {
  await page.evaluate((samplePlays) => {
    if (typeof plays === "undefined") return;
    plays = samplePlays.map((play) => ({ ...play }));
    filteredPlays = plays.slice();
    if (typeof invalidateFilterCache === "function") invalidateFilterCache();
    if (typeof populateFilters === "function") populateFilters();
    if (typeof filterPlays === "function") filterPlays();
    if (typeof setWorkspaceSurface === "function") {
      setWorkspaceSurface("app", { initModules: true });
    } else if (typeof backToApp === "function") {
      backToApp();
    }
    if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
    if (typeof requestRenderPlaybook === "function") requestRenderPlaybook();
  }, SAMPLE_PLAYS);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const mainApp = document.getElementById("mainApp");
          return Boolean(
            mainApp &&
              !mainApp.classList.contains("hidden") &&
              !document.body.classList.contains("auth-locked")
          );
        }),
      { timeout: 5_000 }
    )
    .toBe(true);
}

async function seedBusyGamePlan(page) {
  await page.evaluate((samplePlays) => {
    if (typeof plays === "undefined") return;
    plays = samplePlays.map((play) => ({ ...play }));
    filteredPlays = plays.slice();
    if (typeof setWorkspaceSurface === "function") {
      setWorkspaceSurface("app", { initModules: true });
    }
    if (typeof setGameWeek === "function") {
      setGameWeek({ opponentName: "Monticello", weekLabel: "Camp" });
    }
    const assignments = { [GP_HOLDING_ID]: [] };
    GP_DEFAULT_BOXES.forEach((box) => {
      assignments[box.id] = [];
    });
    plays.forEach((play, index) => {
      const boxId = index < 4
        ? GP_HOLDING_ID
        : (GP_DEFAULT_BOXES[index % GP_DEFAULT_BOXES.length]?.id || "Run");
      assignments[boxId].push({ ...play });
    });
    const board = _gpCreateEmptyBoard();
    board.assignments = assignments;
    board.targets = {
      Run: 8,
      Pass: 8,
      Screen: 6,
      Quick: 6,
      "Play Action": 6,
      RPO: 6,
      "Run Option": 4,
      Movement: 4,
    };
    board.sheetTitle = "Camp";
    const allBoards = {};
    allBoards[_gpActiveOpponentKey()] = board;
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, allBoards);
    if (typeof requestRenderGamePlan === "function") requestRenderGamePlan();
  }, BUSY_GAME_PLAN_PLAYS);
}

async function assertAppChromeTopLayer(page) {
  const result = await page.evaluate(() => {
    const header = document.querySelector(".app-header");
    // On the staff iPad shell the left rail replaces the top tab bar, so the
    // rail is the navigation surface that must stay above panel content.
    const rail = document.getElementById("ipadRail");
    const railVisible = Boolean(rail && getComputedStyle(rail).display !== "none" && rail.getBoundingClientRect().width > 0);
    const mobileNav = document.getElementById("mobilePrimaryNav");
    const tabs = mobileNav?.getClientRects().length
      ? mobileNav
      : railVisible ? rail : document.querySelector("#mainApp .tabs");
    const topAtCenter = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const x = Math.max(1, Math.min(window.innerWidth - 2, rect.left + rect.width / 2));
      const y = Math.max(1, Math.min(window.innerHeight - 2, rect.top + rect.height / 2));
      const top = document.elementFromPoint(x, y);
      return {
        tag: top?.tagName || "",
        id: top?.id || "",
        className: String(top?.className || ""),
        insideTarget: Boolean(top && (top === element || element.contains(top))),
      };
    };
    return {
      header: topAtCenter(header),
      tabs: topAtCenter(tabs),
      z: {
        header: getComputedStyle(document.documentElement).getPropertyValue("--z-header").trim(),
        tabBar: getComputedStyle(document.documentElement).getPropertyValue("--z-tab-bar").trim(),
        drawer: getComputedStyle(document.documentElement).getPropertyValue("--z-drawer").trim(),
      },
    };
  });

  expect(result.z.header).toBe("9210");
  expect(result.z.tabBar).toBe("9200");
  expect(result.z.drawer).toBe("3000");
  expect(result.header?.insideTarget, `Header covered by ${JSON.stringify(result.header)}`).toBe(true);
  expect(result.tabs?.insideTarget, `Tabs covered by ${JSON.stringify(result.tabs)}`).toBe(true);
}

test.describe("Header and toolbar contract", () => {
  test("signed-out legal dialogs accept pointer and keyboard interaction", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the signed-out local desktop shell.");
    await page.goto("/");
    const login = page.locator("#authLoginOverlay");
    const aboutTrigger = login.getByRole("button", { name: "About BCOffense", exact: true });
    const termsTrigger = login.getByRole("button", { name: "Terms of Use", exact: true });
    const about = page.getByRole("dialog", { name: "About BCOffense", exact: true });
    const terms = page.getByRole("dialog", { name: "Terms of Use", exact: true });

    await aboutTrigger.click();
    await expect(about.getByRole("button", { name: "Close About BCOffense" })).toBeFocused();
    const readTerms = about.getByRole("button", { name: "Read Terms of Use" });
    await page.keyboard.press("Shift+Tab");
    await expect(readTerms).toBeFocused();
    await readTerms.click();
    await expect(about).toBeHidden();
    await expect(terms.getByRole("button", { name: "Close Terms of Use" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(terms).toBeHidden();
    await expect(aboutTrigger).toBeFocused();

    await termsTrigger.click();
    await terms.getByRole("button", { name: "Close Terms of Use" }).click();
    await expect(terms).toBeHidden();
    await expect(termsTrigger).toBeFocused();
    await termsTrigger.click();
    await page.locator("#bcOffenseTermsOverlay").click({ position: { x: 5, y: 5 } });
    await expect(terms).toBeHidden();
    await expect(termsTrigger).toBeFocused();
    await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  });

  test("signed-in legal dialogs return focus to the compact header overflow", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local compact-header fixture.");
    await page.setViewportSize({ width: 620, height: 800 });
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    const more = page.locator("#headerOverflowToggle");
    await more.click();
    await page.locator(".header-overflow-menu").getByRole("menuitem", { name: "About BCOffense" }).click();
    const about = page.getByRole("dialog", { name: "About BCOffense", exact: true });
    await expect(about.getByRole("button", { name: "Close About BCOffense" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(about).toBeHidden();
    await expect(more).toBeFocused();
  });

  test("short header overflow keeps its last action visible after keyboard and wheel scroll", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local short desktop shell.");
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    await page.setViewportSize({ width: 590, height: 450 });

    const trigger = page.locator("#headerOverflowToggle");
    const menu = page.locator(".header-overflow-menu");
    const last = menu.getByRole("menuitem", { name: "Log Out", exact: true });
    const waitForMenuScroll = () => page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(await menu.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    await page.keyboard.press("End");
    await expect(last).toBeFocused();
    await waitForMenuScroll();
    await expect(last).toBeInViewport({ ratio: 1 });

    await page.setViewportSize({ width: 590, height: 310 });
    await waitForMenuScroll();
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });

    await page.keyboard.press("Home");
    await menu.hover();
    await page.mouse.wheel(0, 600);
    await expect(last).toBeInViewport({ ratio: 1 });
    await waitForMenuScroll();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("compact pointer widths route secondary header controls through More actions", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local pointer desktop shell.");
    const username = "desktop.audit.administrator@example.test";
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true, user: { username, role: "admin", label: "Admin", teamId: "team-e2e", d1UserId: "desktop-header-admin" },
    } }));
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    await page.locator(".app-header [data-action='showUpload']:visible").click();
    await page.locator("#darkModeTestToggle").click();
    await page.locator("#backToAppBtn").click();

    const trigger = page.locator("#headerOverflowToggle");
    const search = page.locator("#commandPaletteBtn");
    const menu = page.locator(".header-overflow-menu");
    for (const width of [640, 720, 769, 821, 1023]) {
      await page.setViewportSize({ width, height: 450 });
      await expect(trigger).toBeVisible();
      await expect(trigger).toBeInViewport({ ratio: 1 });
      await expect(search).toBeHidden();
      await expect(page.locator("#authLogoutBtn")).toBeHidden();
      expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
      await trigger.press("Enter");
      await expect(menu.getByRole("menuitem", { name: "Search", exact: true })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Account security" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Import / Export" })).toBeVisible();
      await expect(menu.locator("#headerOverflowAccount")).toContainText(username);
      await page.keyboard.press("End");
      await expect(page.locator("#headerOverflowLogout")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }

    await trigger.click();
    await menu.getByRole("menuitem", { name: "Player Accounts" }).click();
    const players = page.locator("#playersAdminOverlay");
    await expect(players.locator(".pa-close-btn")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(players).toHaveAttribute("aria-hidden", "true");
    await expect(trigger).toBeFocused();

    for (const width of [1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(trigger).toBeHidden();
      await expect(search).toBeInViewport({ ratio: 1 });
      await expect(page.locator("#accountSecurityHeaderTrigger")).toBeInViewport({ ratio: 1 });
      await expect(page.locator("#authLogoutBtn")).toBeInViewport({ ratio: 1 });
    }
  });

  test("compact player account security opens above desktop study tabs", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local pointer desktop shell.");
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true,
      user: { username: "desktop.player@example.test", role: "player", label: "Player", teamId: "team-e2e", d1UserId: "desktop-header-player" },
    } }));
    await login(page, { role: "player" });
    await dismissFirstUse(page);
    await page.setViewportSize({ width: 720, height: 620 });

    const more = page.locator("#headerOverflowToggle");
    const security = page.locator("#accountSecurityOverlay");
    await more.click();
    await page.getByRole("menuitem", { name: "Account security" }).click();
    await expect(security.locator("#accountSecurityCurrentPassword")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(security).toHaveAttribute("aria-hidden", "true");
    await expect(more).toBeFocused();
  });

  test("compact pointer tabs stay below the header as the Playbook scrolls", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local pointer desktop shell.");
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    await page.evaluate(() => {
      const sample = plays.slice();
      plays = Array.from({ length: 40 }, (_, index) => ({
        ...sample[index % sample.length],
        _id: `compact-scroll-${index}`,
        play: `Audit play ${index + 1}`,
      }));
      invalidateFilterCache();
      filterPlays();
    });

    const search = page.locator("#searchPlay");
    const readChromeGeometry = () => page.evaluate(() => {
      const header = document.querySelector(".app-header").getBoundingClientRect();
      const tabs = document.querySelector("#mainApp > .tabs").getBoundingClientRect();
      const field = document.getElementById("searchPlay");
      const bounds = field.getBoundingClientRect();
      return {
        headerAtTop: Math.abs(header.top) <= 1,
        tabsBelowHeader: Math.abs(tabs.top - header.bottom) <= 1,
        searchUncovered: field === document.elementFromPoint(
          (bounds.left + bounds.right) / 2,
          (bounds.top + bounds.bottom) / 2,
        ),
      };
    });
    const expectAligned = () => expect.poll(readChromeGeometry).toMatchObject({
      headerAtTop: true,
      tabsBelowHeader: true,
    });

    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.locator(".app-header [data-action='showUpload']:visible").click();
        await page.locator("#darkModeTestToggle").click();
        await page.locator("#backToAppBtn").click();
        if (!(await page.locator("html[data-theme='dark']").count())) {
          await page.locator("#headerThemeToggleBtn").click();
        }
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
        await goToTab(page, "playbook");
      }

      await page.setViewportSize({ width: 720, height: 450 });
      await expect(page.locator("body")).toHaveAttribute("data-scroll-owner", "document");
      await expectAligned();
      await expect.poll(readChromeGeometry).toMatchObject({ searchUncovered: true });
      await page.mouse.move(684, 375);
      await page.mouse.wheel(0, 380);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
      await expectAligned();
      await page.keyboard.press("/");
      await expect(search).toBeFocused();
      await expect.poll(readChromeGeometry).toMatchObject({ searchUncovered: true });
      await search.press("Tab");
      await page.evaluate(() => window.scrollTo(0, 0));
    }

    for (const [width, height] of [[590, 310], [769, 600], [820, 600], [821, 600]]) {
      await page.setViewportSize({ width, height });
      await expectAligned();
      await expect.poll(readChromeGeometry).toMatchObject({ searchUncovered: true });
    }

    await page.setViewportSize({ width: 769, height: 600 });
    await expect(page.locator("body")).toHaveAttribute("data-scroll-owner", "panel");
    const table = page.locator("#playbookContainer");
    await table.hover();
    await page.mouse.wheel(0, 380);
    await expect.poll(() => table.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await expectAligned();
    await expect.poll(readChromeGeometry).toMatchObject({ searchUncovered: true });
  });

  test("desktop Print Studio closes on Escape and returns focus to Print", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local desktop shell.");
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
    const trigger = page.locator(".app-header-actions > [data-action='openPrintStudio']");
    const dialog = page.getByRole("dialog", { name: "Print and Export Studio" });

    await trigger.click();
    await expect(dialog.getByRole("button", { name: "Close print studio" })).toBeFocused();
    await dialog.getByRole("combobox", { name: "Print density preset" }).selectOption("compact");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(page.locator("body")).not.toHaveClass(/app-layer-locked/);
  });

  for (const role of ["admin", "coach"]) {
    test(`narrow phone ${role} header keeps the title and season readable`, async ({ page }, testInfo) => {
      test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["phone-narrow", "webkit-iphone"].includes(testInfo.project.name),
        "Requires a local phone layout.");
      await page.setViewportSize({ width: 320, height: 568 });
      const identity = { username: role, role, label: "Fixture staff member", teamId: "team-e2e", d1UserId: `qa-${role}` };
      await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: identity } }));
      await login(page, { role });
      await dismissFirstUse(page);
      const header = page.locator(".app-header");
      const season = header.locator("#teamSeasonSubtitle");
      await season.evaluate((element) => {
        element.textContent = "2026 Season";
        element.hidden = false;
      });
      for (const selector of [".app-title", "#teamSeasonSubtitle"]) {
        const label = header.locator(selector);
        await expect(label).toBeVisible();
        await expect.poll(() => label.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      }
      const bell = header.locator("#notifBellBtn");
      await expect(bell).toBeVisible();
      expect((await bell.boundingBox())?.width).toBeGreaterThanOrEqual(44);
      const more = header.getByRole("button", { name: "More actions", exact: true });
      await more.click();
      const account = page.locator("#headerOverflowAccount");
      await expect(account).toBeVisible();
      await expect(account).toHaveText(`Fixture staff member: ${role}`);
      await assertNoHorizontalOverflow(page);
    });
  }

  test("phone sync status stays readable beside the Bulletin Board Create button", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["phone-narrow", "webkit-iphone"].includes(testInfo.project.name),
      "Requires a local phone layout.");
    await page.setViewportSize({ width: 320, height: 568 });
    const user = { username: "coach", role: "coach", label: "Fixture coach", teamId: "team-e2e", d1UserId: "qa-sync-coach" };
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => route.fulfill({
      json: { ok: true, seasonId: null, canPublish: true, posts: [], nextCursor: null },
    }));
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const create = page.getByRole("button", { name: "Create", exact: true });
    const dock = page.locator("#workspaceSyncDock");
    const label = dock.locator(".workspace-sync-dock__text");
    const message = "Team update queued — saved here, publishing shortly";
    await expect(create).toBeVisible();
    await page.evaluate((text) => window.setWorkspaceSyncStatus("cloud", "queued", { label: text }), message);
    await expect(label).toHaveText(message);
    await expect(dock).toHaveCSS("opacity", "1");
    await expect.poll(() => label.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await expect(dock).toBeInViewport({ ratio: 1 });
    const [dockBox, createBox] = await Promise.all([dock.boundingBox(), create.boundingBox()]);
    expect(dockBox && createBox && dockBox.x + dockBox.width < createBox.x).toBe(true);
  });

  test("landscape phone Post options receive taps above floating controls", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "webkit-iphone",
      "Requires the local iPhone WebKit project.");
    await page.setViewportSize({ width: 727, height: 343 });
    const user = { username: "coach", role: "coach", label: "Fixture coach", teamId: "team-e2e", d1UserId: "qa-menu-coach" };
    const eventPost = {
      id: "ad3194f2-3347-4245-8baf-867f16edc0ab", authorName: user.label,
      body: "Meet at the fieldhouse after school.", createdAt: 1796563200, canEdit: true,
      audience: { kind: "groups", groups: [{ id: "receivers", label: "Receivers" }] }, conversationPreference: "follow",
      event: { kind: "team-event", title: "Team meeting", date: "2035-01-12", startTime: "15:00", endTime: "16:00",
        timeZone: "America/New_York", status: "scheduled" },
    };
    await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
    await page.route(/\/api\/team-stream(?:\?|$)/, (route) => route.fulfill({
      json: { ok: true, seasonId: null, canPublish: true, posts: [eventPost], nextCursor: null },
    }));
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await goToTab(page, "bulletinboard");
    const card = page.locator(`#bulletinboard [data-team-stream-post="${eventPost.id}"]`);
    await card.scrollIntoViewIfNeeded();
    const options = card.getByRole("button", { name: "Post options" });
    await options.click();
    const menu = page.getByRole("menu", { name: "Post options" });
    await expect(menu.getByRole("menuitem", { name: "Save post" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Save post" }).click({ trial: true, timeout: 2500 });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(options).toBeFocused();
  });

  test("closed notifications stay out of the keyboard sequence", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires local desktop chrome.");
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await goToTab(page, "playbook");

    const drawer = page.locator("#notifDrawer");
    const bell = page.locator("#notifBellBtn");
    const quickTools = page.locator("#quickToolsFab");
    const focusIsInsideDrawer = () => drawer.evaluate((el) => el.contains(document.activeElement));

    await quickTools.focus();
    await expect(quickTools).toBeFocused();
    await page.keyboard.press("Tab");
    expect(await focusIsInsideDrawer()).toBe(false);

    await bell.focus();
    await page.keyboard.press("Enter");
    await expect(drawer.getByRole("button", { name: "Close notifications" })).toBeFocused();
    await expect(bell).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(bell).toBeFocused();
    await expect(drawer).toHaveAttribute("aria-hidden", "true");

    await quickTools.focus();
    await page.keyboard.press("Tab");
    expect(await focusIsInsideDrawer()).toBe(false);
  });

  test("staff tab stop follows pointer and keyboard selection", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local desktop tab bar.");
    await login(page, { role: "coach" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    const callSheet = page.locator("#tab-callsheet");
    const board = page.locator("#tab-bulletinboard");
    const tabStop = page.locator('#mainApp > .tabs > [role="tab"][tabindex="0"]');

    await callSheet.click();
    await expect(tabStop).toHaveAttribute("id", "tab-callsheet");
    await expect(callSheet).toHaveAttribute("aria-selected", "true");
    await callSheet.press("ArrowRight");
    const dashboard = page.getByRole("tab", { name: "Dashboard", exact: true });
    await expect(dashboard).toBeFocused();
    await expect(tabStop).toHaveAttribute("id", "tab-dashboard");
    await dashboard.press("ArrowRight");
    await expect(board).toBeFocused();
    await expect(tabStop).toHaveAttribute("id", "tab-bulletinboard");
    await expect(board).toHaveAttribute("aria-selected", "true");

    await dashboard.click();
    await expect(tabStop).toHaveAttribute("id", "tab-dashboard");
    await expect(page.locator("#dashboard.panel.active")).toBeVisible();
    await expect(board).toHaveAttribute("aria-selected", "false");
  });

  test("player tabs wrap across available study destinations", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || testInfo.project.name !== "chromium-desktop", "Requires the local desktop tab bar.");
    await login(page, { role: "player" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    const quiz = page.locator("#tab-quiz");
    const home = page.locator("#tab-dashboard");
    const board = page.locator("#tab-bulletinboard");
    const tabStop = page.locator('#mainApp > .tabs > [role="tab"][tabindex="0"]');

    await quiz.click();
    await expect(tabStop).toHaveAttribute("id", "tab-quiz");
    await quiz.press("ArrowRight");
    await expect(home).toBeFocused();
    await expect(home).toHaveAttribute("aria-selected", "true");
    await expect(tabStop).toHaveAttribute("id", "tab-dashboard");
    await page.keyboard.press("ArrowRight");
    await expect(board).toBeFocused();
    await expect(tabStop).toHaveAttribute("id", "tab-bulletinboard");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(quiz).toBeFocused();
    await expect(tabStop).toHaveAttribute("id", "tab-quiz");
  });

  test("Playbook row actions are visible and keyboard-operable before hover", async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Requires a local desktop table.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route("**/auth/me", (route) => route.fulfill({ json: {
      authenticated: true,
      user: { username: "admin", role: "admin", label: "Fixture Admin", teamId: "icon-fixture", d1UserId: "icon-admin" },
    } }));
    await page.route("**/clips/sigs", (route) => route.fulfill({
      json: { ok: true, sigs: ["play:icon-fixture-buck-sweep"] },
    }));
    await page.route("**/videos/manifest", (route) => route.fulfill({
      json: { ok: true, mediaIds: ["play:icon-fixture-buck-sweep"] },
    }));
    await page.route("**/images/manifest?*", (route) => {
      const available = new URL(route.request().url()).searchParams.get("sig") === "play:icon-fixture-buck-sweep";
      return route.fulfill({ json: { ok: true, published: available, available, version: "icon-fixture" } });
    });
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await goToTab(page, "playbook");
    await page.evaluate(async () => {
      const buckSweep = filteredPlays.find((play) => play.play === "Buck Sweep");
      buckSweep.mediaId = "play:icon-fixture-buck-sweep";
      filteredPlays.find((play) => play.play === "Four Verts").playerHidden = true;
      storageManager.set(STORAGE_KEYS.DEFENSIVE_TENDENCIES, [{ id: "icon-opponent", name: "Riverside", plays: [] }]);
      setGameWeek(0, "Week 3");
      await Promise.all([
        playClips.loadIndex(true),
        playVideos.loadIndex(true),
        playImages.checkRemoteForPlay(buckSweep, { fresh: true }),
      ]);
      renderPlaybook();
    });

    const row = page.locator("#playbookTable tbody tr").filter({ hasText: "Buck Sweep" }).first();
    const present = row.getByRole("button", { name: /^Present .*Buck Sweep/ });
    const edit = row.getByRole("button", { name: "Edit Buck Sweep" });
    const add = row.getByRole("button", { name: /^Add .*Buck Sweep to week/ });
    for (const button of [present, edit, add]) {
      await expect(button).toBeVisible();
      await expect(button).toHaveCSS("opacity", "1");
      await expect(button).toBeEnabled();
    }

    const iconControls = [
      [page.locator("#pbFilterToggleBtn"), "filter"],
      [page.getByRole("button", { name: "Columns", exact: true }), "columns-2"],
      [row.getByRole("button", { name: "Add to game plan" }), "target"],
      [row.getByRole("button", { name: "Hide Buck Sweep from the player playbook" }), "eye"],
      [row.getByRole("button", { name: /^Share .*Buck Sweep to Bulletin Board/ }), "send"],
    ];
    for (const [control, symbol] of iconControls) {
      const icon = control.locator("use");
      await expect(control).toBeVisible();
      await expect(icon).toHaveAttribute("href", new RegExp(`#${symbol}$`));
      await expect.poll(() => icon.evaluate((element) => element.getBBox().width)).toBeGreaterThan(0);
    }

    const readPaint = (control) => control.evaluate((element) => {
      const { color, backgroundColor } = getComputedStyle(element);
      const sample = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      function rgb(cssColor) {
        sample.clearRect(0, 0, 1, 1);
        sample.fillStyle = cssColor;
        sample.fillRect(0, 0, 1, 1);
        return Array.from(sample.getImageData(0, 0, 1, 1).data).slice(0, 3);
      }
      function luminance(channels) {
        return channels.reduce((total, channel, index) => {
          const value = channel / 255;
          const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          return total + [0.2126, 0.7152, 0.0722][index] * linear;
        }, 0);
      }
      const ink = rgb(color);
      const foreground = luminance(ink);
      const background = luminance(rgb(backgroundColor));
      return { ink, backgroundColor, contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05) };
    });

    const diagram = row.getByRole("button", { name: "Preview play diagram" });
    const clip = row.getByRole("button", { name: "Watch video clips" });
    const tutorial = row.getByRole("button", { name: "Watch tutorial video" });
    const hiddenRow = page.locator("#playbookTable tbody tr").filter({ hasText: "Four Verts" }).first();
    const hidden = hiddenRow.getByRole("button", { name: /^Show Four Verts/ });
    await row.getByRole("button", { name: "Add to game plan" }).click();
    const planned = row.getByRole("button", { name: "Remove from game plan" });
    await expect(planned).toBeVisible();
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.locator(".app-header [data-action='showUpload']:visible").click();
        await page.locator("#darkModeTestToggle").click();
        await page.locator("#backToAppBtn").click();
        if (!(await page.locator("html[data-theme='dark']").count())) {
          await page.locator("#headerThemeToggleBtn").click();
        }
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
        await goToTab(page, "playbook");
      }

      await page.mouse.move(5, 5);
      for (const button of [present, edit, add, hidden, diagram, clip, tutorial]) {
        await expect(button).toBeVisible();
        expect((await readPaint(button)).contrast).toBeGreaterThanOrEqual(4.5);
      }
      const study = await readPaint(present);
      const week = await readPaint(add);
      expect(study.ink[2]).toBeGreaterThan(study.ink[0]);
      expect(week.ink[0]).toBeGreaterThan(week.ink[2]);
      expect((await readPaint(diagram)).ink).toEqual(study.ink);
      expect((await readPaint(tutorial)).ink).toEqual(study.ink);
      expect((await readPaint(clip)).ink).toEqual(week.ink);
      expect((await readPaint(planned)).ink).toEqual(week.ink);
      expect((await readPaint(edit)).ink).not.toEqual(study.ink);
      await page.screenshot({ path: testInfo.outputPath(`playbook-icons-${theme}.png`), animations: "disabled", scale: "css" });
      await present.hover();
      const hover = await readPaint(present);
      expect(hover.backgroundColor).not.toEqual(study.backgroundColor);
      expect(hover.contrast).toBeGreaterThanOrEqual(4.5);
      await diagram.focus();
      await page.keyboard.press(testInfo.project.name === "desktop-webkit" ? "Alt+Tab" : "Tab");
      await expect(clip).toBeFocused();
      await expect(clip).toHaveCSS("outline-style", "solid");
    }

    await planned.click();
    await expect(row.getByRole("button", { name: "Add to game plan" })).toBeVisible();
    await present.press("Enter");
    await expect(page.locator("#playPresentationOverlay")).toBeVisible();
    await page.locator("#playPresentationClose").click();
    await edit.press("Enter");
    await expect(page.locator("#playEditorOverlay")).toBeVisible();
    const diagramHeadingIcon = page.locator(".pb-editor-image .pb-editor-section-title svg");
    await expect(diagramHeadingIcon).toHaveAttribute("viewBox", "0 0 24 24");
    await expect.poll(() => diagramHeadingIcon.locator("use").evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await add.press("Enter");
    const addDialog = page.getByRole("dialog", { name: "Add to Week" });
    await expect(addDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(addDialog).toBeHidden();
    await expect(add).toBeFocused();

    await row.locator(".play-cell strong").dblclick();
    await expect(page.locator("#playEditorOverlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await row.locator(".col-formation").hover();
    // The former metadata overlay waited 200 ms before covering the rows.
    await page.waitForTimeout(250);
    await expect(page.locator("#playPreviewTooltip")).toHaveCount(0);
  });

  test("app chrome remains above panel drawers", async ({ page }) => {
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await goToTab(page, "playbook");

    await page.locator("#pbFilterToggleBtn").click();
    await expect(page.locator("#playbook")).toHaveClass(/pb-filter-open/);
    await assertAppChromeTopLayer(page);
    await assertNoHorizontalOverflow(page);
  });

  test("game plan command bar uses the shared header/toolbar pattern", async ({ page }) => {
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await seedBusyGamePlan(page);
    await goToTab(page, "gameplan");

    const commandBar = page.locator(".gp-cmd-bar");
    await expect(commandBar).toBeVisible();
    await expect(commandBar).toHaveClass(/page-header-surface/);
    await expect(page.locator(".gp-cmd-main")).toHaveClass(/page-header-row/);
    await expect(page.locator(".gp-cmd-actions")).toHaveClass(/toolbar-secondary/);

    for (const label of ["Build Plan", "Sort All", "Actions"]) {
      await expect(commandBar.getByRole("button", { name: new RegExp(label, "i") })).toBeVisible();
    }

    // Filters live in the library pane; Print is reached through the Actions sheet.
    await page.locator("#gpLibraryPane").getByRole("button", { name: /Filter/i }).click();
    const filterToolbar = page.locator(".gp-toolbar");
    await expect(filterToolbar).toBeVisible();
    await expect(filterToolbar).toHaveClass(/toolbar-surface--compact/);

    await commandBar.getByRole("button", { name: /Actions/i }).click();
    const actionsSheet = page.locator("#pageActionsSheet");
    await expect(actionsSheet).toBeVisible();
    await expect(actionsSheet.getByRole("button", { name: /Print/i }).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(actionsSheet).toBeHidden();

    const spacing = await page.evaluate(() => {
      const tabs = document.querySelector("#mainApp .tabs")?.getBoundingClientRect();
      const gameWeek = document.querySelector(".gw-bar:not([hidden])")?.getBoundingClientRect();
      const panel = document.querySelector("#gameplan.panel.active")?.getBoundingClientRect();
      const bar = document.querySelector(".gp-cmd-bar")?.getBoundingClientRect();
      return tabs && panel && bar
        ? {
          tabsBottom: tabs.bottom,
          anchorBottom: gameWeek?.bottom || tabs.bottom,
          panelTop: panel.top,
          barTop: bar.top,
        }
        : null;
    });
    expect(spacing).not.toBeNull();
    expect(spacing.panelTop).toBeGreaterThanOrEqual(spacing.tabsBottom);
    expect(spacing.panelTop - spacing.anchorBottom).toBeLessThanOrEqual(36);
    expect(spacing.barTop).toBeGreaterThanOrEqual(spacing.tabsBottom - 1);

    const statsLayout = await page.evaluate(() => {
      const stats = document.querySelector(".gp-stats-bar");
      const children = Array.from(document.querySelectorAll(".gp-stats-bar > *"));
      const centers = children.map((el) => {
        const rect = el.getBoundingClientRect();
        return Math.round(rect.top + rect.height / 2);
      });
      return {
        centerSpread: centers.length ? Math.max(...centers) - Math.min(...centers) : 0,
        height: Math.round(stats?.getBoundingClientRect().height || 0),
        overflow: document.body.scrollWidth > window.innerWidth,
      };
    });
    expect(statsLayout.centerSpread).toBeLessThanOrEqual(8);
    // 44px controls plus compact vertical padding should still stay in one row.
    expect(statsLayout.height).toBeLessThanOrEqual(64);
    expect(statsLayout.overflow).toBe(false);
    await assertAppChromeTopLayer(page);
    await assertNoHorizontalOverflow(page);
  });

  test("wristband command bar uses the shared header/toolbar pattern", async ({ page }) => {
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await goToTab(page, "wristband");

    const classicChoice = page.getByRole("button", { name: /Classic Wristband/i });
    if (await classicChoice.isVisible().catch(() => false)) {
      await classicChoice.click();
      await expect(page.locator("#wbTypeChoice")).toHaveClass(/hidden/);
    }

    await expect(page.locator(".wb-page-header")).toHaveClass(/page-header-surface/);
    await expect(page.locator(".wb-page-header-row")).toHaveClass(/page-header-row/);

    const commandBar = page.locator(".wb-cmd-bar");
    await expect(commandBar).toBeVisible();
    await expect(commandBar).toHaveClass(/page-header-surface/);
    await expect(page.locator(".wb-cmd-main")).toHaveClass(/page-header-row/);
    await expect(page.locator(".wb-cmd-identity")).toHaveClass(/toolbar-status/);
    await expect(page.locator(".wb-cmd-actions")).toHaveClass(/toolbar-secondary/);

    for (const label of ["Colors", "Library", "Actions", "Save"]) {
      await expect(commandBar.getByRole("button", { name: new RegExp(label, "i") })).toBeVisible();
    }

    await assertAppChromeTopLayer(page);
    await assertNoHorizontalOverflow(page);

    await commandBar.getByRole("button", { name: /Actions/i }).click();
    await expect(page.locator("#pageActionsSheet")).toBeVisible();
    await expect(page.locator("#pageActionsSheet").getByRole("button", { name: /Display Options/i })).toBeVisible();
  });

  test("desktop call-sheet remove controls stay compact and visible to keyboard users", async ({ page }) => {
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await goToTab(page, "callsheet");
    await page.evaluate(() => {
      callSheet = {
        "2nd-medium": {
          left: [{ id: "desktop-remove", formation: "Trips", play: "Power" }],
          right: [],
        },
      };
      renderCallSheet();
    });

    const row = page.locator('.callsheet-play[data-category="2nd-medium"]').first();
    const remove = row.locator(".remove-play");
    await expect(remove).toBeVisible();

    const size = await remove.boundingBox();
    expect(size).not.toBeNull();
    expect(size.width).toBeLessThanOrEqual(24);
    expect(size.height).toBeLessThanOrEqual(24);

    await row.locator(".cs-cell-menu-btn").focus();
    await page.keyboard.press("Tab");
    await expect(remove).toBeFocused();
    const focusStyle = await remove.evaluate((button) => ({
      focusVisible: button.matches(":focus-visible"),
      opacity: getComputedStyle(button).opacity,
    }));
    expect(focusStyle.focusVisible).toBe(true);
    expect(focusStyle.opacity).toBe("1");
  });

  test("player playbook shows study actions and hides staff tools", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await goToTab(page, "playbook");

    const filters = page.getByRole("button", {
      name: await page.locator("body.shell-phone").count() ? "Filter the playbook" : "Filters",
      exact: true,
    });
    await expect(filters).toBeVisible();
    await expect(page.getByRole("button", { name: /View Plays/i })).toBeVisible();
    await expect(page.locator(".pb-player-summary__filter-pill", { hasText: "Game Plan" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Add Play/i })).toHaveCount(0);
    await expect(page.locator(".quick-tools-add")).toBeHidden();
    await expect(page.getByRole("button", { name: /Data/i })).toHaveCount(0);
    await assertAppChromeTopLayer(page);

    await filters.click();
    const filterModal = page.locator("#playerPlaybookFilterOverlay");
    await expect(filterModal).toBeVisible();
    await expect(filterModal.locator('[data-filter-group="gamePlan"]')).toBeVisible();
    await expect(filterModal.getByRole("button", { name: /Current Game Plan/i })).toBeVisible();
  });

  test("player leaderboard keeps the tab bar fully visible", async ({ page }, testInfo) => {
    test.skip(/ipad/i.test(testInfo.project.name), "The iPad player shell has its own navigation, covered by the player iPad header and study-surface specs.");
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    // Player standings live inside the unified Quiz workspace; there is no
    // separate "leaderboard" tab.
    await goToTab(page, "quiz");

    const layout = await page.evaluate(() => {
      const tabs = document.querySelector("#mainApp .tabs")?.getBoundingClientRect();
      const tab = document.getElementById("tab-quiz")?.getBoundingClientRect();
      const panel = document.querySelector("#quiz.panel.active")?.getBoundingClientRect();
      const tabEl = document.getElementById("tab-quiz");
      const cx = tab ? Math.round(tab.left + tab.width / 2) : 0;
      const cy = tab ? Math.round(tab.top + tab.height / 2) : 0;
      const top = document.elementFromPoint(cx, cy);
      return tabs && tab && panel
        ? {
          tabsHeight: Math.round(tabs.height),
          tabsBottom: Math.round(tabs.bottom),
          tabHeight: Math.round(tab.height),
          tabBottom: Math.round(tab.bottom),
          panelTop: Math.round(panel.top),
          topIsTab: Boolean(top && tabEl && (top === tabEl || tabEl.contains(top))),
          overflow: document.body.scrollWidth > window.innerWidth,
        }
        : null;
    });

    expect(layout).not.toBeNull();
    expect(layout.tabsHeight).toBeGreaterThanOrEqual(58);
    expect(layout.tabHeight).toBeGreaterThanOrEqual(40);
    expect(layout.tabBottom).toBeLessThanOrEqual(layout.panelTop - 1);
    expect(layout.tabsBottom).toBeLessThanOrEqual(layout.panelTop - 1);
    expect(layout.topIsTab).toBe(true);
    expect(layout.overflow).toBe(false);
  });

  test("call sheet game plan drawer launcher is inset and readable", async ({ page }) => {
    await login(page, { role: "coach", username: "coach" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await seedBusyGamePlan(page);
    await goToTab(page, "callsheet");

    const launcher = page.locator("#gpDrawerToggleBtn");
    await expect(launcher).toBeVisible();

    const layout = await page.evaluate(() => {
      const btn = document.getElementById("gpDrawerToggleBtn");
      const rect = btn?.getBoundingClientRect();
      if (!btn || !rect) return null;
      const cx = Math.round(rect.left + rect.width / 2);
      const cy = Math.round(rect.top + rect.height / 2);
      const top = document.elementFromPoint(cx, cy);
      return {
        left: Math.round(rect.left),
        rightGap: Math.round(window.innerWidth - rect.right),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        topIsLauncher: Boolean(top && (top === btn || btn.contains(top))),
        overflow: document.body.scrollWidth > window.innerWidth,
      };
    });

    expect(layout).not.toBeNull();
    expect(layout.left).toBeGreaterThanOrEqual(0);
    expect(layout.rightGap).toBeGreaterThanOrEqual(8);
    expect(layout.width).toBeGreaterThanOrEqual(32);
    expect(layout.height).toBeGreaterThanOrEqual(120);
    expect(layout.topIsLauncher).toBe(true);
    expect(layout.overflow).toBe(false);
  });
});

test.describe("Player mobile playbook command surface", () => {
  test.use({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
  });

  test("keeps player actions compact and hides duplicate staff controls", async ({ page }) => {
    await login(page, { role: "player", username: "player" });
    await dismissFirstUse(page);
    await seedTinyPlaybook(page);
    await goToTab(page, "playbook");

    const summary = page.locator("#playerPlaybookSummary");
    await expect(summary).toBeVisible();
    // Authoring controls stay hidden; only the compact search/filter top row remains.
    await expect(page.locator("#playbook .pb-controls > :not(.pb-top-row):visible")).toHaveCount(0);
    await expect(page.locator("#pbFilterToggleBtn")).toBeVisible();
    await expect(summary.getByRole("button", { name: /^Filters$/i })).toHaveCount(0);
    await expect(summary.getByRole("button", { name: /View Plays/i })).toBeVisible();

    const layout = await page.evaluate(() => {
      const summaryEl = document.getElementById("playerPlaybookSummary");
      const actions = [...document.querySelectorAll(".pb-player-summary__actions .btn")]
        .filter((button) => button.getClientRects().length);
      const filters = document.querySelector(".pb-player-summary__filters");
      const stats = document.querySelector(".pb-player-summary__stats");
      return {
        summaryHeight: Math.round(summaryEl?.getBoundingClientRect().height || 0),
        actionRows: new Set(actions.map((btn) => Math.round(btn.getBoundingClientRect().top))).size,
        actionWidths: actions.map((btn) => Math.round(btn.getBoundingClientRect().width)),
        filtersHorizontal: Boolean(filters && filters.scrollWidth > filters.clientWidth),
        statsHorizontal: Boolean(stats && stats.scrollWidth >= stats.clientWidth),
        overflow: document.body.scrollWidth > window.innerWidth,
      };
    });

    expect(layout.summaryHeight).toBeLessThanOrEqual(220);
    expect(layout.actionRows).toBe(1);
    expect(Math.min(...layout.actionWidths)).toBeGreaterThanOrEqual(96);
    expect(layout.filtersHorizontal).toBe(true);
    expect(layout.statsHorizontal).toBe(true);
    expect(layout.overflow).toBe(false);
  });
});
