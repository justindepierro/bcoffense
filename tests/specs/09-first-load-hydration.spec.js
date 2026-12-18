// @ts-nocheck
/**
 * Local-only first-load hydration checks.
 *
 * Seeds storage, reloads directly into each target tab via LAST_ACTIVE_TAB, and
 * verifies seeded data renders without requiring a manual tab switch.
 */
const { test, expect } = require("@playwright/test");
const {
  login,
  dismissFirstUse,
  installRuntimeErrorGuards,
  resetRuntimeErrorGuards,
  reloadWithExpectedAbort,
  assertRuntimeClean,
} = require("./helpers");

const E2E_LOCAL = process.env.BCOFFENSE_E2E_LOCAL === "1";

test("versioned icons render offline alongside a stale sprite", async ({ browserName, context, page }) => {
  test.skip(!E2E_LOCAL, "Uses the loopback service worker cache.");
  test.skip(browserName !== "chromium", "Service worker offline emulation requires Chromium.");
  await page.goto("/offline.html");
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.evaluate(async () => {
    const [cacheName] = await caches.keys();
    const cache = await caches.open(cacheName);
    // An older cached sprite contained some symbols but lacked these controls.
    const oldSprite = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="photo" viewBox="0 0 24 24"><rect width="24" height="24"/></symbol></svg>';
    await cache.put("/icons/communication.svg", new Response(oldSprite, {
      headers: { "Content-Type": "image/svg+xml" },
    }));
  });
  await context.setOffline(true);
  await page.addScriptTag({ url: "/js/utils.js" });
  const names = ["filter", "columns-2", "target", "eye", "external-link"];
  await page.evaluate((names) => {
    const fixture = document.createElement("div");
    fixture.id = "sprite-fixture";
    fixture.innerHTML = names.map(communicationIcon).join("");
    document.body.appendChild(fixture);
  }, names);
  const icons = page.locator("#sprite-fixture use");
  await expect(icons).toHaveCount(names.length);
  await expect.poll(() => icons.evaluateAll((icons) =>
    icons.filter((icon) => icon.getBBox().width > 0 && icon.getBBox().height > 0).length,
  )).toBe(names.length);
});

test("player startup skips coach tools and a later coach login prepares them for offline use", async ({ page }) => {
  test.skip(!E2E_LOCAL, "Uses the loopback player and coach accounts.");
  const loginResponse = await page.request.post("/auth/login", {
    data: { username: "player", password: "password" },
  });
  expect(loginResponse.ok()).toBeTruthy();
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));

  const coachAssets = ["/js/offensebuilder.js", "/css/offense-builder.css"];
  const cachedCoachToolCount = () => page.evaluate(async (paths) => {
    const cached = await Promise.all(paths.map((path) => caches.match(path, { ignoreSearch: true })));
    return cached.filter(Boolean).length;
  }, coachAssets);
  const coachStylesheet = page.locator('link[data-staff-stylesheet="css/offense-builder.css"]');
  expect(await coachStylesheet.getAttribute("href")).toBeNull();
  expect(await page.evaluate(() => typeof window.initOffenseBuilder)).toBe("undefined");
  expect(await cachedCoachToolCount()).toBe(0);

  expect(await page.evaluate(() => logoutAuth())).toBe(true);
  const overlay = page.locator("#authLoginOverlay");
  await overlay.locator("#authUsername").fill("coach");
  await overlay.locator("#authPassword").fill("password");
  await overlay.locator("#authLoginForm").evaluate((form) => form.requestSubmit());
  await expect(overlay).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
  expect(await coachStylesheet.evaluate((link) => Boolean(link.sheet))).toBe(true);
  expect(await page.evaluate(() => typeof window.initOffenseBuilder)).toBe("function");
  await expect.poll(cachedCoachToolCount).toBe(coachAssets.length);
});

test("player Playbook keeps deferred coach panels out of the page", async ({ page }) => {
  test.skip(!E2E_LOCAL, "Uses a synthetic player release on loopback.");
  const user = { username: "player", role: "player", teamId: "player-layout-team" };
  const play = { id: "player-layout-power", play: "Player Layout Power", formation: "Trips", type: "Run" };
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: {
    ok: true,
    release: {
      schema: "bcoffense.player-release/v1",
      release: { teamId: user.teamId, revision: "player-layout-r1" },
      playbook: [play],
      scripts: [],
      media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
    },
  } }));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toBeAttached();
  await page.evaluate(() => showTab("playbook"));

  const staffStylesheet = page.locator('link[data-staff-stylesheet="css/callsheet.css"]');
  expect(await staffStylesheet.getAttribute("href")).toBeNull();
  const visibleCoachPanels = page.locator(":is(#csDisplayPanel, #gpDrawerToggleBtn, #gpDrawer, #constraintPanel):visible");
  await expect(visibleCoachPanels).toHaveCount(0);
  const releasedPlay = page.locator("#playbook.panel.active").getByText(play.play)
    .filter({ visible: true }).first();
  await expect(releasedPlay).toBeVisible();
  await releasedPlay.scrollIntoViewIfNeeded();
  await expect(releasedPlay).toBeInViewport();
});

const HYDRATION_TABS = [
  {
    tab: "dashboard",
    assert: async (page) => {
      await expect(page.locator("#dashboard.panel.active")).toContainText("Hydration Opponent");
      await expect(page.locator("#dashCommandCenter")).not.toContainText("Restoring dashboard");
    },
  },
  {
    tab: "playbook",
    assert: async (page) => {
      await expect(page.locator("#playbook.panel.active")).toContainText("Hydration Buck");
      await expect(page.locator("#playbookTable tbody tr")).toHaveCount(3);
    },
  },
  {
    tab: "script",
    assert: async (page) => {
      await expect(page.locator("#script.panel.active")).toContainText("Hydration Practice");
      await expect(page.locator("#savedScriptsList")).toContainText("Hydration Practice");
      await expect(page.locator("#scriptPlays")).toContainText("Add plays from the library to start this period.");
      await expect(page.locator("#scriptPlays")).not.toContainText("Legacy Hydration Draft");
    },
  },
  {
    tab: "gameplan",
    assert: async (page) => {
      await expect(page.locator("#gameplan.panel.active")).toContainText("Hydration Buck");
      await expect(page.locator("#gameplan.panel.active")).toContainText("Hydration Opponent");
    },
  },
  {
    tab: "callsheet",
    assert: async (page) => {
      await expect(page.locator("#callsheet.panel.active")).toContainText("Hydration Buck");
      await expect(page.locator("#callsheet.panel.active")).toContainText("Hydration Stick");
    },
  },
];

test("legacy hydration stays local and a Game Plan edit enters team sync", async ({ page }) => {
  test.skip(!E2E_LOCAL, "The workspace and authenticated coach are loopback fixtures.");
  const teamId = "lazy-hydration-team";
  const revision = "a".repeat(64);
  const opponent = "Legacy Opponent";
  const playName = "Hydrated Power";
  const headHeaders = {
    ETag: '"' + revision + '"',
    "X-BC-Workspace-Release": "b".repeat(64),
    "X-BC-Workspace-Season": "null",
  };
  const publishes = [];
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true,
    user: { teamId, d1UserId: "fixture-coach", username: "coach", role: "coach" },
  } }));
  await page.route("**/workspace/revision", (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      publishes.push(request.postDataJSON());
      return route.fulfill({ status: 503, json: { error: "Fixture keeps the local journal pending for inspection." } });
    }
    // Return the full head on both browsers. WebKit cannot intercept a 304
    // in this fixture, and the test exercises local hydration and journal entry.
    return route.fulfill({ headers: headHeaders, json: {
      ok: true,
      revision,
      seasonId: null,
      workspace: {
        app: "BCOffense",
        version: 3,
        playbook: JSON.stringify([{ play: playName, formation: "Trips", type: "Run" }]),
        defensiveTendencies: JSON.stringify([{ name: opponent, plays: [] }]),
        gameWeek: JSON.stringify({ opponentName: opponent, opponentIndex: 0 }),
      },
    } });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => appStartup.getState().firstPaintReleased);
  await dismissFirstUse(page);
  const hydrated = await page.evaluate(async () => ({
    playbook: await storageManager.getPlaybook(),
    opponents: storageManager.get(STORAGE_KEYS.DEFENSIVE_TENDENCIES, []),
  }));
  expect(hydrated.playbook).toMatchObject([{ id: expect.any(String), mediaId: expect.any(String), play: playName }]);
  expect(hydrated.opponents).toMatchObject([{ id: expect.any(String), name: opponent, plays: [] }]);

  // Put the old records in storage after first paint so tab entry exercises
  // their lazy repairs even if another startup task has already rendered.
  await page.evaluate(({ opponent, playId }) => {
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, {
      [opponent]: {
        assignments: { Run: [{ playbookId: playId, play: "Old call", _gpFlags: { keep: true } }] },
        notes: { Run: "Keep the coach note." },
      },
    }, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.SCRIPT_DISPLAY_OPTIONS, {
      scriptShowWbNum: false,
    }, { skipCloudAutoPush: true });
  }, { opponent, playId: hydrated.playbook[0].id });

  await page.evaluate(() => showTab("gameplan"));
  await expect(page.locator("#gameplan.panel.active")).toContainText(playName);
  const gamePlan = await page.evaluate((name) =>
    storageManager.get(STORAGE_KEYS.GAME_PLAN_BOARDS, {})[name], opponent);
  expect(gamePlan).toMatchObject({
    assignments: {
      Pass: [],
      Run: [{ play: playName, mediaId: hydrated.playbook[0].mediaId, _gpFlags: { keep: true } }],
    },
    notes: { Run: "Keep the coach note." },
  });

  await page.evaluate(() => showTab("script"));
  await expect(page.locator("#script.panel.active")).toBeVisible();
  expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.SCRIPT_DISPLAY_OPTIONS))).toMatchObject({
    scriptShowWbNum: false,
    coachGridLibraryVersion: 2,
    previewRowsVersion: 2,
  });

  const readJournal = () => page.evaluate((team) => storageManager.getPendingWorkspaceSyncLedger(team), teamId);
  await page.evaluate(() => flushCloudAutoPush());
  expect(await readJournal()).toBeNull();
  expect(publishes).toHaveLength(0);

  await page.evaluate(() => {
    showTab("gameplan");
    void setGamePlanBoxTarget("Run");
  });
  const target = page.getByRole("dialog", { name: "Box Target" });
  await target.getByRole("textbox").fill("4");
  await target.getByRole("button", { name: "OK", exact: true }).click();
  await expect.poll(readJournal).toMatchObject({ teamId, baseRevision: revision, keys: ["gamePlanBoards"] });
  await page.evaluate(() => flushCloudAutoPush());
  expect(publishes).toHaveLength(1);
  expect(JSON.parse(publishes[0].gamePlanBoards)[opponent].targets.Run).toBe(4);
});

test.describe("Local first-load hydration", () => {
  test.skip(!E2E_LOCAL, "First-load hydration tests require the local E2E server.");

  test.beforeEach(async ({ page }) => {
    await installRuntimeErrorGuards(page);
    await login(page, { role: "admin" });
    await dismissFirstUse(page);
  });

  test("an empty import tab offers review or reload when another tab updates the shared revision", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/workspace-scope.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-sync.js" });
      const update = await page.evaluate(async () => {
        await _idbSetPlaybook([{ id: "shared", play: "Other tab play" }]);
        plays = [];
        script = [{ play: "Unsaved local edit" }];
        scriptDirty = true;
        setWorkspaceSurface("upload");
        // The loopback preview normally allows returning to an empty shell.
        document.getElementById("backToAppBtn").classList.add("hidden");
        document.querySelector(".toast")?.remove();
        window.reviewLocalSeasonWork = async () => { window.reviewRequested = true; };
        window.siblingRevision = "";
        document.addEventListener("workspace-sync-remote-update", (event) => {
          window.siblingRevision = event.detail.revision;
        });
        window.workspaceSync.announceTeamWorkspacePublished({ revision: "receiver-ready" });
        const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
        return {
          key: _localStorageKeyFor(STORAGE_KEYS.CLOUD_SYNC_SETTINGS),
          value: _lzsCompress(JSON.stringify({ ...settings, lastWorkspaceRevision: "sibling-revision" })),
        };
      });
      await sibling.evaluate(({ key, value }) => {
        localStorage.setItem(key, value);
        window.workspaceSync.announceTeamWorkspacePublished({ revision: "sibling-revision" });
      }, update);

      const notice = page.locator('.toast[data-persistent="true"]');
      await expect(notice).toContainText("This page may be out of date");
      await expect.poll(() => page.evaluate(() => window.siblingRevision)).toBe("sibling-revision");
      expect(await page.evaluate(() => storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {}).lastWorkspaceRevision)).toBe("sibling-revision");
      expect(await page.evaluate(() => ({ plays, script, scriptDirty, surface: document.body.dataset.workspaceSurface }))).toEqual({
        plays: [], script: [{ play: "Unsaved local edit" }], scriptDirty: true, surface: "upload",
      });

      await notice.getByRole("button", { name: "Review or reload" }).click();
      await page.getByRole("button", { name: "Reload page", exact: true }).click();
      await expect(page.getByText("Reloading can discard unsaved screen edits.")).toBeVisible();
      await expect(notice).toBeHidden();
      await page.getByRole("button", { name: "Keep page open" }).click();
      await expect(notice).toBeVisible();
      await notice.getByRole("button", { name: "Review or reload" }).click();
      await page.getByRole("button", { name: "Reload page", exact: true }).click();
      const dialog = page.waitForEvent("dialog").then(async (unload) => {
        expect(unload.type()).toBe("beforeunload");
        await unload.dismiss();
      });
      await page.getByRole("button", { name: "Reload", exact: true }).click();
      await dialog;
      await expect(notice).toBeVisible();
      await notice.getByRole("button", { name: "Review or reload" }).click();
      await page.getByRole("dialog", { name: "Workspace Changed in Another Tab" }).getByRole("button", { name: "Review local work" }).click();
      await expect.poll(() => page.evaluate(() => window.reviewRequested)).toBe(true);
      expect(await page.evaluate(async () => ({ script, scriptDirty, stored: await storageManager.getPlaybook() }))).toEqual({
        script: [{ play: "Unsaved local edit" }], scriptDirty: true, stored: [{ id: "shared", play: "Other tab play" }],
      });
    } finally {
      await page.evaluate(() => { scriptDirty = false; });
      await sibling.close();
    }
  });

  test("an existing persistent safety notice is not replaced by a cross-tab notice", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      const update = await page.evaluate(() => {
        plays = [];
        setWorkspaceSurface("upload");
        document.getElementById("backToAppBtn").classList.add("hidden");
        showToast("Existing safety notice", { persistent: true, type: "error" });
        window.seenSettingsChange = false;
        window.addEventListener("storage", (event) => {
          if (event.key === _localStorageKeyFor(STORAGE_KEYS.CLOUD_SYNC_SETTINGS)) window.seenSettingsChange = true;
        });
        return {
          key: _localStorageKeyFor(STORAGE_KEYS.CLOUD_SYNC_SETTINGS),
          value: _lzsCompress(JSON.stringify({ lastWorkspaceRevision: "other-revision" })),
        };
      });
      await sibling.evaluate(({ key, value }) => localStorage.setItem(key, value), update);
      await expect.poll(() => page.evaluate(() => window.seenSettingsChange)).toBe(true);
      await expect(page.locator('.toast[data-persistent="true"]')).toContainText("Existing safety notice");
      await page.locator('.toast[data-persistent="true"] .toast-dismiss').click();
      await expect(page.locator('.toast[data-persistent="true"]')).toContainText("This page may be out of date");
    } finally {
      await sibling.close();
    }
  });

  test("confirming reload opens the saved playbook from an empty import tab", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      const update = await page.evaluate(async () => {
        await _idbSetPlaybook([{ id: "shared", formation: "Trips", play: "Other tab play" }]);
        plays = [];
        setWorkspaceSurface("upload");
        document.getElementById("backToAppBtn").classList.add("hidden");
        document.querySelector(".toast")?.remove();
        const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
        return {
          key: _localStorageKeyFor(STORAGE_KEYS.CLOUD_SYNC_SETTINGS),
          value: _lzsCompress(JSON.stringify({ ...settings, lastWorkspaceRevision: "reload-revision" })),
        };
      });
      await sibling.evaluate(({ key, value }) => localStorage.setItem(key, value), update);
      await page.locator('.toast[data-persistent="true"]').getByRole("button", { name: "Review or reload" }).click();
      await page.getByRole("button", { name: "Reload page", exact: true }).click();
      const loaded = page.waitForEvent("load");
      await page.getByRole("button", { name: "Reload", exact: true }).click();
      await loaded;
      await expect.poll(() => page.evaluate(() => ({
        surface: document.body.dataset.workspaceSurface,
        calls: plays.map((play) => play.play),
      })), { timeout: 15_000 }).toEqual({ surface: "app", calls: ["Other tab play"] });
      await expect(page.locator("#mainApp")).toBeVisible();
    } finally {
      await sibling.close();
    }
  });

  test("saved-script readers avoid repairing or publishing during display", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await window.loadQuizSuite();
      const fixture = [
        {
          id: 101,
          name: "Legacy practice",
          date: "2026-09-01",
          updatedAt: "2026-09-02T00:00:00.000Z",
          playerVisible: false,
          plays: [],
        },
        {
          id: 100,
          name: "Legacy practice",
          date: "2026-09-01",
          updatedAt: "2026-09-01T00:00:00.000Z",
          playerVisible: true,
          plays: [],
        },
      ];
      storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, fixture);
      const originalSet = storageManager.set;
      const originalGetSavedScripts = window.getSavedScripts;
      const originalSetTimeout = window.setTimeout;
      const originalClearTimeout = window.clearTimeout;
      const scriptNameInput = document.getElementById("scriptName");
      const scriptDateInput = document.getElementById("scriptDate");
      const originalScriptName = scriptNameInput?.value || "";
      const originalScriptDate = scriptDateInput?.value || "";
      const savedScriptWrites = [];
      const readOptions = [];
      const publishStatusTimers = [];
      storageManager.set = function (key, value) {
        if (key === STORAGE_KEYS.SAVED_SCRIPTS) savedScriptWrites.push(value);
        return originalSet.call(this, key, value);
      };
      window.getSavedScripts = (options) => {
        readOptions.push(options);
        return originalGetSavedScripts(options);
      };
      window.setTimeout = function (callback, delay, ...args) {
        const timer = originalSetTimeout.call(this, callback, delay, ...args);
        if (
          typeof callback === "function" &&
          String(callback).includes("recordPlayerPublishStatus")
        ) {
          publishStatusTimers.push(timer);
        }
        return timer;
      };
      try {
        if (scriptNameInput) scriptNameInput.value = fixture[0].name;
        if (scriptDateInput) scriptDateInput.value = fixture[0].date;
        renderAdminDiagnosticsTile();
        _dashBuildActivityFeed({});
        _dashBuildActionQueue(
          { scriptCount: 0, wristbandCount: 0, callSheetCount: 0 },
          {},
        );
        loadSavedScriptsList();
        openSavedScriptsArchive();
        openScriptLoadView();
        getPlayUsageIndex();
        _getPlayerQuizScriptOptions();
        _getPlayerQuizSelectedScriptRecord();
        getPlayerQuizSourceAvailability("script", "101");
        _getCoachQuizScriptSources();
        _getScriptPacketRecords();
        _findMobileCoachCurrentSavedScript();
        const dashboardWriteCount = savedScriptWrites.length;
        const dashboardPublishStatusTimerCount = publishStatusTimers.length;
        const repaired = originalGetSavedScripts();
        return {
          savedScriptWrites,
          readOptions,
          dashboardWriteCount,
          dashboardPublishStatusTimerCount,
          defaultRepairWriteCount:
            savedScriptWrites.length - dashboardWriteCount,
          defaultPublishStatusTimerCount:
            publishStatusTimers.length - dashboardPublishStatusTimerCount,
          repaired,
          fixture,
          stored: storageManager.get(STORAGE_KEYS.SAVED_SCRIPTS, []),
        };
      } finally {
        closeSavedScriptsArchive();
        publishStatusTimers.forEach((timer) =>
          originalClearTimeout.call(window, timer),
        );
        storageManager.set = originalSet;
        window.getSavedScripts = originalGetSavedScripts;
        window.setTimeout = originalSetTimeout;
        if (scriptNameInput) scriptNameInput.value = originalScriptName;
        if (scriptDateInput) scriptDateInput.value = originalScriptDate;
      }
    });

    expect(result.dashboardWriteCount).toBe(0);
    expect(result.readOptions.length).toBeGreaterThan(3);
    expect(result.readOptions.every((options) => options?.repair === false)).toBe(true);
    expect(result.dashboardPublishStatusTimerCount).toBe(0);
    expect(result.defaultRepairWriteCount).toBe(1);
    expect(result.defaultPublishStatusTimerCount).toBe(1);
    expect(result.stored).toEqual(result.repaired);
    expect(result.stored).not.toEqual(result.fixture);
  });

  test("failed startup diagram-key scan is retained as a failed startup task", async ({ page }) => {
    await page.waitForFunction(() => {
      const state = appStartup.getState();
      return state.firstPaintReleased &&
        !state.running &&
        !state.queued.includes("play-image-key-scan");
    });
    const failedTaskCount = await page.evaluate(() => appStartup.getState().failed.length);
    await page.evaluate(() => {
      window.originalStartupLoadPlayImageKeys = window.playImages.loadKeys;
      window.playImages.loadKeys = () =>
        Promise.reject(new Error("startup image key scan test failure"));
      initAllModules();
    });

    try {
      await page.waitForFunction((previousFailureCount) =>
        appStartup.getState().failed
          .slice(previousFailureCount)
          .some((task) =>
            task.name === "play-image-key-scan" &&
            task.message === "startup image key scan test failure",
          ),
      failedTaskCount);
      const failures = await page.evaluate(() =>
        appStartup.getState().failed.filter((task) =>
          task.name === "play-image-key-scan" &&
          task.message === "startup image key scan test failure",
        ),
      );
      const failure = failures[failures.length - 1];
      expect(failure).toMatchObject({
        name: "play-image-key-scan",
        message: "startup image key scan test failure",
      });
    } finally {
      await page.evaluate(() => {
        window.playImages.loadKeys = window.originalStartupLoadPlayImageKeys;
        delete window.originalStartupLoadPlayImageKeys;
      });
    }
  });

  for (const target of HYDRATION_TABS) {
    test(`${target.tab} renders seeded data on first load`, async ({ page }) => {
      await seedHydrationFixture(page, target.tab);
      // Finish the previous document's optional script preloads so the
      // runtime guards below measure the document opened by this reload.
      await page.evaluate(() => window.loadQuizSuite());
      await resetRuntimeErrorGuards(page);
      // The outgoing Dashboard can still be fetching its summary and icons
      // when this intentional reload tears down the document.
      // The compact phone header moves Search into More actions.
      const headerIcon = page.locator("#commandPaletteBtn:visible use, #headerOverflowToggle:visible use").first();
      const iconPath = new URL(await headerIcon.getAttribute("href"), page.url()).pathname;
      await reloadWithExpectedAbort(page, ["/api/questions?summary=1", iconPath], {
        waitUntil: "domcontentloaded",
      });
      await waitForHydratedTab(page, target.tab);
      await target.assert(page);
      await expect.poll(() => headerIcon.evaluate((icon) => icon.getBBox().width)).toBeGreaterThan(0);
      await assertRuntimeClean(page, {
        maxMainFrameNavigations: 1,
        // WebKit reports this Chromium viewport extension as a console error.
        ignorePatterns: [/^console Viewport argument key "interactive-widget" not recognized and ignored\.$/],
      });
    });
  }

  test("conflicting season identities stop hydration and preserve the saved playbook", async ({ page }) => {
    const fixture = [
      { id: "season-play-test", mediaId: "season-play-test", seasonMediaIsolated: true, formation: "Trips", play: "Power" },
      { id: "legacy", mediaId: "season-play-test", formation: "Ace", play: "Counter" },
    ];
    await page.evaluate(async (data) => {
      await storageManager.setPlaybook(data);
    }, fixture);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".toast-error").filter({ hasText: "Conflicting season play identities" })).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual(fixture);
  });

  for (const path of ["startup", "reload"]) {
    test(`${path} normalization cannot overwrite a newer playbook`, async ({ page }) => {
      const sibling = await page.context().newPage();
      try {
        await sibling.goto("/offline.html");
        await sibling.addScriptTag({ url: "/js/utils.js" });
        await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
        await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
        await sibling.addScriptTag({ url: "/js/storage.js" });
        await page.evaluate(async (mode) => {
          const legacy = [{ formation: "Trips", play: "Before" }];
          await storageManager.setPlaybook(legacy);
          const original = storageManager.setPlaybook;
          storageManager.setPlaybook = (data, options) => new Promise((resolve, reject) => {
            window.resumeNormalization = () => original.call(storageManager, data, options).then(resolve, reject);
          });
          window.normalizationResult = (mode === "startup"
            ? restoreStoredPlaybookSession(legacy)
            : reloadAppFromStorage()).then(() => "success", (error) => error.code || error.message);
        }, path);
        await page.waitForFunction(() => typeof window.resumeNormalization === "function");
        const newer = [{ id: "newer", formation: "Ace", play: "Other tab" }];
        expect(await sibling.evaluate((value) => storageManager.setPlaybook(value), newer)).toBe(true);
        const result = await page.evaluate(async () => {
          window.resumeNormalization();
          return {
            outcome: await window.normalizationResult,
            stored: await storageManager.getPlaybook(),
          };
        });
        expect(result).toEqual({ outcome: "BC_PLAYBOOK_WRITE_CONFLICT", stored: newer });
      } finally {
        await sibling.close();
      }
    });
  }

  test("normalization waits for a successful save and preserves concurrent local edits", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const legacy = [{ formation: "Trips", play: "Before" }];
      await storageManager.setPlaybook(legacy);
      plays = [{ id: "working", play: "Local work" }];
      const original = storageManager.setPlaybook;
      storageManager.setPlaybook = async (data, options) => {
        const saved = await original.call(storageManager, data, options);
        plays[0].play = "Concurrent local work";
        return saved;
      };
      const outcome = await reloadAppFromStorage().then(() => "success", (error) => error.code || error.message);
      return { outcome, local: plays[0].play, stored: await storageManager.getPlaybook() };
    });
    expect(result.outcome).toBe("BC_PLAYBOOK_HYDRATION_CONFLICT");
    expect(result.local).toBe("Concurrent local work");
    expect(result.stored[0].id).toBeTruthy();
    expect(result.stored[0].play).toBe("Before");
  });

  test("reload notices local work changed while the playbook was being read", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await storageManager.setPlaybook([{ play: "Stored" }]);
      plays = [{ id: "working", play: "Local work" }];
      const read = storageManager.getPlaybook;
      storageManager.getPlaybook = async (...args) => {
        const data = await read.apply(storageManager, args);
        plays[0].play = "Concurrent local work";
        return data;
      };
      const outcome = await reloadAppFromStorage().then(() => "success", (error) => error.code || error.message);
      return { outcome, local: plays[0].play, stored: await read.call(storageManager) };
    });
    expect(result).toEqual({ outcome: "BC_PLAYBOOK_HYDRATION_CONFLICT", local: "Concurrent local work", stored: [{ play: "Stored" }] });
  });

  test("reload does not hydrate when normalization cannot be saved", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await storageManager.setPlaybook([{ play: "Stored" }]);
      plays = [{ id: "working", play: "Local work" }];
      storageManager.setPlaybook = async () => false;
      const outcome = await reloadAppFromStorage().then(() => "success", (error) => error.message);
      return { outcome, local: plays[0].play, stored: await storageManager.getPlaybook() };
    });
    expect(result).toEqual({ outcome: "The normalized playbook could not be saved.", local: "Local work", stored: [{ play: "Stored" }] });
  });

  test("player hydration saves normalized IDs only to the scoped release", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const coach = [{ id: "coach", play: "Coach only" }];
      await _idbSetPlaybook(coach);
      getCurrentAuthUser = () => ({ role: "player", teamId: "test-team", username: "test-player" });
      const state = { schema: "bcoffense.player-release/v1", teamId: "test-team", revision: "r1", releaseKey: "test-team:r1" };
      storageManager.set(STORAGE_KEYS.PLAYER_RELEASE_STATE, state);
      await _idbSetPlayerReleasePlaybook(state.releaseKey, { teamId: state.teamId, revision: state.revision, playbook: [{ play: "Player" }] });
      await reloadAppFromStorage();
      return { coach: await _idbGetPlaybook(), player: await _idbGetPlayerReleasePlaybook(state.releaseKey), local: plays };
    });
    expect(result.coach).toEqual([{ id: "coach", play: "Coach only" }]);
    expect(result.player[0].id).toBeTruthy();
    expect(result.local).toEqual(result.player);
  });

  test("player hydration rejects a release pointer change during its read", async ({ page }) => {
    const result = await page.evaluate(async () => {
      getCurrentAuthUser = () => ({ role: "player", teamId: "test-team", username: "test-player" });
      const state = { schema: "bcoffense.player-release/v1", teamId: "test-team", revision: "r1", releaseKey: "test-team:r1" };
      storageManager.set(STORAGE_KEYS.PLAYER_RELEASE_STATE, state);
      await _idbSetPlayerReleasePlaybook(state.releaseKey, { playbook: [{ play: "Old release" }] });
      const read = storageManager.getPlaybook;
      storageManager.getPlaybook = async (...args) => {
        const data = await read.apply(storageManager, args);
        storageManager.set(STORAGE_KEYS.PLAYER_RELEASE_STATE, { ...state, revision: "r2", releaseKey: "test-team:r2" });
        return data;
      };
      const outcome = await reloadAppFromStorage().then(() => "success", (error) => error.code || error.message);
      return { outcome, original: await _idbGetPlayerReleasePlaybook(state.releaseKey) };
    });
    expect(result).toEqual({ outcome: "BC_PLAYBOOK_HYDRATION_CONFLICT", original: [{ play: "Old release" }] });
  });

  test("player release normalization compares the stored revision before writing", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const key = "test-team:test-revision";
      const original = { teamId: "test-team", revision: "test-revision", playbook: [{ play: "Before" }], marker: "keep" };
      const newer = { ...original, playbook: [{ play: "Newer" }] };
      await _idbSetPlayerReleasePlaybook(key, original);
      await _idbSetPlayerReleasePlaybook(key, newer);
      const conflict = await _idbNormalizePlayerReleasePlaybook(key, [{ id: "assigned", play: "Before" }], JSON.stringify(original.playbook))
        .then(() => "", (error) => error.code);
      const afterConflict = await _idbGetPlayerReleasePlaybook(key);
      await _idbNormalizePlayerReleasePlaybook(key, [{ id: "assigned", play: "Newer" }], JSON.stringify(newer.playbook));
      const db = await _openPlayerReleaseDB();
      const record = await new Promise((resolve, reject) => {
        const request = db.transaction(_PLAYER_RELEASE_STORE, "readonly").objectStore(_PLAYER_RELEASE_STORE).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return { conflict, afterConflict, record };
    });
    expect(result.conflict).toBe("BC_PLAYBOOK_WRITE_CONFLICT");
    expect(result.afterConflict).toEqual([{ play: "Newer" }]);
    expect(result.record).toEqual({ teamId: "test-team", revision: "test-revision", playbook: [{ id: "assigned", play: "Newer" }], marker: "keep" });
  });

  test("legacy migration cannot overwrite a playbook saved by another tab", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(async () => {
        await _idbClearPlaybook();
        localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "legacy" }]));
        window.originalPlaybookRead = window._idbGetPlaybook;
        window._idbGetPlaybook = async () => {
          const value = await window.originalPlaybookRead();
          window.readFinished = true;
          await new Promise((resolve) => { window.resumeRead = resolve; });
          return value;
        };
        window.migrationResult = storageManager.getPlaybook({ requireReliableRead: true });
      });
      await page.waitForFunction(() => window.readFinished === true);
      expect(await sibling.evaluate(() => storageManager.setPlaybook([{ id: "newer" }]))).toBe(true);
      const result = await page.evaluate(async () => {
        window.resumeRead();
        const data = await window.migrationResult;
        window._idbGetPlaybook = window.originalPlaybookRead;
        return {
          data,
          stored: await _idbGetPlaybook(),
          legacy: JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAYBOOK)),
        };
      });
      expect(result).toEqual({
        data: [{ id: "newer" }],
        stored: [{ id: "newer" }],
        legacy: [{ id: "legacy" }],
      });
    } finally {
      await sibling.close();
    }
  });

  test("migration keeps a legacy copy changed before its transaction settles", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await _idbClearPlaybook();
      localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "old" }]));
      const original = window._idbMigrateLegacyPlaybook;
      window._idbMigrateLegacyPlaybook = async (data) => {
        const migrated = await original(data);
        localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "later" }]));
        return migrated;
      };
      try {
        return {
          data: await storageManager.getPlaybook({ requireReliableRead: true }),
          legacy: JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAYBOOK)),
        };
      } finally {
        window._idbMigrateLegacyPlaybook = original;
      }
    });
    expect(result).toEqual({ data: [{ id: "old" }], legacy: [{ id: "later" }] });
  });

  test("migration keeps its legacy copy when another tab saves after migration", async ({ page }) => {
    const sibling = await page.context().newPage();
    try {
      await sibling.goto("/offline.html");
      await sibling.addScriptTag({ url: "/js/utils.js" });
      await sibling.addScriptTag({ url: "/js/workspace-tab-coordinator.js" });
      await sibling.addScriptTag({ url: "/js/workspace-recovery-ledger.js" });
      await sibling.addScriptTag({ url: "/js/storage.js" });
      await page.evaluate(async () => {
        await _idbClearPlaybook();
        localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "legacy" }]));
        window.originalMigration = window._idbMigrateLegacyPlaybook;
        window._idbMigrateLegacyPlaybook = async (data) => {
          const result = await window.originalMigration(data);
          window.migrationCommitted = true;
          await new Promise((resolve) => { window.resumeMigration = resolve; });
          return result;
        };
        window.migrationResult = storageManager.getPlaybook({ requireReliableRead: true });
      });
      await page.waitForFunction(() => window.migrationCommitted === true);
      expect(await sibling.evaluate(() => storageManager.setPlaybook([{ id: "newer" }]))).toBe(true);
      const result = await page.evaluate(async () => {
        window.resumeMigration();
        try {
          return {
            data: await window.migrationResult,
            stored: await _idbGetPlaybook(),
            legacy: JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAYBOOK)),
          };
        } finally {
          window._idbMigrateLegacyPlaybook = window.originalMigration;
        }
      });
      expect(result).toEqual({
        data: [{ id: "newer" }],
        stored: [{ id: "newer" }],
        legacy: [{ id: "legacy" }],
      });
    } finally {
      await sibling.close();
    }
  });

  test("migration preserves the legacy copy if the committed value cannot be verified", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await _idbClearPlaybook();
      localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "legacy" }]));
      const original = window._idbGetPlaybook;
      let reads = 0;
      window._idbGetPlaybook = async () => {
        reads += 1;
        if (reads === 2) throw new Error("readback unavailable");
        return original();
      };
      try {
        const message = await storageManager.getPlaybook({ requireReliableRead: true })
          .then(() => "", (error) => error.message);
        return {
          message,
          stored: await original(),
          legacy: JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAYBOOK)),
        };
      } finally {
        window._idbGetPlaybook = original;
      }
    });
    expect(result).toEqual({
      message: "readback unavailable",
      stored: [{ id: "legacy" }],
      legacy: [{ id: "legacy" }],
    });
  });

  test("migration does not replace an invalid IndexedDB record", async ({ page }) => {
    const result = await page.evaluate(async () => {
      await _idbSetPlaybook(null);
      localStorage.setItem(STORAGE_KEYS.PLAYBOOK, JSON.stringify([{ id: "legacy" }]));
      const message = await storageManager.getPlaybook({ requireReliableRead: true })
        .then(() => "", (error) => error.message);
      return {
        message,
        stored: await _idbGetPlaybook(),
        legacy: JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAYBOOK)),
      };
    });
    expect(result.message).toMatch(/stored playbook is invalid/i);
    expect(result.stored).toBeNull();
    expect(result.legacy).toEqual([{ id: "legacy" }]);
  });
});

async function waitForHydratedTab(page, tabName) {
  await expect(page.locator("#" + tabName + ".panel.active")).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(
      () =>
        page.evaluate((targetTab) => ({
          role: document.body?.dataset.authRole || "",
          activeTab: document.body?.dataset.activeTab || "",
          mainHidden: document.getElementById("mainApp")?.classList.contains("hidden") ?? true,
          panelActive: document.getElementById(targetTab)?.classList.contains("active") ?? false,
        }), tabName),
      { timeout: 15_000 },
    )
    .toMatchObject({
      role: "admin",
      activeTab: tabName,
      mainHidden: false,
      panelActive: true,
    });
}

async function seedHydrationFixture(page, lastTab) {
  await page.evaluate(async (targetTab) => {
    const authSession = storageManager.get(STORAGE_KEYS.AUTH_SESSION, null);
    await storageManager.clearAll(false);
    if (authSession) storageManager.set(STORAGE_KEYS.AUTH_SESSION, authSession);

    const playsFixture = [
      makeHydrationPlay("hydration-play-1", "Run", "11", "Trips Rt", "Hydration Buck", "Buck", "1", "Medium"),
      makeHydrationPlay("hydration-play-2", "Pass", "10", "Doubles Lt", "Hydration Stick", "Stick", "3", "Long"),
      makeHydrationPlay("hydration-play-3", "Screen", "11", "Bunch Rt", "Hydration Bubble", "Bubble", "2", "Short"),
    ];
    if (typeof ensurePlaybookPlayIds === "function") ensurePlaybookPlayIds(playsFixture);
    await storageManager.setPlaybook(playsFixture);

    const copied = playsFixture.map((play, index) =>
      typeof copyPlayWithSourceIdentity === "function"
        ? copyPlayWithSourceIdentity(play, { id: `hydration-copy-${index + 1}`, hash: index % 2 ? "R" : "L" })
        : { ...play, id: `hydration-copy-${index + 1}`, playbookId: play.id, sourcePlayId: play.id },
    );

    storageManager.set(STORAGE_KEYS.SCRIPT_DRAFT, {
      name: "Legacy Hydration Draft",
      date: "2026-07-08",
      plays: [
        { isSeparator: true, id: "hydration-period-1", label: "Team", minutes: 10 },
        { ...copied[0], id: "legacy-hydration-draft-play", play: "Legacy Hydration Draft" },
      ],
      savedAt: new Date().toISOString(),
    });
    storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
      id: "hydration-saved-script",
      name: "Hydration Practice",
      date: "2026-07-08",
      plays: copied,
      playerVisible: true,
    }]);
    storageManager.set(STORAGE_KEYS.CALL_SHEET_SETTINGS, {
      orientation: "landscape",
      currentPage: "front",
    });
    storageManager.set(STORAGE_KEYS.CALL_SHEET, {
      "must-haves": {
        left: [copied[0]],
        right: [copied[1]],
      },
    });

    const board = typeof _gpCreateEmptyBoard === "function"
      ? _gpCreateEmptyBoard()
      : { assignments: { __holding: [] } };
    board.sheetTitle = "Hydration Opponent";
    board.assignments = {
      ...(board.assignments || {}),
      __holding: [],
      Run: [copied[0]],
      Pass: [copied[1]],
      Screen: [copied[2]],
    };
    storageManager.set(STORAGE_KEYS.GAME_WEEK, {
      opponentName: "Hydration Opponent",
      opponentIndex: null,
      opponentId: null,
      weekLabel: "Hydration Week",
      notes: "Hydration notes",
      lastModified: {},
      artifactVersions: {},
      lastTabs: {},
    });
    storageManager.set(STORAGE_KEYS.GAME_PLAN_BOARDS, {
      "Hydration Opponent": board,
    });
    storageManager.set(STORAGE_KEYS.GAME_PLAN_TAGS, {
      "Hydration Opponent": copied.map((play) =>
        typeof getPlayIdentityKey === "function"
          ? getPlayIdentityKey(play, "gameplan", { trim: false })
          : [play.type, play.personnel, play.formation, play.play, play.preferredDown, play.preferredDistance].join("|"),
      ),
    });
    storageManager.set(STORAGE_KEYS.FIRST_USE_DISMISSED, true);
    storageManager.set(STORAGE_KEYS.LAST_ACTIVE_TAB, targetTab);

    function makeHydrationPlay(id, type, personnel, formation, play, basePlay, down, distance) {
      return {
        id,
        type,
        personnel,
        formation,
        play,
        basePlay,
        tempo: "Fast",
        preferredDown: down,
        preferredDistance: distance,
        preferredFieldPosition: "Green",
        preferredSituation: "",
        keyPlayerName1: "Lucas",
        respQ: "Know the first rule.",
        playerNotes: "Study the landmark.",
      };
    }
  }, lastTab);
}
