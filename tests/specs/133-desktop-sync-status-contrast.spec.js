const { expect, test } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", colorScheme: "light", reducedMotion: "reduce" });

async function setDarkModeTest(page, enabled) {
  await page.locator(".app-header [data-action='showUpload']:visible").click();
  const setting = page.locator("#darkModeTestToggle");
  await expect(setting).toHaveAttribute("aria-pressed", String(!enabled));
  await setting.click();
  await expect(setting).toHaveAttribute("aria-pressed", String(enabled));
  await page.locator("#backToAppBtn").click();
  const themeToggle = page.locator("#headerThemeToggleBtn");
  if (enabled) {
    await expect(themeToggle).toBeVisible();
    await themeToggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  } else {
    await expect(themeToggle).toBeHidden();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  }
  await goToTab(page, "callsheet");
}

async function readContrast(label) {
  const surface = label.closest(".workspace-save-status, .workspace-sync-dock");
  const animations = new Set([...surface.getAnimations(), ...label.getAnimations()]);
  await Promise.allSettled([...animations]
    .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
    .map((animation) => animation.finished));
  const header = surface.closest(".app-header");
  const gradient = header ? getComputedStyle(header).backgroundImage : "";
  const stops = header ? gradient.match(/(?:rgba?|color)\([^()]+\)/g) || [] : [null];
  const { color, backgroundColor } = getComputedStyle(label);
  const surfaceBackground = getComputedStyle(surface).backgroundColor;
  const context = document.createElement("canvas").getContext("2d");
  const fill = (paint) => {
    context.fillStyle = paint;
    context.fillRect(0, 0, 1, 1);
  };
  const luminance = (pixels) => {
    const linear = [...pixels.slice(0, 3)].map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const sample = () => context.getImageData(0, 0, 1, 1).data;
  return stops.map((stop) => {
    context.clearRect(0, 0, 1, 1);
    if (stop) fill(stop);
    fill(surfaceBackground);
    if (label !== surface) fill(backgroundColor);
    const background = sample();
    fill(color);
    const fore = luminance(sample());
    const back = luminance(background);
    return {
      stop,
      opaque: background[3] === 255,
      contrast: (Math.max(fore, back) + 0.05) / (Math.min(fore, back) + 0.05),
    };
  });
}

for (const width of [1180, 1440]) {
  test(`Shared workspace status and recovery controls have readable contrast at ${width}px in both themes`, async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(testInfo.project.name), "Uses a disposable desktop admin fixture.");
    await page.setViewportSize({ width, height: 900 });
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await goToTab(page, "callsheet");

    const status = page.locator("#saveStatus");
    const dock = page.locator("#workspaceSyncDock");
    const dockText = dock.locator(".workspace-sync-dock__text");
    const panel = page.locator("#callsheet");
    const state = (channel, value, options = {}) => page.evaluate(({ channel, value, options }) => {
      window.setWorkspaceSyncStatus(channel, value, options);
    }, { channel, value, options });

    for (const theme of ["light", "dark"]) {
      if (theme === "dark") await setDarkModeTest(page, true);
      const paints = {};
      const assertContrast = async (label, name, stops) => {
        const samples = await label.evaluate(readContrast);
        paints[name] = samples;
        expect(samples, `${theme} ${name} surfaces`).toHaveLength(stops);
        for (const sample of samples) {
          expect(sample.opaque, `${theme} ${name} background`).toBe(true);
          expect.soft(sample.contrast, `${theme} ${name} contrast at ${sample.stop || "dock"}`).toBeGreaterThanOrEqual(4.5);
        }
      };
      const assertHeader = async (label, statusState) => {
        await expect(status).toHaveText(label);
        await expect(status).toHaveAttribute("data-sync-state", statusState);
        await expect(status).toBeInViewport({ ratio: 1 });
        await assertContrast(status, label, 2);
      };

      if (theme === "light") {
        await page.locator("#callsheetIndexCardsBtn").click();
        await panel.getByRole("button", { name: /Create first card/ }).click();
      } else {
        if (!(await panel.getByRole("textbox", { name: "Index Card title" }).isVisible())) {
          await page.locator("#callsheetIndexCardsBtn").click();
        }
        await panel.getByRole("button", { name: /New card/ }).click();
      }
      const newCard = page.getByRole("dialog", { name: "New index card", exact: true });
      const title = theme === "light" ? "Light local save" : "Dark local save";
      await newCard.getByRole("textbox").fill(title);
      await newCard.locator(".btn-primary").click();
      await expect(panel.getByRole("textbox", { name: "Index Card title" })).toHaveValue(title);
      await assertHeader("Saved here", "saved");
      await expect(dock).toBeHidden();
      await page.screenshot({ path: testInfo.outputPath(`${theme}-${width}-saved.png`), animations: "disabled", scale: "css" });

      await state("cloud", "synced", { confirmed: true });
      await assertHeader("Team synced", "team-synced");
      await state("player", "synced", { confirmed: true });
      await assertHeader("Player ready", "player-ready");
      await state("local", "dirty");
      await assertHeader("Unsaved changes", "dirty");
      await expect(dock).toBeHidden();
      await state("local", "saving");
      await assertHeader("Saving here", "syncing");
      await state("local", "idle");
      await state("cloud", "syncing");
      await assertHeader("Syncing team", "syncing");
      await state("cloud", "queued");
      await assertHeader("Queued · saved here", "queued");
      await expect(dock).toBeHidden();

      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await assertHeader("Offline · saved here", "offline");
      await expect(dockText).toHaveText("Offline · saved on this device");
      await expect(dock).toHaveCSS("opacity", "1");
      await assertContrast(dockText, "Offline dock", 1);
      await page.evaluate(async () => {
        await window.workspaceSync.checkConnectivity({ force: true });
        window.workspaceSync.recordBackgroundRequestFailure("team-workspace-refresh", { status: 503 });
      });
      await assertHeader("Team unavailable · saved here", "unavailable");
      await expect(dockText).toHaveText("Team sync unavailable · saved locally");
      const retry = dock.getByRole("button", { name: "Retry", exact: true });
      await expect(retry).toBeInViewport({ ratio: 1 });
      await assertContrast(dockText, "Unavailable dock", 1);
      await retry.hover();
      await assertContrast(retry, "Retry hover", 1);
      await page.evaluate(() => window.workspaceSync.recordBackgroundRequestSuccess("team-workspace-refresh"));

      await state("cloud", "error", {
        label: "Publish needs attention — saved on this device",
        action: "reviewLocalSeasonWork",
        actionLabel: "Review local work",
      });
      await assertHeader("Needs attention", "error");
      await expect(status).toHaveAttribute("role", "button");
      await expect(dockText).toHaveText("Publish needs attention — saved on this device");
      const review = dock.getByRole("button", { name: "Review local work", exact: true });
      await expect(review).toBeInViewport({ ratio: 1 });
      await assertContrast(dockText, "Attention dock", 1);
      await review.hover();
      await assertContrast(review, "Review hover", 1);
      await page.mouse.move(5, 5);
      await page.screenshot({ path: testInfo.outputPath(`${theme}-${width}-attention.png`), animations: "disabled", scale: "css" });
      await state("cloud", "idle");
      await expect(dock).toBeHidden();
      await testInfo.attach(`${theme}-${width} contrast`, { body: JSON.stringify(paints), contentType: "application/json" });
    }

    await setDarkModeTest(page, false);
    await expect(status).toHaveText("Player ready");
  });
}
