const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab } = require("./helpers");

const longTitle = "Friday Opening Drive Script and Fourth Down Calls";
const desktopProjects = ["chromium-desktop", "desktop-webkit"];

test.use({ serviceWorkers: "block", colorScheme: "light" });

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

function readCardTab(label) {
  const range = document.createRange();
  range.selectNodeContents(label);
  const textBounds = range.getBoundingClientRect();
  const buttonBounds = label.getBoundingClientRect();
  const style = getComputedStyle(label);
  const contentLeft = buttonBounds.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
  return {
    textStartsInside: textBounds.left >= contentLeft - 1,
    textExceedsWidth: label.scrollWidth > label.clientWidth,
    ellipsis: style.textOverflow,
  };
}

function readContrast(container, textSelector) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const luminance = (color) => {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    const linear = [red, green, blue].map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const background = luminance(getComputedStyle(container).backgroundColor);
  return Array.from(container.querySelectorAll(textSelector), (line) => {
    const foreground = luminance(getComputedStyle(line).color);
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
}

for (const width of [1180, 1440]) {
  test(`Index Card keeps a readable long tab and 4 × 6 overflow warning at ${width}px in both themes`, async ({ page }, testInfo) => {
    test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !desktopProjects.includes(testInfo.project.name), "Uses disposable desktop fixtures.");
    await page.setViewportSize({ width, height: 900 });
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
    await login(page, { role: "admin", username: "admin" });
    await dismissFirstUse(page);
    await goToTab(page, "callsheet");
    await page.evaluate(() => {
      const styles = [{}, { tempo: "huddle" }, { tempo: "candy" }, { cellBg: "#eef4ff", cellTextColor: "#173768" }];
      callSheet["4th-down"].left = Array.from({ length: 72 }, (_, index) => ({
        id: `visual-audit-${index + 1}`,
        play: `Crowded call ${index + 1} with several words`,
        ...styles[index],
      }));
      saveCallSheet();
      document.getElementById("callsheetHighlightHuddle").checked = true;
      document.getElementById("callsheetHighlightCandy").checked = true;
      saveCallSheetDisplayOptions();
      renderCallSheet();
    });

    const callSheetPanel = page.locator("#callsheet");
    const toolbar = callSheetPanel.locator(".cs-toolbar");
    const preview = callSheetPanel.getByRole("button", { name: "Preview", exact: true });
    const indexButtons = page.getByRole("group", { name: "Index cards", exact: true });
    const sides = page.getByRole("group", { name: "Card side", exact: true });
    const longTab = indexButtons.getByRole("button", { name: longTitle, exact: true });
    const titleInput = callSheetPanel.getByRole("textbox", { name: "Index Card title", exact: true });
    const fitStatus = page.locator("#csIndexCardFitStatus");
    const rows = callSheetPanel.locator(".cs-index-card--editor .cs-index-play");
    const fillPrompt = async (name, value) => {
      const prompt = page.getByRole("dialog", { name, exact: true });
      await prompt.getByRole("textbox").fill(value);
      await prompt.locator(".btn-primary").click();
      await expect(prompt).toBeHidden();
    };

    await page.locator("#callsheetIndexCardsBtn").click();
    await page.getByRole("button", { name: /Create first card/ }).click();
    await fillPrompt("New index card", longTitle);
    await expect(fitStatus).toContainText("Fits vertically");
    await callSheetPanel.locator(".cs-index-add").click();
    await page.getByRole("dialog", { name: "Add call-sheet bucket" }).getByRole("button", { name: "4th Down", exact: true }).click();
    await page.getByRole("dialog", { name: "Source calls" }).getByRole("button", { name: "Left column", exact: true }).click();
    await fillPrompt("Name bucket", "Fourth Down Overflow");

    for (const theme of ["light", "dark"]) {
      if (theme === "dark") await setDarkModeTest(page, true);
      if (!(await fitStatus.isVisible())) await page.locator("#callsheetIndexCardsBtn").click();
      await expect(longTab).toHaveAttribute("aria-pressed", "true");
      await expect(longTab).toHaveAttribute("title", longTitle);
      await expect(preview).toBeInViewport({ ratio: 1 });
      await expect(fitStatus).toContainText("Over the 4 × 6 print area");
      await expect(fitStatus).toBeInViewport({ ratio: 1 });
      await expect(titleInput).toHaveValue(longTitle);
      await expect(titleInput).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      // Adding a situation scrolls its opener into view; capture the top of the editor.
      await page.locator("#callSheetGrid").evaluate((grid) => { grid.scrollTop = 0; });
      await expect.poll(async () => {
        const [titleBounds, statusBounds] = await Promise.all([titleInput.boundingBox(), fitStatus.boundingBox()]);
        return titleBounds.y - (statusBounds.y + statusBounds.height);
      }).toBeGreaterThanOrEqual(-1);
      const [toolbarBounds, previewBounds] = await Promise.all([toolbar.boundingBox(), preview.boundingBox()]);
      expect.soft(previewBounds.y + previewBounds.height, `${theme} toolbar contains Preview at ${width}px`)
        .toBeLessThanOrEqual(toolbarBounds.y + toolbarBounds.height + 1);

      expect.soft(await longTab.evaluate(readCardTab), `${theme} long card tab at ${width}px`).toEqual({
        textStartsInside: true,
        textExceedsWidth: true,
        ellipsis: "ellipsis",
      });
      const warningContrast = await fitStatus.evaluate(readContrast, "strong, span");
      expect(warningContrast).toHaveLength(2);
      for (const ratio of warningContrast) {
        expect.soft(ratio, `${theme} warning contrast at ${width}px`).toBeGreaterThanOrEqual(4.5);
      }
      await page.mouse.move(5, 5);
      const rowContrast = [];
      await expect(rows.nth(1)).toHaveClass(/tempo-huddle/);
      await expect(rows.nth(2)).toHaveClass(/tempo-candy/);
      await expect(rows.nth(3)).toHaveCSS("background-color", "rgb(238, 244, 255)");
      for (let index = 0; index < 4; index++) {
        const [ratio] = await rows.nth(index).evaluate(readContrast, ".cs-index-play-text");
        rowContrast.push(ratio);
        expect.soft(ratio, `${theme} card row ${index + 1} contrast at ${width}px`).toBeGreaterThanOrEqual(4.5);
      }
      const screenshot = testInfo.outputPath(`${theme}-${width}-overflow.png`);
      await page.screenshot({ path: screenshot, animations: "disabled", scale: "css" });

      await sides.getByRole("button", { name: "Back", exact: true }).click();
      await expect(fitStatus).toContainText("Fits vertically");
      await expect(fitStatus).toHaveCSS("background-image", /linear-gradient/);
      const fitsContrast = await fitStatus.evaluate(readContrast, "strong, span");
      expect(fitsContrast).toHaveLength(2);
      for (const ratio of fitsContrast) {
        expect.soft(ratio, `${theme} fits status contrast at ${width}px`).toBeGreaterThanOrEqual(4.5);
      }
      await testInfo.attach(`${theme}-${width} paint`, {
        body: JSON.stringify({ warningContrast, fitsContrast, rowContrast }),
        contentType: "application/json",
      });
      await sides.getByRole("button", { name: "Front", exact: true }).click();
    }

    await setDarkModeTest(page, false);
    if (!(await fitStatus.isVisible())) await page.locator("#callsheetIndexCardsBtn").click();
    await expect(longTab).toHaveAttribute("aria-pressed", "true");
    await expect(fitStatus).toContainText("Over the 4 × 6 print area");
  });
}
