const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { devices, expect, test: base, webkit } = require("@playwright/test");
const { assertNoHorizontalOverflow, dismissFirstUse, goToTab } = require("./helpers");

const test = base.extend({
  context: async ({ browserName, context, baseURL, viewport }, use) => {
    if (browserName !== "webkit") {
      await use(context);
      return;
    }
    // This WebKit runtime needs a disk-backed profile to store Blobs in IndexedDB.
    const profile = await mkdtemp(join(tmpdir(), "bcoffense-diagram-health-"));
    try {
      const persistent = await webkit.launchPersistentContext(profile, {
        ...devices["Desktop Safari"], baseURL, viewport, serviceWorkers: "block",
      });
      try {
        await use(persistent);
      } finally {
        await persistent.close();
      }
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  },
});

test.use({ serviceWorkers: "block", viewport: { width: 520, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable local diagram storage.");

const teamId = "desktop-diagram-health-fixture";
const revision = "a".repeat(64);
const image = readFileSync(join(__dirname, "../../icons/icon-192.png"));
const checksum = createHash("sha256").update(image).digest("hex");
const ready = { id: "health-ready", mediaId: "play:health-ready", play: "Ready Power", formation: "Trips", type: "Run" };
const missing = { id: "health-missing", mediaId: "play:health-missing", play: "Missing Read", formation: "Doubles", type: "Run" };
const shared = { formation: "Trips", play: "Twin Wheel", type: "Pass", personnel: "11" };
const playbook = [
  ready,
  missing,
  { ...shared, id: "health-first-wheel", mediaId: "play:health-first-wheel", preferredDown: "1" },
  { ...shared, id: "health-second-wheel", mediaId: "play:health-second-wheel", preferredDown: "3" },
];

const toggle = (page) => page.locator("#pbActionSheetToggle");
const sheet = (page) => page.getByRole("dialog", { name: "Playbook actions", exact: true });
const report = (page) => page.getByRole("dialog", { name: "Diagram Health", exact: true });
const choice = (page) => page.getByRole("dialog", { name: "Recovery Upload", exact: true });

async function openFixture(page, baseURL, role) {
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  const writes = [];
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== origin) return route.abort();
    return route.continue();
  });
  await page.route("**/auth/me", (route) => route.fulfill({ json: {
    authenticated: true,
    user: { role, username: role, d1UserId: `diagram-health-${role}`, teamId },
  } }));
  await page.route("**/workspace/revision", (route) => route.fulfill({
    headers: { ETag: `"${revision}"`, "X-BC-Workspace-Season": encodeURIComponent("null") },
    json: { ok: true, revision, seasonId: null, workspace: {
      app: "BCOffense", version: 3, playbook: JSON.stringify(playbook),
    } },
  }));
  await page.route("**/images/file?*", (route) => {
    const request = route.request();
    if (request.method() !== "PUT") return route.fulfill({ status: 404 });
    const sig = new URL(request.url()).searchParams.get("sig");
    const headers = request.headers();
    const bytes = request.postDataBuffer();
    const digest = headers["x-bc-idempotency-key"];
    if (bytes) expect(createHash("sha256").update(bytes).digest("hex")).toBe(digest);
    writes.push({ sig, team: headers["x-bc-expected-team"], recovery: headers["x-bc-recovery-upload"], digest });
    return route.fulfill({ json: { ok: true, published: true, version: "diagram-health-fixture", sig, checksum: digest, size: bytes?.length ?? image.length } });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).toHaveClass(/app-ready/);
  await dismissFirstUse(page);
  await goToTab(page, "playbook");
  if (role !== "player") {
    expect(await page.evaluate(async ({ bytes, canonicalId }) => {
      const twin = plays.find((play) => play.id === "health-first-wheel");
      const key = getPlayIdentityKey(twin, "tag");
      for (const sig of [canonicalId, key, "orphan-diagram-key"]) {
        const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
        await playImages.set(sig, blob, { emit: false }).catch((error) => {
          throw new Error(`Could not seed ${sig}: ${error.message}`);
        });
      }
      return key;
    }, { bytes: [...image], canonicalId: ready.mediaId })).toBe("Trips|Twin Wheel|11|Pass");
  }
  return writes;
}

async function openDiagramHealth(page, { keyboard = false } = {}) {
  await expect(page.locator("body")).toHaveClass(/\bshell-phone\b/);
  expect(await page.evaluate(() => matchMedia("(pointer: fine)").matches)).toBe(true);
  const entry = sheet(page).getByRole("button", { name: "Diagram Health", exact: true });
  if (keyboard) {
    await toggle(page).press("Enter");
    await entry.press("Enter");
  } else {
    await toggle(page).click();
    await entry.click();
  }
  await expect(report(page)).toBeVisible();
  await expect(sheet(page)).toHaveAttribute("inert", "");
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await expect(report(page).locator(".pb-diagram-health-summary")).toBeVisible();
}

test("compact Diagram Health reports exact local matches and opens the selected duplicate", async ({ page, baseURL }, info) => {
  const writes = await openFixture(page, baseURL, "admin");
  await openDiagramHealth(page, { keyboard: true });
  const health = report(page);
  await expect(health.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await expect(health.locator(".pb-health-score")).toHaveText("25% Diagram readiness");
  await expect(health.locator(".pb-health-card span")).toHaveText([
    "Ready plays",
    "Missing diagrams",
    "Needs reattach",
    "Unsafe local keys",
  ]);
  await expect(health.locator(".pb-health-card strong")).toHaveText(["1", "1", "2", "2"]);
  await expect(health.locator(".pb-diagram-health-row--ready")).toContainText("#1 Trips Ready Power");
  await expect(health.locator(".pb-diagram-health-row--missing")).toContainText("#2 Doubles Missing Read");
  await expect(health.locator(".pb-diagram-health-row--ambiguous")).toHaveCount(2);
  await expect(health.getByText("Ambiguous legacy diagram key", { exact: true })).toBeVisible();
  await expect(health.getByText("No current play match", { exact: true })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("compact-diagram-health.png"), animations: "disabled", scale: "css" });

  await page.keyboard.press("Escape");
  await expect(health).toBeHidden();
  await expect(toggle(page)).toBeFocused();
  await openDiagramHealth(page);
  const secondTwin = health.locator(".pb-diagram-health-row--ambiguous").filter({ hasText: "#4 Trips Twin Wheel" });
  await secondTwin.getByRole("button", { name: "Edit", exact: true }).press("Enter");
  const editor = page.getByRole("dialog", { name: "Edit Play", exact: true });
  await expect(editor.locator("#pe-play")).toHaveValue("Twin Wheel");
  await expect(editor.locator("#pe-preferredDown")).toHaveValue("3");
  await expect(health).toBeHidden();
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(toggle(page)).toBeFocused();
  expect(writes).toEqual([]);
});

test("admin recovery prompts for scope and leaves ambiguous and orphan diagrams local", async ({ page, baseURL }, info) => {
  const writes = await openFixture(page, baseURL, "admin");
  await openDiagramHealth(page);
  const upload = report(page).getByRole("button", { name: "Admin Recovery: Upload Diagrams", exact: true });
  await upload.press("Enter");
  const recommended = choice(page).getByRole("button", { name: "Current Playbook (1)", exact: true });
  const allLocal = choice(page).getByRole("button", { name: "All Local (3)", exact: true });
  await expect(recommended).toBeFocused();
  await expect(allLocal).toBeVisible();
  await page.screenshot({ path: info.outputPath("diagram-health-recovery-scope.png"), animations: "disabled", scale: "css" });
  await choice(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(choice(page)).toBeHidden();
  await expect(upload).toBeFocused();
  expect(writes).toEqual([]);
  await upload.press("Enter");
  await allLocal.press("Enter");
  await expect(choice(page)).toBeHidden();
  const result = page.locator(".toast").filter({ hasText: /selected diagrams uploaded/ });
  await expect(result).toBeVisible();
  await writeFile(info.outputPath("recovery-writes.json"), JSON.stringify(writes, null, 2) + "\n");
  expect(writes).toEqual([{ sig: ready.mediaId, team: teamId, recovery: "1", digest: checksum }]);
  await expect(result).toContainText("1 of 3 selected diagrams uploaded. 2 need attention.");
  await expect(report(page)).toBeVisible();
});

test("compact coach can review Diagram Health without upload and standard desktop omits its launcher", async ({ page, baseURL }) => {
  const writes = await openFixture(page, baseURL, "coach");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator("body")).not.toHaveClass(/\bshell-phone\b/);
  await expect(toggle(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Diagram Health", exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 520, height: 900 });
  await openDiagramHealth(page);
  await expect(report(page).getByRole("button", { name: "Admin Recovery: Upload Diagrams", exact: true })).toHaveCount(0);
  await report(page).getByRole("button", { name: "Done", exact: true }).click();
  await expect(report(page)).toBeHidden();
  await expect(toggle(page)).toBeFocused();
  expect(writes).toEqual([]);
});

test("compact players have no Diagram Health launcher", async ({ page, baseURL }) => {
  const writes = await openFixture(page, baseURL, "player");
  await expect(page.locator("body")).toHaveAttribute("data-auth-role", "player");
  await expect(page.locator("body")).toHaveClass(/\bshell-phone\b/);
  await expect(toggle(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Diagram Health", exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);
});
