// @ts-check
/**
 * Staff Settings workspace-surface isolation.
 *
 * Admin Settings is a destination of its own on a roomy iPad. It must not
 * inherit a hidden Dashboard/Scout panel's scroll shell or leave the staff
 * rail and fixed workbench controls active behind it.
 */
const { test, expect } = require("@playwright/test");
const { readFile } = require("node:fs/promises");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const IPAD_LANDSCAPE_VIEWPORTS = [
  { name: "1024×768 iPad", width: 1024, height: 768 },
  { name: "M1 11-inch iPad", width: 1194, height: 834 },
];

const RETURN_ROUTES = ["dashboard", "tendencies"];

async function configureLandscapeIpad(page, viewport) {
  await page.addInitScript(() => {
    try {
      Object.defineProperty(window.screen, "orientation", {
        configurable: true,
        value: { type: "landscape-primary", angle: 90 },
      });

    } catch (_error) {}
    try {
      Object.defineProperty(window, "orientation", {
        configurable: true,
        value: 90,
      });
    } catch (_error) {}
  });
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
}

async function readWorkspaceSurface(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      if (!element || element.hidden) return false;
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
    };
    const rect = (element) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return {
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        width: Math.round(box.width),
        height: Math.round(box.height),
      };
    };
    const upload = document.getElementById("uploadSection");
    const mainApp = document.getElementById("mainApp");
    const panels = Array.from(document.querySelectorAll(".panel"));
    const activePanel = panels.find((panel) => panel.classList.contains("active"));
    return {
      workspaceSurface: document.body.dataset.workspaceSurface || "",
      returnTab: document.body.dataset.workspaceReturnTab || "",
      scrollOwner: document.body.dataset.scrollOwner || "",
      mainAppVisible: visible(mainApp),
      activePanelVisible: visible(activePanel),
      visiblePanelIds: panels.filter(visible).map((panel) => panel.id),
      uploadVisible: visible(upload),
      upload: rect(upload),
      uploadClientHeight: upload?.clientHeight || 0,
      uploadScrollHeight: upload?.scrollHeight || 0,
      uploadOverflowY: upload ? getComputedStyle(upload).overflowY : "",
      appChrome: [
        "ipadRail",
        "ipadRailMore",
        "pageFabCluster",
        "quickTools",
        "gpDrawerToggleBtn",
        "gpDrawer",
        "mobileCoachDock",
        "workspaceSyncDock",
      ].map((id) => {
        const element = document.getElementById(id);
        return { id, present: Boolean(element), visible: visible(element), hidden: Boolean(element?.hidden) };
      }),
    };
  });
}

test.describe("staff Settings workspace surface", () => {
  test("Settings replaces Dashboard and Scout with one scrollable iPad workspace, then returns to its source route", async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "ipad-landscape",
      "This regression needs the staff iPad landscape panel shell.",
    );

    await configureLandscapeIpad(page, IPAD_LANDSCAPE_VIEWPORTS[0]);
    await login(page, { role: "admin", username: "admin", password: "password" });
    await dismissFirstUse(page);

    for (const viewport of IPAD_LANDSCAPE_VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.waitForFunction(() => (
        document.body.classList.contains("shell-tablet") &&
        document.body.classList.contains("is-staff-mobile-shell") &&
        document.body.dataset.layoutProfile === "tablet-landscape"
      ));

      for (const route of RETURN_ROUTES) {
        await goToTab(page, route);
        await page.evaluate(() => {
          const uploadBox = document.querySelector("#uploadSection .upload-box");
          document.getElementById("__workspaceSurfaceTestSpacer")?.remove();
          const spacer = document.createElement("div");
          spacer.id = "__workspaceSurfaceTestSpacer";
          spacer.style.height = "1200px";
          spacer.style.pointerEvents = "none";
          uploadBox?.append(spacer);
          showUpload();
        });

        await expect.poll(() => readWorkspaceSurface(page)).toMatchObject({
          workspaceSurface: "upload",
          returnTab: route,
          scrollOwner: "workspace",
          mainAppVisible: false,
          activePanelVisible: false,
          visiblePanelIds: [],
          uploadVisible: true,
        });

        const opened = await readWorkspaceSurface(page);
        expect(opened.upload?.height || 0, `${viewport.name}: Settings gets the usable canvas`).toBeGreaterThan(400);
        expect(opened.upload?.bottom || 0, `${viewport.name}: Settings stays inside the visual viewport`).toBeLessThanOrEqual(
          viewport.height + 1,
        );
        expect(["auto", "scroll"], `${viewport.name}: Settings owns vertical scrolling`).toContain(opened.uploadOverflowY);
        expect(opened.uploadScrollHeight, `${viewport.name}: test content makes Settings scrollable`).toBeGreaterThan(
          opened.uploadClientHeight,
        );
        expect(
          opened.appChrome.filter((surface) => surface.present && surface.visible),
          `${viewport.name}: no staff workspace chrome stays actionable behind Settings`,
        ).toEqual([]);

        const scrolled = await page.evaluate(() => {
          const upload = document.getElementById("uploadSection");
          if (!upload) return 0;
          upload.scrollTop = 180;
          return upload.scrollTop;
        });
        expect(scrolled, `${viewport.name}: only Settings scrolls`).toBeGreaterThan(0);

        await page.locator("#backToAppBtn").click();
        await expect.poll(() => page.evaluate((target) => ({
          surface: document.body.dataset.workspaceSurface || "",
          owner: document.body.dataset.scrollOwner || "",
          active: document.querySelector(".panel.active")?.id || "",
          visiblePanels: Array.from(document.querySelectorAll(".panel"))
            .filter((panel) => {
              const box = panel.getBoundingClientRect();
              return getComputedStyle(panel).display !== "none" && box.width > 0 && box.height > 0;
            })
            .map((panel) => panel.id),
          mainAppHidden: document.getElementById("mainApp")?.classList.contains("hidden") || false,
          railVisible: (() => {
            const rail = document.getElementById("ipadRail");
            if (!rail || rail.hidden) return false;
            const box = rail.getBoundingClientRect();
            return getComputedStyle(rail).display !== "none" && box.height > 0;
          })(),
        }), route)).toEqual({
          surface: "app",
          owner: "panel",
          active: route,
          visiblePanels: [route],
          mainAppHidden: false,
          railVisible: true,
        });
        await page.evaluate(() => document.getElementById("__workspaceSurfaceTestSpacer")?.remove());
      }
    }
  });
});

test("staff can review and download saved local work without changing it", async ({ page }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1",
    "This isolated recovery test uses a mock local team session.");
  await login(page, { role: "admin", username: "admin", password: "password" });
  await dismissFirstUse(page);
  const before = await page.evaluate(async () => {
    const user = window.getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...user, teamId: "review-team" });
    const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
      ...settings, workspaceTeamId: "review-team",
      workspaceSeasonOrigin: { teamId: "review-team", seasonId: null },
    }, { skipCloudAutoPush: true });
    storageManager.set(STORAGE_KEYS.SCRIPT_DRAFT, { plays: [{ play: "Saved draft" }] }, { skipCloudAutoPush: true });
    await storageManager.clearPendingWorkspaceSyncLedger();
    showUpload();
    return await storageManager.getPlaybook();
  });
  await page.getByRole("button", { name: "Review local work", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Review Local Work" })).toContainText("excludes unsaved screen edits");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download review file" }).click();
  const download = await downloadPromise;
  const file = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(file.schema).toBe("bcoffense.local-work-review/v1");
  expect(file.source.seasonOrigin).toEqual({ teamId: "review-team", seasonId: null });
  expect(JSON.parse(file.workspace.playbook)).toEqual(before);
  expect(file.drafts.scriptDraft.plays[0].play).toBe("Saved draft");
  expect(await page.evaluate(() => storageManager.getPlaybook())).toEqual(before);
});

test("staff can download a held same-team media file without changing the queue", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "This test uses a mock local team session.");
  test.skip(browserName === "webkit", "Simulated WebKit cannot persist fixture Blobs in IndexedDB; verify this on a physical iPad.");
  await login(page, { role: "admin", username: "admin", password: "password" });
  await dismissFirstUse(page);
  const jobId = await page.evaluate(async () => {
    const user = window.getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...user, teamId: "review-team" });
    const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
      ...settings, workspaceTeamId: "review-team", workspaceSeasonOrigin: { teamId: "review-team", seasonId: null },
    }, { skipCloudAutoPush: true });
    const enqueue = async (teamId, label) => {
      const job = await window.mediaUploadOutbox.enqueue({
        kind: "clip", target: label, label, blob: new Blob([label], { type: "video/mp4" }),
        originEvidence: teamId ? { teamId, seasonId: null } : null,
      });
      await window.mediaUploadOutbox.markRetry(job.id, "Review", { terminal: true, generation: job.generation });
      return job.id;
    };
    const id = await enqueue("review-team", "Our video");
    await enqueue("other-team", "Other team's video");
    await enqueue(null, "Unknown video");
    showUpload();
    return id;
  });
  await page.getByRole("button", { name: "Review held media" }).click();
  const picker = page.getByRole("dialog", { name: "Review Held Media" });
  await expect(picker).toContainText("Our video");
  await expect(picker).not.toContainText("Other team's video");
  // An administrator also sees a file with no recorded origin, marked unverified.
  await expect(picker).toContainText("Unknown video");
  await expect(picker).toContainText("Origin not verified");
  await picker.getByRole("button", { name: "Video: Our video" }).click();
  const confirm = page.getByRole("dialog", { name: "Video needs review" });
  await expect(confirm).toContainText("not a complete backup");
  await expect(confirm.getByRole("button", { name: /Try uploading again/ })).toBeVisible();
  await expect(confirm.locator("video[controls]")).toHaveCount(1);
  const downloadPromise = page.waitForEvent("download");
  await confirm.getByRole("button", { name: /Download a copy/ }).click();
  const download = await downloadPromise;
  expect(await readFile(await download.path(), "utf8")).toBe("Our video");
  expect(download.suggestedFilename()).toMatch(/^bcoffense-held-clip-.*\.mp4$/);
  expect(await page.evaluate(async (id) => {
    const job = await window.mediaUploadOutbox.get(id, { includeBlob: true });
    return { state: job.state, bytes: await job.blob.text() };
  }, jobId)).toEqual({ state: "blocked", bytes: "Our video" });
});

test("staff can preview a waiting diagram without changing its upload", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "This test uses a mock local team session.");
  test.skip(browserName === "webkit", "Simulated WebKit cannot persist fixture Blobs in IndexedDB; verify this on a physical iPad.");
  await login(page, { role: "admin", username: "admin", password: "password" });
  await dismissFirstUse(page);
  const jobId = await page.evaluate(async () => {
    const user = window.getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...user, teamId: "review-team" });
    const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {
      ...settings, workspaceTeamId: "review-team",
    }, { skipCloudAutoPush: true });
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "diagram", target: "play:<img src=x onerror=alert(1)>", blob: new Blob([bytes], { type: "image/png" }),
      originEvidence: { teamId: "review-team", seasonId: null },
    });
    showUpload();
    return job.id;
  });
  await page.getByRole("button", { name: "Review held media" }).click();
  const picker = page.getByRole("dialog", { name: "Review Held Media" });
  await expect(picker).toContainText("Waiting to upload");
  await picker.getByRole("button", { name: "Diagram" }).click();
  const preview = page.getByRole("dialog", { name: "Diagram needs review" });
  const image = preview.locator("img[alt='Pending diagram for review']");
  await expect(image).toBeVisible();
  await expect(preview).toContainText("play:<img src=x onerror=alert(1)>");
  await expect(preview.locator("img")).toHaveCount(1);
  await expect.poll(() => image.evaluate((img) => img.naturalWidth)).toBe(1);
  await expect(preview).toContainText("waiting to upload");
  await preview.getByRole("button", { name: "Keep for now" }).click();
  expect(await page.evaluate(async (id) => {
    const job = await window.mediaUploadOutbox.get(id, { includeBlob: true });
    return { state: job.state, size: job.blob.size };
  }, jobId)).toEqual({ state: "queued", size: 68 });
});

test("a held media warning explains itself and a coach can clear it by removing the file", async ({ page, browserName }) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "This test uses a mock local team session.");
  test.skip(browserName === "webkit", "Simulated WebKit cannot persist fixture Blobs in IndexedDB; verify this on a physical iPad.");
  await login(page, { role: "admin", username: "admin", password: "password" });
  await dismissFirstUse(page);
  const jobId = await page.evaluate(async () => {
    const user = window.getCurrentAuthUser();
    window.getCurrentAuthUser = () => ({ ...user, teamId: "review-team" });
    const settings = storageManager.get(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, {});
    storageManager.set(STORAGE_KEYS.CLOUD_SYNC_SETTINGS, { ...settings, workspaceTeamId: "review-team" }, { skipCloudAutoPush: true });
    const job = await window.mediaUploadOutbox.enqueue({
      kind: "clip", target: "play:held", label: "Held clip", blob: new Blob(["held clip"], { type: "video/mp4" }),
      originEvidence: { teamId: "review-team", seasonId: null },
    });
    await window.mediaUploadOutbox.markRetry(job.id, "The team copy changed", { terminal: true, generation: job.generation });
    await window.mediaUploadOutbox.refreshHealth();
    return job.id;
  });

  // The warning names the problem and offers the fix directly.
  const action = page.locator("#workspaceSyncDock .workspace-sync-dock__action");
  await expect(action).toBeVisible();
  await expect(action).toHaveText("Review held media");
  await expect(page.locator("#saveStatus")).toHaveAttribute("data-action", "openWorkspaceSyncDetails");

  await action.click();
  const picker = page.getByRole("dialog", { name: "Review Held Media" });
  await picker.getByRole("button", { name: /Held clip/ }).click();
  const review = page.getByRole("dialog", { name: "Video needs review" });
  await expect(review).toContainText("The team copy changed");
  await review.getByRole("button", { name: /Remove from this device/ }).click();
  await page.getByRole("dialog", { name: "Remove held file" }).getByRole("button", { name: "Remove for good" }).click();

  await expect.poll(() => page.evaluate((id) => window.mediaUploadOutbox.get(id), jobId)).toBeNull();
  await expect(action).toBeHidden();
  const health = await page.evaluate(() => window.mediaUploadOutbox.getHealth());
  expect(health.pending).toBe(0);
});
