const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable local workspace revisions.");

const staff = { teamId: "startup-audit-team", d1UserId: "startup-audit-admin", username: "audit-admin", role: "admin" };
const first = { revision: "a".repeat(64), play: "Startup Audit Counter" };
const second = { revision: "b".repeat(64), play: "Refreshed Audit Power" };
const playbook = (page) => page.locator("#playbook");
const script = (page) => page.locator("#script");
const loader = (page) => page.locator("#startupLoader");

function deferred() {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  return { waiting, release };
}

async function workspaceFixture(page, options = {}) {
  let current = options.empty ? null : first;
  const started = deferred();
  const reads = [];
  const writes = [];
  await page.route("**/auth/me", (route) => route.fulfill({
    headers: { "cache-control": "no-store" }, json: { authenticated: true, user: staff },
  }));
  await page.route("**/workspace/revision", async (route) => {
    const request = route.request();
    if (request.method() !== "GET") {
      writes.push(request.method());
      return route.fulfill({ status: 503, json: { error: "No writes expected in this audit workspace." } });
    }
    const etag = request.headers()["if-none-match"];
    const head = etag ? [first, second].find(({ revision }) => etag.includes(revision)) || current : current;
    if (!etag) {
      reads.push(head?.revision || "empty");
      if (reads.length === 1) {
        started.release();
        await options.holdFirstRead;
      }
    }
    if (!head || options.empty) return route.fulfill({ status: 404, json: { error: "No workspace yet." } });
    return route.fulfill({
      headers: { ETag: `"${head.revision}"`, "X-BC-Workspace-Season": "null", "cache-control": "no-store" },
      json: { ok: true, revision: head.revision, seasonId: null,
        workspace: { app: "BCOffense", version: 3,
          playbook: JSON.stringify([{ id: "startup-audit-call", mediaId: "play:startup-audit-call", formation: "Trips", play: head.play, type: "Run" }]),
          teamName: JSON.stringify("Startup Audit Team"),
        } },
    });
  });
  return { started: started.waiting, reads, writes, advance: () => { current = second; } };
}

async function expectReady(page, tab) {
  await expect(loader(page)).toBeHidden();
  await expect(page.locator('body.app-ready[data-auth-role="admin"]')).toHaveAttribute("data-active-tab", tab);
  await expect(page.locator(`#${tab}.panel.active`)).toBeVisible();
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop startup only.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

test("slow clean startup holds the cover and warm reload restores the selected desktop tab", async ({ page }, info) => {
  const firstRead = deferred();
  const fixture = await workspaceFixture(page, { holdFirstRead: firstRead.waiting });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const label = document.getElementById("startupLoaderStatus");
      window.testStartupLabels = [label.textContent];
      const observer = new MutationObserver(() => window.testStartupLabels.push(label.textContent));
      observer.observe(label, { childList: true });
    }, { once: true });
  });
  await page.clock.install();
  try {
    await page.goto("/", { waitUntil: "load" });
    await fixture.started;
    await expect(loader(page)).toHaveAttribute("aria-busy", "true");
    await expect(loader(page)).toContainText("Loading team workspace");
    await expect(page.locator("#mainApp")).toBeHidden();
    await page.clock.fastForward(6_100);
    await expect(loader(page)).toBeVisible();
    await expect(loader(page)).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#mainApp")).toBeHidden();
    await page.screenshot({ path: info.outputPath("delayed-workspace-cover.png"), animations: "disabled", scale: "css" });

    firstRead.release();
    await expectReady(page, "dashboard");
    await dismissFirstUse(page);
    await goToTab(page, "playbook");
    await expect(playbook(page).locator("#playbookTable tbody")).toContainText(first.play);
    const labels = await page.evaluate(() => window.testStartupLabels);
    const hydrated = labels.indexOf("Loading team workspace...");
    expect(hydrated).toBeGreaterThanOrEqual(0);
    expect(labels.slice(hydrated)).toContain("Finishing setup...");
    expect(labels.slice(hydrated)).not.toContain("Checking secure session...");
    expect(fixture.reads).toEqual([first.revision]);

    await goToTab(page, "callsheet");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expectReady(page, "callsheet");
    await expect(page.getByTestId("tab-callsheet")).toHaveAttribute("aria-selected", "true");
    expect(fixture.reads).toEqual([first.revision]);
    expect(fixture.writes).toEqual([]);
  } finally {
    firstRead.release();
  }
});

test("wide Refresh bypasses the warm guard and opens the newer revision on the current destination", async ({ page }, info) => {
  const fixture = await workspaceFixture(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expectReady(page, "dashboard");
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectReady(page, "script");
  const library = script(page).locator("#availablePlays");
  await expect(library).toContainText(first.play);
  expect(fixture.reads).toEqual([first.revision]);

  fixture.advance();
  const navigation = page.waitForEvent("framenavigated", { predicate: (frame) => frame === page.mainFrame() });
  await page.getByRole("button", { name: "Refresh data", exact: true }).filter({ visible: true }).click();
  await navigation;
  await expectReady(page, "script");
  if (!await script(page).locator("#scriptPlayRail").isVisible()) await script(page).locator("#scriptPlayRailToggle").click();
  await expect(library).toBeVisible();
  await expect(library).toContainText(second.play);
  await expect(library).not.toContainText(first.play);
  await expect(script(page).locator("#scriptSaveStatus")).toHaveText("No saved script open");
  expect(fixture.reads).toEqual([first.revision, second.revision]);
  expect(fixture.writes).toEqual([]);
  await page.screenshot({ path: info.outputPath("refreshed-script-destination.png"), animations: "disabled", scale: "css" });
});

test("compact Refresh Cancel keeps the unsaved draft and returns focus to More actions", async ({ page }, info) => {
  const fixture = await workspaceFixture(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(loader(page)).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
  await expectReady(page, "script");
  if (!await script(page).locator("#scriptPlayRail").isVisible()) await script(page).locator("#scriptPlayRailToggle").click();
  const library = script(page).locator("#availablePlays");
  const play = library.locator(".script-library-row").filter({ hasText: first.play });
  await play.getByRole("checkbox").check();
  await script(page).locator("#addSelectedBtn").click();
  const title = script(page).getByRole("textbox", { name: "Practice Title" });
  await title.fill("Unsaved Startup Audit");
  await expect(script(page).locator("#scriptPlays")).toContainText(first.play);
  await expect.poll(() => page.evaluate(() => scriptDirty)).toBe(true);

  const more = page.locator("#headerOverflowToggle");
  await page.setViewportSize({ width: 1000, height: 900 });
  await more.press("Enter");
  await page.locator("#headerOverflowRefresh").click();
  const confirm = page.getByRole("dialog", { name: "Refresh data?", exact: true });
  const cancel = confirm.getByRole("button", { name: "Keep editing", exact: true });
  await expect(cancel).toBeFocused();
  await page.screenshot({ path: info.outputPath("refresh-unsaved-practice.png"), animations: "disabled", scale: "css" });
  await cancel.press("Enter");
  await expect(confirm).toBeHidden();
  await expect(more).toBeFocused();
  await expect(title).toHaveValue("Unsaved Startup Audit");
  await expect(script(page).locator("#scriptPlays")).toContainText(first.play);
  await more.press("Enter");
  await page.locator("#headerOverflowRefresh").click();
  const nativeLeave = Promise.race([
    page.waitForEvent("dialog").then(async (dialog) => {
      await dialog.dismiss();
      return dialog.type();
    }),
    page.waitForEvent("framenavigated", { predicate: (frame) => frame === page.mainFrame() }).then(() => "navigated"),
  ]);
  await confirm.getByRole("button", { name: "Refresh anyway", exact: true }).click();
  expect(await nativeLeave).toBe("beforeunload");
  await expect(title).toHaveValue("Unsaved Startup Audit");
  expect(fixture.reads).toEqual([first.revision]);
  expect(fixture.writes).toEqual([]);
});

test("fresh empty workspace offers desktop import and returns to the same empty Playbook", async ({ page }, info) => {
  const fixture = await workspaceFixture(page, { empty: true });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expectReady(page, "dashboard");
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  const empty = playbook(page).getByText("No playbook loaded yet.");
  await expect(empty).toBeVisible();
  await expect(playbook(page).getByText("Import a CSV or restore a backup to load your team’s plays.")).toBeVisible();
  await playbook(page).getByRole("button", { name: "Import or Restore", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Import playbook data", exact: true })).toBeVisible();
  await expect(page.locator("#mainApp")).toBeHidden();
  await page.getByRole("button", { name: /Back to Playbook/ }).press("Enter");
  await expectReady(page, "playbook");
  await expect(empty).toBeVisible();
  expect(fixture.reads).toEqual(["empty"]);
  expect(fixture.writes).toEqual([]);
  await page.screenshot({ path: info.outputPath("empty-desktop-playbook.png"), animations: "disabled", scale: "css" });
});

test("a fresh player opens the requested Playbook after the first release loads", async ({ page }) => {
  const player = { username: "audit-player", role: "player", teamId: "startup-audit-player-team" };
  const play = { id: "startup-audit-player-play", play: "Released Startup Counter", formation: "Trips", type: "Run" };
  await page.route("**/auth/me", (route) => route.fulfill({ json: { authenticated: true, user: player } }));
  await page.route("**/player/release", (route) => route.fulfill({ json: { ok: true, release: {
    schema: "bcoffense.player-release/v1", release: { teamId: player.teamId, revision: "startup-audit-player-r1" },
    playbook: [play], scripts: [], media: { diagramMediaIds: [], diagrams: [], clipSigs: [] },
  } } }));
  await page.goto("/?tab=playbook", { waitUntil: "domcontentloaded" });
  await expect(loader(page)).toBeHidden();
  await expect(page.locator('body.app-ready[data-auth-role="player"]')).toHaveAttribute("data-active-tab", "playbook");
  await expect(playbook(page).getByText(play.play, { exact: true }).first()).toBeVisible();
  await expect(page.locator("#callsheet.panel.active")).toHaveCount(0);
});
