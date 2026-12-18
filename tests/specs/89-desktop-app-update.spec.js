const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { createServer, request } = require("node:http");
const { join } = require("node:path");
const { dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "allow", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Requires an isolated loopback service worker.");

const scriptTitle = (page) => page.getByRole("textbox", { name: "Practice Title" });
const panel = (page) => page.getByRole("tabpanel", { name: "Practice Script Builder" });
const notice = (page) => page.locator(".toast").filter({ hasText: /app update|App updated|reload the app/i });
const shellVersion = (page) => page.locator('meta[name="audit-shell-version"]');
const play = { id: "app-update-counter", mediaId: "play:app-update-counter", play: "Update Audit Counter", type: "Run", formation: "Trips" };

async function serveReleases(baseURL) {
  const shell = readFileSync(join(__dirname, "../../index.html"), "utf8");
  const worker = readFileSync(join(__dirname, "../../sw.js"), "utf8");
  const originalVersion = Number(worker.match(/const CACHE_NAME = "bcoffense-v(\d+)";/)[1]);
  let version = originalVersion;
  const server = createServer((req, res) => {
    const url = new URL(req.url, baseURL);
    if (url.pathname === "/sw.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" });
      res.end(worker.replace(`bcoffense-v${originalVersion}`, `bcoffense-v${version}`));
      return;
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(shell.replace("</head>", `<meta name="audit-shell-version" content="${version}"></head>`)
        .replaceAll(`?v=${originalVersion}`, `?v=${version}`));
      return;
    }
    const upstream = request(url, { method: req.method, headers: req.headers }, (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    originalVersion,
    publishNext() { version += 1; return version; },
    close() {
      return new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}

async function openControlledPractice(context, page, origin) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  const response = await context.request.post(`${origin}/auth/login`, { data: { username: "coach", password: "local-test" } });
  expect(response.ok()).toBe(true);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.evaluate((call) => storageManager.setPlaybook([call], { skipCloudAutoPush: true }), play);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await dismissFirstUse(page);
  await goToTab(page, "script");
  if (!await panel(page).locator("#scriptPlayRail").isVisible()) await page.locator("#scriptPlayRailToggle").click();
  const row = panel(page).locator("#availablePlays .script-library-row").filter({ hasText: play.play });
  await row.getByRole("checkbox").check();
  await panel(page).locator("#addSelectedBtn").click();
  await expect(panel(page).locator("#scriptPlays")).toContainText(play.play);
}

async function checkForChangedWorker(page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
  });
}

async function assertWorkerWaiting(page) {
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration.waiting?.state;
  })).toBe("installed");
}

function savedCalls(page, name) {
  return page.evaluate((expected) => getSavedScripts().find((saved) => saved.name === expected)?.plays
    .filter((entry) => !entry.isSeparator).map(({ play, mediaId }) => ({ play, mediaId })), name);
}

async function savePractice(page, name) {
  await panel(page).locator('.script-header-panel button[data-action="saveScript"]').filter({ visible: true }).click();
  await expect.poll(() => savedCalls(page, name)).toEqual([{ play: play.play, mediaId: play.mediaId }]);
  await expect.poll(() => page.evaluate(() => scriptDirty)).toBe(false);
}

test("a real waiting app update stays available until the unsaved practice is saved", async ({ context, page, baseURL }, testInfo) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Desktop audit coverage.");
  const fixture = await serveReleases(baseURL);
  try {
    await openControlledPractice(context, page, fixture.origin);
    const name = "Unsaved update audit practice";
    await scriptTitle(page).fill(name);
    await expect.poll(() => page.evaluate(() => scriptDirty)).toBe(true);
    await page.clock.install();
    const nextVersion = fixture.publishNext();
    await checkForChangedWorker(page);
    await assertWorkerWaiting(page);
    const update = notice(page).getByRole("button", { name: "Update", exact: true });
    await expect(update).toBeVisible();
    // The previous notification expired 2.3s after opening, even when the
    // worker was still waiting. Advance past that dismissal interval.
    await page.clock.fastForward(4_000);
    await expect(update).toBeVisible();
    await update.press("Enter");
    await expect(notice(page)).toContainText(/save your work/i);
    await expect(update).toBeFocused();
    await assertWorkerWaiting(page);
    await expect(shellVersion(page)).toHaveAttribute("content", String(fixture.originalVersion));
    await expect(scriptTitle(page)).toHaveValue(name);
    await expect(panel(page).locator("#scriptPlays")).toContainText(play.play);
    await page.screenshot({ path: testInfo.outputPath("waiting-app-update.png"), animations: "disabled" });

    await savePractice(page, name);
    await page.evaluate(() => setWorkspaceSyncStatus("cloud", "syncing"));
    await update.click();
    await expect(notice(page)).toContainText(/let team sync finish/i);
    await assertWorkerWaiting(page);
    await expect(shellVersion(page)).toHaveAttribute("content", String(fixture.originalVersion));
    // A durable queued write allows worker activation but can still trigger
    // the browser's leave-page prompt. Cancel and retry after it settles.
    await page.evaluate(() => setWorkspaceSyncStatus("cloud", "queued"));
    const dismissed = new Promise((resolve) => page.once("dialog", async (dialog) => {
      await dialog.dismiss();
      resolve(dialog.type());
    }));
    await update.click();
    expect(await dismissed).toBe("beforeunload");
    const reload = notice(page).getByRole("button", { name: "Reload", exact: true });
    await expect(reload).toBeVisible();
    await expect(shellVersion(page)).toHaveAttribute("content", String(fixture.originalVersion));
    await page.evaluate(() => setWorkspaceSyncStatus("cloud", "synced"));
    await reload.click();
    await expect(shellVersion(page)).toHaveAttribute("content", String(nextVersion));
    await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
    await expect.poll(() => savedCalls(page, name)).toEqual([{ play: play.play, mediaId: play.mediaId }]);
  } finally {
    await fixture.close();
  }
});

test("an update activated from a second tab preserves the draft", async ({ context, page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-webkit", "The peer activation fixture is reliable in desktop WebKit.");
  const fixture = await serveReleases(baseURL);
  try {
    await openControlledPractice(context, page, fixture.origin);
    const name = "Practice kept across the other tab’s update";
    await scriptTitle(page).fill(name);
    const nextVersion = fixture.publishNext();
    await checkForChangedWorker(page);
    await assertWorkerWaiting(page);
    await expect(notice(page).getByRole("button", { name: "Update", exact: true })).toBeVisible();

    const otherTab = await context.newPage();
    await otherTab.goto(fixture.origin, { waitUntil: "domcontentloaded" });
    await expect(otherTab.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
    await expect(shellVersion(otherTab)).toHaveAttribute("content", String(nextVersion));
    expect(await otherTab.evaluate(() => hasUnsavedWorkspaceEditorWork())).toBe(false);
    // Simulate a peer requesting activation without using the dirty tab's
    // Update control. The installed worker and controller change are real.
    await otherTab.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      registration.waiting?.postMessage({ type: "SKIP_WAITING" });
    });
    await page.bringToFront();
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return {
        cache: (await caches.keys()).filter((name) => name.startsWith("bcoffense-v")),
        controller: navigator.serviceWorker.controller?.state,
        waiting: registration.waiting?.state || null,
      };
    })).toEqual({ cache: [`bcoffense-v${nextVersion}`], controller: "activated", waiting: null });

    const reload = notice(page).getByRole("button", { name: "Reload", exact: true });
    await expect(reload).toBeVisible();
    await reload.press("Enter");
    await expect(notice(page)).toContainText(/save your work/i);
    await expect(reload).toBeFocused();
    await expect(shellVersion(page)).toHaveAttribute("content", String(fixture.originalVersion));
    await expect(scriptTitle(page)).toHaveValue(name);
    await expect(panel(page).locator("#scriptPlays")).toContainText(play.play);
    await page.screenshot({ path: testInfo.outputPath("reload-after-worker-activation.png"), animations: "disabled" });

    await otherTab.close();
    await savePractice(page, name);
    await reload.click();
    await expect(shellVersion(page)).toHaveAttribute("content", String(nextVersion));
    await expect(page.locator('body.app-ready[data-auth-role="coach"]')).toBeAttached();
    await expect.poll(() => savedCalls(page, name)).toEqual([{ play: play.play, mediaId: play.mediaId }]);
  } finally {
    await fixture.close();
  }
});
