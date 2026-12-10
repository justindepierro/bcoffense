const { test, expect } = require("@playwright/test");
const { goToTab } = require("./helpers");
const { prepareMedia, verifyPlayback } = require("./play-media-fixtures");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses disposable loopback Script media and discussion fixtures.");

const mediaCall = "Trips Audit Media Counter";
const emptyCall = "Wing Audit Empty Pitch";
const scriptRow = (page, call) => page.locator("#scriptPlays [data-drag='scriptStart']").filter({ hasText: call });
const presenter = (page) => page.locator("#playPresentationOverlay");
const discussion = (page) => page.getByRole("dialog", { name: "Play discussion", exact: true });

function deferred() {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  return { waiting, release };
}

test.beforeEach(async ({}, info) => {
  test.skip(!["chromium-desktop", "desktop-webkit"].includes(info.project.name), "Desktop Script delivery only.");
});

test("direct Script discussion keeps the active period and returns keyboard focus to its row", async ({ page }, info) => {
  const firstRequest = deferred();
  const firstResponse = deferred();
  const threadRequests = [];
  const firstThread = "11::Trips::Audit Media Counter";
  const secondThread = "21::Wing::Audit Empty Pitch";
  await page.route("**/api/threads/**", async (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1));
    if (id === "batch-counts") return route.fulfill({ json: { ok: true, counts: {} } });
    threadRequests.push(id);
    if (id === firstThread) await firstRequest.waiting;
    const body = id === firstThread ? "Inside run coaching note." : "Goal line coaching note.";
    await route.fulfill({ json: {
      ok: true,
      thread: { id, total: 1, locked: false },
      posts: [{ id: `${id}-post`, authorId: "audit-staff", authorName: "Audit Staff", authorRole: "coach", body,
        postType: "comment", moderationStatus: "approved", createdAt: Math.floor(Date.now() / 1000) - 90,
        replies: [], reactions: [] }],
      hasMore: false,
    } }).catch(() => {});
    if (id === firstThread) firstResponse.release();
  });
  try {
    await prepareMedia(page, { separatePeriods: true });
    await page.evaluate(() => {
      const repeat = script.at(-1);
      script.push({ id: "audit-walkthrough", isSeparator: true, label: "Walkthrough" }, { ...repeat, id: "audit-repeat" });
      renderScript();
    });
    await goToTab(page, "script");
    const row = scriptRow(page, mediaCall);
    const opener = row.locator(".script-disc-badge");
    const drawer = discussion(page);
    const close = drawer.getByRole("button", { name: "Close discussion" });
    await opener.click();
    await expect(drawer).toBeVisible();
    await expect.poll(() => threadRequests).toContain(firstThread);
    await expect(close).toBeFocused();
    await expect(drawer.locator(".disc-position-ctx")).toContainText("Inside Run");
    await expect(presenter(page).locator("#playPresentationTitle")).toHaveText(mediaCall);

    await page.keyboard.press("ArrowRight");
    await expect(presenter(page).locator("#playPresentationTitle")).toHaveText(emptyCall);
    await expect(drawer).toContainText("Goal line coaching note.");
    await expect(drawer.locator(".disc-position-ctx")).toContainText("Goal Line");
    const lockButton = drawer.getByRole("button", { name: "Lock discussion", exact: true });
    await expect(lockButton).toBeVisible();
    const mutedText = await lockButton.evaluate((button) => getComputedStyle(button).getPropertyValue("--color-text-muted").trim());
    await expect(lockButton).toHaveCSS("color", await page.evaluate((color) => {
      const swatch = document.createElement("span");
      swatch.style.color = color;
      document.body.append(swatch);
      const resolved = getComputedStyle(swatch).color;
      swatch.remove();
      return resolved;
    }, mutedText));
    firstRequest.release();
    await firstResponse.waiting;
    await expect(drawer).not.toContainText("Inside run coaching note.");
    expect([...new Set(threadRequests)]).toEqual([firstThread, secondThread]);
    await page.screenshot({ path: info.outputPath("script-discussion-active-period.png"), scale: "css", animations: "disabled" });

    const draft = drawer.locator("[data-disc-root-composer] textarea");
    await draft.fill("Check the split before the walkthrough.");
    await presenter(page).locator("#playPresentationNext").press("Enter");
    await expect(drawer.locator(".disc-position-ctx")).toContainText("Walkthrough");
    await expect(draft).toHaveValue("Check the split before the walkthrough.");

    await close.press("Enter");
    await expect(drawer).toBeHidden();
    await expect(presenter(page).locator("#playPresentationDiscBtn")).toBeFocused();
    const closePresenter = presenter(page).getByRole("button", { name: "Close presentation", exact: true });
    await closePresenter.press("Enter");
    await expect(presenter(page)).toBeHidden();
    await expect(opener).toBeFocused();

    await row.locator(".script-row-actions > summary").press("Enter");
    const moreDiscussion = row.locator(".script-disc-btn");
    await moreDiscussion.click();
    await expect(drawer).toContainText("Inside run coaching note.");
    await closePresenter.click();
    await expect(presenter(page)).toBeHidden();
    await expect(moreDiscussion).toBeFocused();
  } finally {
    firstRequest.release();
  }
});

test("Script diagram retry and nested media stay with the intended slide", async ({ page }, info) => {
  const mediaOptions = { separatePeriods: true, failImage: true };
  const requests = await prepareMedia(page, mediaOptions);
  await goToTab(page, "script");
  const trigger = scriptRow(page, emptyCall).getByRole("button", { name: new RegExp(`Open player study view for ${emptyCall}`) });
  const view = presenter(page);
  const title = view.locator("#playPresentationTitle");
  const diagram = view.locator("#playPresentationDiagram");
  await trigger.press("Enter");
  await expect(title).toHaveText(emptyCall);
  await expect(diagram).toContainText("No diagram has been added");
  await expect(view.getByRole("button", { name: "Retry diagram" })).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await expect(title).toHaveText(mediaCall);
  await expect(diagram).toContainText("Diagram could not be loaded");
  mediaOptions.failImage = false;
  await view.getByRole("button", { name: "Retry diagram" }).press("Enter");
  await expect(diagram.locator(".pp-diagram-canvas")).toBeVisible();
  await expect(title).toHaveText(mediaCall);
  expect(requests.diagramIds.length).toBeGreaterThanOrEqual(2);
  expect(new Set(requests.diagramIds)).toEqual(new Set(["play:audit-media"]));
  await page.screenshot({ path: info.outputPath("script-diagram-retry-ready.png"), scale: "css", animations: "disabled" });

  const clips = view.locator("#playPresentationClipsBtn");
  const clipViewer = page.getByRole("dialog", { name: "Video clip viewer" });
  await clips.press("Enter");
  await verifyPlayback(clipViewer.locator("video"));
  await page.keyboard.press("ArrowRight");
  await expect(clipViewer.getByRole("combobox")).toHaveValue("1");
  await expect(title).toHaveText(mediaCall);
  await page.keyboard.press("Escape");
  await expect(clipViewer).toBeHidden();
  await expect(clips).toBeFocused();

  const tutorials = view.locator("#playPresentationTutorialsBtn");
  const tutorialViewer = page.getByRole("dialog", { name: "Tutorial video viewer" });
  await tutorials.press("Enter");
  await verifyPlayback(tutorialViewer.locator("video"));
  await page.keyboard.press("Escape");
  await expect(tutorialViewer).toBeHidden();
  await expect(tutorials).toBeFocused();
  await expect(title).toHaveText(mediaCall);
  expect(requests.clipIds).toEqual(["play:audit-media"]);
  expect(requests.tutorialIds).toEqual(["play:audit-media"]);

  await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText(emptyCall);
  await expect(diagram).toContainText("No diagram has been added");
  await expect(diagram.locator(".pp-diagram-canvas")).toHaveCount(0);
  await page.evaluate(() => renderScript());
  await page.keyboard.press("Escape");
  await expect(view).toBeHidden();
  await expect(trigger).toBeFocused();
});
