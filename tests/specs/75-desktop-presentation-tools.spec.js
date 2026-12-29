const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const diagram = fs.readFileSync(path.join(__dirname, "../../icons/icon-192.png"));
const fixture = [
  { id: "draw-counter", mediaId: "play:draw-counter", play: "QA Draw Counter", formation: "Trips", type: "Run" },
  { id: "draw-flood", mediaId: "play:draw-flood", play: "QA Draw Flood", formation: "Wing", type: "Pass" },
];

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({}, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop workspace and local diagrams.");
});

async function openPresentation(page) {
  await page.route((url) => url.pathname === "/images/manifest", (route) => route.fulfill({
    json: { ok: true, available: true, published: true, contentType: "image/png", version: "tools-v1", size: diagram.length },
  }));
  await page.route((url) => url.pathname === "/images/file", (route) => route.fulfill({ contentType: "image/png", body: diagram }));
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await page.evaluate(async (calls) => {
    plays = calls;
    await storageManager.setPlaybook(calls);
    invalidatePlaybookRuntimeIndex();
    filterPlays();
  }, fixture);
  await goToTab(page, "playbook");
  const trigger = page.locator("#playbookTable").getByRole("button", { name: /Present .*QA Draw Counter/ });
  await trigger.click();
  const presenter = page.locator("#playPresentationOverlay");
  await expect(presenter.locator(".pp-diagram-canvas")).toBeVisible();
  return { presenter, trigger };
}

async function draw(page, canvas, [startX, startY], [endX, endY]) {
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width * startX, box.y + box.height * startY);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * endX, box.y + box.height * endY, { steps: 12 });
  await page.mouse.up();
}

function pixelAt(canvas, x, y) {
  return canvas.evaluate((element, point) => Array.from(element.getContext("2d").getImageData(
    Math.floor(element.width * point.x), Math.floor(element.height * point.y), 1, 1,
  ).data), { x, y });
}

function imageSamples(presenter, bytes, points) {
  return presenter.evaluate(async (element, data) => {
    const diagram = element.querySelector(".pp-diagram-canvas");
    const ink = element.querySelector(".pp-telestrator-canvas");
    const diagramBox = diagram.getBoundingClientRect();
    const inkBox = ink.getBoundingClientRect();
    const jpg = document.createElement("img");
    jpg.src = `data:image/jpeg;base64,${data.base64}`;
    await jpg.decode();
    const decoded = document.createElement("canvas");
    decoded.width = jpg.naturalWidth;
    decoded.height = jpg.naturalHeight;
    const decodedContext = decoded.getContext("2d");
    decodedContext.drawImage(jpg, 0, 0);
    const diagramContext = diagram.getContext("2d");
    const getPixel = (context, x, y) => Array.from(context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data).slice(0, 3);
    return data.points.map(([x, y]) => ({
      jpg: getPixel(decodedContext, decoded.width * x, decoded.height * y),
      diagram: getPixel(diagramContext,
        diagram.width * (inkBox.x + x * inkBox.width - diagramBox.x) / diagramBox.width,
        diagram.height * (inkBox.y + y * inkBox.height - diagramBox.y) / diagramBox.height),
    }));
  }, { base64: bytes.toString("base64"), points });
}

test("Telestrator draws, erases, replays edits, and downloads the marked diagram", async ({ page }, testInfo) => {
  const { presenter, trigger } = await openPresentation(page);
  const tools = presenter.getByRole("group", { name: "Telestrator tools" });
  await presenter.getByRole("button", { name: "Telestrator", exact: true }).click();
  await expect(tools).toBeVisible();
  const ink = presenter.locator(".pp-telestrator-canvas");
  const undo = tools.getByRole("button", { name: "Undo last telestrator action" });
  const redo = tools.getByRole("button", { name: "Redo last telestrator action" });
  const clear = tools.getByRole("button", { name: "Clear telestrator board" });
  const exportButton = tools.getByRole("button", { name: "Download marked-up diagram as JPG" });
  await expect(undo).toBeDisabled();
  await expect(exportButton).toBeDisabled();

  const cyan = tools.getByRole("button", { name: "Cyan" });
  const thick = tools.getByRole("button", { name: "Thick line", exact: true });
  await cyan.click();
  await thick.click();
  await expect(cyan).toHaveAttribute("aria-pressed", "true");
  await expect(thick).toHaveAttribute("aria-pressed", "true");
  await draw(page, ink, [0.22, 0.28], [0.48, 0.28]);
  expect(await pixelAt(ink, 0.35, 0.28)).toEqual([0, 229, 255, 255]);

  await tools.getByRole("button", { name: "Arrow", exact: true }).click();
  await draw(page, ink, [0.62, 0.54], [0.78, 0.54]);
  expect((await pixelAt(ink, 0.69, 0.54))[3]).toBeGreaterThan(200);
  await tools.getByRole("button", { name: "Circle", exact: true }).click();
  await draw(page, ink, [0.35, 0.63], [0.48, 0.83]);
  await expect(clear).toBeEnabled();
  await tools.getByRole("button", { name: "Eraser", exact: true }).click();
  await draw(page, ink, [0.35, 0.24], [0.35, 0.33]);
  expect((await pixelAt(ink, 0.35, 0.28))[3]).toBe(0);

  await page.keyboard.press("Control+z");
  expect((await pixelAt(ink, 0.35, 0.28))[3]).toBe(255);
  await page.keyboard.press("Control+y");
  expect((await pixelAt(ink, 0.35, 0.28))[3]).toBe(0);
  await undo.click();
  await clear.click();
  await expect(exportButton).toBeDisabled();
  await expect(presenter.locator("#playPresentationTeleStatus")).toHaveText("Board cleared. Undo is available.");
  await undo.click();
  await expect(redo).toBeEnabled();
  await expect(exportButton).toBeEnabled();
  expect((await pixelAt(ink, 0.69, 0.54))[3]).toBe(255);

  await page.screenshot({ path: testInfo.outputPath("drawing-tools.png"), animations: "disabled", scale: "css" });
  const downloadPromise = page.waitForEvent("download");
  await exportButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("Trips-QA-Draw-Counter-telestration.jpg");
  const jpg = fs.readFileSync(await download.path());
  const [marked] = await imageSamples(presenter, jpg, [[0.35, 0.28]]);
  expect(marked.jpg[0]).toBeLessThan(30);
  expect(marked.jpg[1]).toBeGreaterThan(200);
  expect(marked.jpg[2]).toBeGreaterThan(220);

  await presenter.getByRole("button", { name: "Next play" }).click();
  await expect(presenter.locator("#playPresentationTitle")).toContainText("QA Draw Flood");
  await expect(exportButton).toBeDisabled();
  await expect(undo).toBeDisabled();
  await presenter.getByRole("button", { name: "Close presentation" }).click();
  await expect(trigger).toBeFocused();
});

test("Diagram zoom and drag keep ink attached to the play and preserve the visible JPG", async ({ page }, testInfo) => {
  const { presenter } = await openPresentation(page);
  const tele = presenter.getByRole("button", { name: "Telestrator", exact: true });
  const reset = presenter.getByRole("button", { name: "Reset zoom to fit" });
  const zoom = presenter.getByRole("button", { name: "Zoom in", exact: true });
  const ink = presenter.locator(".pp-telestrator-canvas");
  const diagramCanvas = presenter.locator(".pp-diagram-canvas");
  await expect(reset).toBeDisabled();
  await tele.click();
  await presenter.getByRole("button", { name: "Red", exact: true }).click();
  await draw(page, ink, [0.55, 0.46], [0.69, 0.46]);
  expect((await pixelAt(ink, 0.61, 0.46))[3]).toBe(255);

  await zoom.click();
  await expect(reset).toHaveText("150%");
  const inkAfterZoom = [0.5 + (0.61 - 0.5) * 1.5, 0.5 + (0.46 - 0.5) * 1.5];
  expect((await pixelAt(ink, ...inkAfterZoom))[3]).toBeGreaterThan(200);
  expect((await pixelAt(ink, 0.61, 0.46))[3]).toBe(0);

  await tele.click();
  const frame = presenter.locator("#playPresentationDiagram");
  const frameBox = await frame.boundingBox();
  await draw(page, frame, [0.50, 0.50], [0.55, 0.54]);
  await expect(diagramCanvas).toHaveCSS("transform", /matrix\(1\.5, 0, 0, 1\.5, [1-9][\d.]*, [1-9][\d.]*\)/);
  await tele.click();
  const inkBox = await ink.boundingBox();
  const shifted = [inkAfterZoom[0] + frameBox.width * 0.05 / inkBox.width, inkAfterZoom[1] + frameBox.height * 0.04 / inkBox.height];
  expect((await pixelAt(ink, ...shifted))[3]).toBeGreaterThan(180);

  const downloadPromise = page.waitForEvent("download");
  await presenter.getByRole("button", { name: "Download marked-up diagram as JPG" }).click();
  const jpg = fs.readFileSync(await (await downloadPromise).path());
  const [mark, ...background] = await imageSamples(presenter, jpg, [shifted, [0.18, 0.38], [0.84, 0.41], [0.45, 0.20], [0.60, 0.72]]);
  expect(mark.jpg[0]).toBeGreaterThan(220);
  expect(mark.jpg[1]).toBeLessThan(100);
  for (const { jpg, diagram } of background) {
    expect(Math.max(...jpg.map((value, index) => Math.abs(value - diagram[index])))).toBeLessThan(35);
  }
  await page.screenshot({ path: testInfo.outputPath("zoomed-ink.png"), animations: "disabled", scale: "css" });
  await reset.click();
  await expect(reset).toHaveText("100%");
  await expect(reset).toBeDisabled();
  expect((await pixelAt(ink, 0.61, 0.46))[3]).toBe(255);
});

test("Projector Clean View wakes for pointer and keyboard without losing the diagram", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1180, height: 680 });
  const { presenter, trigger } = await openPresentation(page);
  await page.clock.install();
  const header = presenter.locator(".pp-header");
  const clean = presenter.getByRole("button", { name: "Projector Clean View", exact: true });
  await clean.click();
  await expect(presenter).toHaveAttribute("data-pp-clean", "1");
  await expect(presenter.locator(".pp-mode-switcher")).toBeHidden();
  await page.clock.fastForward(4000);
  await expect(header).toHaveCSS("opacity", "0");
  await expect(presenter.locator(".pp-diagram-canvas")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("clean-view-idle.png"), animations: "disabled", scale: "css" });

  await page.mouse.move(320, 250);
  await expect(header).toHaveCSS("opacity", "1");
  await page.clock.fastForward(4000);
  await expect(header).toHaveCSS("opacity", "0");
  await page.keyboard.press(testInfo.project.name === "desktop-webkit" ? "Alt+Tab" : "Tab");
  await expect(presenter.locator(":focus-visible")).toHaveCount(1);
  await expect(header).toHaveCSS("opacity", "1");
  await page.clock.fastForward(4000);
  await expect(header).toHaveCSS("opacity", "1");
  const exit = presenter.getByRole("button", { name: "Exit Projector Clean View", exact: true });
  await exit.press("Enter");
  await expect(presenter).not.toHaveAttribute("data-pp-clean");
  await expect(presenter.locator(".pp-mode-switcher")).toBeVisible();
  await expect(presenter.locator("#playPresentationTitle")).toContainText("QA Draw Counter");
  await presenter.getByRole("button", { name: "Close presentation" }).click();
  await expect(trigger).toBeFocused();
});

test("Download Image saves the full diagram at source resolution", async ({ page }) => {
  const { presenter } = await openPresentation(page);
  const pending = page.waitForEvent("download");
  await presenter.getByRole("button", { name: "Download Image" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("Trips-QA-Draw-Counter.png");
  const bytes = fs.readFileSync(await download.path());
  expect(bytes.subarray(0, 24)).toEqual(diagram.subarray(0, 24));
});

test("Ink stays on its source marker across mode and aspect changes", async ({ page }) => {
  const { presenter } = await openPresentation(page);
  await page.evaluate(() => {
    const image = document.createElement("canvas");
    image.width = 600;
    image.height = 400;
    const ctx = image.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 600, 400);
    ctx.strokeRect(2, 2, 596, 396);
    ctx.fillStyle = "red";
    ctx.fillRect(280, 80, 40, 40);
    const url = image.toDataURL();
    playImages.ensureDisplayReadinessForPlay = async () => ({ url, status: "ready" });
    setPlayPresentationMode("coaches");
  });
  await presenter.locator("#playPresentationTeleBtn").click();
  const ink = presenter.locator(".pp-telestrator-canvas");
  const marker = presenter.locator(".pp-diagram-canvas");
  const center = (canvas, isInk) => canvas.evaluate((el, inkLayer) => {
    const pixels = el.getContext("2d").getImageData(0, 0, el.width, el.height).data;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (inkLayer ? pixels[i + 3] > 100 : pixels[i] > 190 && pixels[i + 1] < 60) {
        sum += Math.floor(i / 4 / el.width) + 0.5;
        count++;
      }
    }
    return sum / count / el.height;
  }, isInk);
  const y = await center(marker, false);
  await draw(page, ink, [0.47, y], [0.53, y]);
  const aligned = () => expect.poll(async () => {
    const delta = Math.abs(await center(marker, false) - await center(ink, true));
    return delta * (await ink.boundingBox()).height;
  }).toBeLessThan(3);
  await aligned();
  await page.keyboard.press("1");
  await expect(presenter.locator(".pp-layout-minimum")).toBeVisible();
  await aligned();
  // Chromium requires a normal window before changing the viewport.
  await page.evaluate(async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
  });
  await expect(page.locator("#playPresentationOverlay")).toBeVisible();
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect.poll(() => ink.evaluate(el => el.width)).toBeLessThan(900);
  await aligned();
});

test("Missing and late diagrams leave no active image tools or stale renderer", async ({ page }) => {
  const { presenter } = await openPresentation(page);
  await presenter.locator("#playPresentationTeleBtn").click();
  await page.evaluate(() => {
    playImages.ensureDisplayReadinessForPlay = async () => ({ status: "missing" });
    movePlayPresentation(1);
  });
  await expect(presenter.locator(".pp-diagram-empty")).toBeVisible();
  await expect(presenter.locator("#playPresentationZoomIn")).toBeDisabled();
  await expect(presenter.locator("#playPresentationTeleBtn")).toBeDisabled();
  await expect(presenter.locator("#playPresentationTeleBar")).toBeHidden();
  await expect(presenter.locator("#playPresentationDownload")).toBeHidden();
  await expect(presenter.locator(".pp-diagram-empty details")).not.toHaveAttribute("open");
  await presenter.getByText("Diagram diagnostics").click();
  await expect(presenter.locator(".pp-diagram-empty details")).toContainText("status=missing");
  await page.evaluate(() => {
    playImages.ensureDisplayReadinessForPlay = () => new Promise(resolve => { window.finishImage = resolve; });
    movePlayPresentation(-1);
    closePlayPresentation();
    window.finishImage({ status: "ready", url: "/icons/icon-192.png" });
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => [
    !!playPresentationSourceImage, !!playPresentationDiagramResizeObserver,
    document.getElementById("playPresentationDownload").hidden,
  ])).toEqual([false, false, true]);
});
