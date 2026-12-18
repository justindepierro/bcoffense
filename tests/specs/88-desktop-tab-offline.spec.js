const { createServer, request } = require("node:http");
const { test, expect } = require("@playwright/test");
const { assertNoHorizontalOverflow } = require("./helpers");

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires a disposable loopback workspace.");

const play = { id: "tab-offline-power", mediaId: "play:tab-offline-power", formation: "Trips", play: "Audit Power", type: "Run" };
const scriptName = "Offline Audit Practice";
const editPlay = (page) => page.getByRole("dialog", { name: "Edit Play", exact: true });
const playRows = (page) => page.locator("#playbookTable tbody");

test.beforeEach(async ({ baseURL }, testInfo) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Desktop browsers only.");
  expect(new URL(baseURL).hostname).toBe("127.0.0.1");
});

async function loginStaff(context, origin) {
  const response = await context.request.post(`${origin}/auth/login`, {
    data: { username: "admin", password: "local-test" },
  });
  expect(response.ok()).toBe(true);
}

async function openStaffApp(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  expect(response?.status()).toBe(200);
  await expect(page.locator('body.app-ready[data-auth-role="admin"]')).toBeAttached();
  await expect(page.locator("#authLoginOverlay")).toHaveCount(0);
}

async function seedPlaybook(page, { withScript = false } = {}) {
  await page.evaluate(async ({ play, scriptName, withScript }) => {
    const options = { skipCloudAutoPush: true };
    storageManager.set(STORAGE_KEYS.FIRST_USE_DISMISSED, true, options);
    if (!(await storageManager.setPlaybook([play], options))) throw new Error("Could not store the audit play.");
    if (withScript) storageManager.set(STORAGE_KEYS.SAVED_SCRIPTS, [{
      id: "tab-offline-practice",
      name: scriptName,
      date: "2026-12-10",
      plays: [{ ...play, reps: 2 }],
    }], options);
    await reloadAppFromStorage({ targetTab: "playbook" });
    setWorkspaceSurface("app", { initModules: true });
    showTab("playbook");
  }, { play, scriptName, withScript });
  await expect(playRows(page)).toContainText(play.play);
}

async function openPlay(page, name = play.play) {
  await page.getByRole("button", { name: `Edit ${name}`, exact: true }).click();
  await expect(editPlay(page).locator("#pe-play")).toHaveValue(name);
}

test.describe("Staff tabs and guarded writes", () => {
  test.use({ serviceWorkers: "block" });

  test("A second staff tab preserves its stale editor, reviews the change, and saves after reloading", async ({ context, page, baseURL }, testInfo) => {
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
    await loginStaff(context, baseURL);
    await openStaffApp(page, baseURL);
    await seedPlaybook(page);
    const second = await context.newPage();
    await openStaffApp(second, `${baseURL}/index.html`);
    await second.locator("#tab-playbook").click();
    await expect(playRows(second)).toContainText(play.play);
    await openPlay(second);
    await editPlay(second).locator("#pe-play").fill("Second Tab Draft");
    await openPlay(page);
    await editPlay(page).locator("#pe-play").fill("First Tab Save");
    await editPlay(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(editPlay(page)).toBeHidden();
    await expect(playRows(page)).toContainText("First Tab Save");

    const secondDraft = editPlay(second).locator("#pe-play");
    await editPlay(second).getByRole("button", { name: "Save", exact: true }).click();
    await expect(second.locator(".toast-error")).toContainText("The playbook changed while this editor was open");
    await expect(secondDraft).toHaveValue("Second Tab Draft");
    expect(await second.evaluate(async () => (await storageManager.getPlaybook()).map(({ play }) => play))).toEqual(["First Tab Save"]);
    await second.screenshot({ path: testInfo.outputPath("cross-tab-save-blocked.png"), animations: "disabled", scale: "css" });

    const reloadOutcome = Promise.race([
      second.waitForEvent("dialog").then(async (dialog) => {
        await dialog.dismiss();
        return dialog.type();
      }),
      second.waitForEvent("framenavigated").then(() => "navigated"),
    ]);
    await second.evaluate(() => { setTimeout(() => window.location.reload(), 0); });
    expect(await reloadOutcome).toBe("beforeunload");
    await expect(secondDraft).toHaveValue("Second Tab Draft");

    await editPlay(second).getByRole("button", { name: "Cancel", exact: true }).click();
    const discard = second.getByRole("dialog", { name: "Discard Play Changes" });
    await expect(discard.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await second.keyboard.press("Escape");
    await expect(discard).toBeHidden();
    await expect(secondDraft).toHaveValue("Second Tab Draft");
    await editPlay(second).getByRole("button", { name: "Cancel", exact: true }).click();
    await discard.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(editPlay(second)).toBeHidden();
    await page.close();

    await second.reload({ waitUntil: "domcontentloaded" });
    await expect(second.locator('body.app-ready[data-auth-role="admin"]')).toBeAttached();
    await expect(playRows(second)).toContainText("First Tab Save");
    await openPlay(second, "First Tab Save");
    await editPlay(second).locator("#pe-play").fill("Second Tab Save");
    await editPlay(second).getByRole("button", { name: "Save", exact: true }).click();
    await expect(editPlay(second)).toBeHidden();
    await expect(playRows(second)).toContainText("Second Tab Save");
    expect(await second.evaluate(async () => (await storageManager.getPlaybook()).map(({ play }) => play))).toEqual(["Second Tab Save"]);
  });
});

test("The real service worker reopens the saved staff Playbook and Script offline", async ({ context, baseURL }, testInfo) => {
  let unavailable = false;
  const offlineRequests = [];
  const proxy = createServer((incoming, outgoing) => {
    if (unavailable) {
      offlineRequests.push(incoming.url);
      incoming.socket.destroy();
      return;
    }
    const upstream = request(`${baseURL}${incoming.url}`, { method: incoming.method, headers: incoming.headers }, (response) => {
      // Keep third-party resources out of the disposable origin, including
      // requests made by the worker outside Playwright's page routing.
      outgoing.writeHead(response.statusCode, {
        ...response.headers,
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:",
      });
      response.pipe(outgoing);
    });
    upstream.on("error", () => outgoing.destroy());
    incoming.pipe(upstream);
  });
  await new Promise((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", resolve);
  });

  try {
    const origin = `http://127.0.0.1:${proxy.address().port}`;
    await loginStaff(context, origin);
    const first = await context.newPage();
    await openStaffApp(first, origin);
    await seedPlaybook(first, { withScript: true });
    await expect.poll(() => first.evaluate(async () => {
      const cachesReady = await Promise.all(["/", "/index.html", "/js/offensebuilder.js", "/css/offense-builder.css", "/js/play-presentation.js", "/css/play-presentation.css"].map(async (path) =>
        (await caches.match(path, { ignoreSearch: true }))?.ok === true,
      ));
      return cachesReady.every(Boolean);
    })).toBe(true);
    await first.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => first.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await expect(first.locator('body.app-ready[data-auth-role="admin"]')).toBeAttached();
    await first.close();
    unavailable = true;

    for (const entry of ["/", "/index.html"]) {
      const reopened = await context.newPage();
      const requestStart = offlineRequests.length;
      await openStaffApp(reopened, `${origin}${entry}`);
      expect(await reopened.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(`${origin}/sw.js`);
      expect(await reopened.evaluate(async () => Boolean(await caches.match("/auth/me", { ignoreSearch: true })))).toBe(false);
      const reopenRequests = offlineRequests.slice(requestStart).map((path) => path.split("?")[0]);
      expect(reopenRequests).toEqual(expect.arrayContaining([entry, "/auth/me"]));
      await expect(playRows(reopened)).toContainText(play.play);
      await reopened.getByTestId("tab-script").click();
      await reopened.getByRole("group", { name: "Primary script actions" }).getByRole("button", { name: "Actions" }).click();
      const actions = reopened.getByRole("dialog").filter({ has: reopened.getByRole("button", { name: "Load", exact: true }) });
      await actions.getByRole("button", { name: "Load", exact: true }).click();
      await reopened.getByRole("button", { name: new RegExp(`^${scriptName}`) }).click();
      await expect(reopened.locator("#scriptName")).toHaveValue(scriptName);
      await expect(reopened.getByTestId("script-plays")).toContainText(play.play);
      await assertNoHorizontalOverflow(reopened);
      if (entry === "/index.html") await reopened.screenshot({ path: testInfo.outputPath("staff-script-reopened-offline.png"), animations: "disabled", scale: "css" });
      await reopened.getByTestId("tab-playbook").click();
      await expect(playRows(reopened)).toContainText(play.play);
      await reopened.close();
    }
  } finally {
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
  }
});
