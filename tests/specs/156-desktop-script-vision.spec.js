const { test, expect } = require("@playwright/test");
const { dismissFirstUse, goToTab, login } = require("./helpers");

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, actionTimeout: 8000 });

const pulse = (page) => page.locator("#visionRepPanel");
const vision = (page) => page.getByRole("button", { name: "Vision", exact: true });
const pictureRow = (page, name) => pulse(page).locator(".vrp-row").filter({ has: page.getByText(name, { exact: true }) });

test.beforeEach(async ({ page }, info) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1" || !["chromium-desktop", "desktop-webkit"].includes(info.project.name),
    "Uses a disposable desktop vision workspace.");
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => route.abort());
});

async function openScript(page, role = "coach") {
  await login(page, { role, username: role });
  await expect(page.locator("#startupLoader")).toBeHidden();
  await dismissFirstUse(page);
  await goToTab(page, "script");
}

test("Vision Pulse compares actual reps with Picture targets and refreshes after inline changes", async ({ page }, info) => {
  await openScript(page);
  await page.evaluate(() => {
    script = [{ id: "vision-period", isSeparator: true, label: "Team", minutes: 7, notes: "Rebel warm-up" }];
    renderScript();
  });
  await expect(pulse(page)).toBeHidden();
  await vision(page).click();
  await expect(vision(page)).toHaveAttribute("aria-pressed", "true");
  await expect.soft(pulse(page).getByText(/Add plays to see Picture distribution/)).toBeVisible({ timeout: 1200 });

  await page.evaluate(() => {
    const makePlay = (id, play, reps, extra = {}) => ({ id, play, reps, formation: "Trips", type: "Run", personnel: "11", ...extra });
    script.push(
      makePlay("vision-worm", "Worm", 4),
      makePlay("vision-rebel", "Stage Cut", 2, { oneWord: "Rebel" }),
      { id: "vision-team-two", isSeparator: true, label: "Team Two", minutes: 5, notes: "Crunch discussion" },
      makePlay("vision-cavs", "Cavs Lead", 3),
      makePlay("vision-crunch", "Crunch Front", 1),
      makePlay("vision-alert", "Read Alert", 2),
    );
    renderScript();
  });

  const verifyPicture = async (name, expected) => {
    const [count, actual, target, drift] = expected;
    const row = pictureRow(page, name);
    await expect.soft(row.locator(".vrp-count")).toHaveText(count, { timeout: 1200 });
    await expect.soft(row.locator(".vrp-pct")).toHaveText(actual, { timeout: 1200 });
    await expect(row.locator(".vrp-bar-target")).toHaveAttribute("style", new RegExp(`left:\\s*${target}`));
    await expect.soft(row.locator(".vrp-drift")).toHaveText(drift, { timeout: 1200 });
  };

  await expect.soft(pulse(page)).toContainText("12 reps", { timeout: 1200 });
  await verifyPicture("Wide Zone", ["4/12", "33%", "40%", "-7%"]);
  await verifyPicture("Pullers/Counter", ["2/12", "17%", "20%", "-3%"]);
  await verifyPicture("Downhill/ISO", ["3/12", "25%", "25%", "0%"]);
  await verifyPicture("Anti-front", ["1/12", "8%", "15%", "-7%"]);
  await expect.soft(pulse(page)).toContainText("Unclassified: 2 (17%)", { timeout: 1200 });
  await expect(page.locator(".toast.show").filter({ hasText: /Vision Mode ON/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("vision-picture-totals.png"), animations: "disabled", scale: "css" });

  const reps = page.getByRole("spinbutton", { name: "Reps for Trips Worm", exact: true });
  await reps.fill("6");
  await reps.press("Tab");
  await expect(page.locator("#statReps")).toHaveText("14");
  await verifyPicture("Wide Zone", ["6/14", "43%", "40%", "+3%"]);

  await page.locator("#scriptControlsMode").selectOption({ label: "Expanded" });
  const notes = page.getByRole("textbox", { name: "Notes for Trips Read Alert", exact: true });
  await notes.fill("Crunch answer");
  await notes.press("Tab");
  await verifyPicture("Anti-front", ["3/14", "21%", "15%", "+6%"]);
  await expect.soft(pulse(page).getByText(/Unclassified:/)).toHaveCount(0, { timeout: 1200 });
  await vision(page).press("Enter");
  await expect(pulse(page)).toBeHidden();
  await expect(vision(page)).toHaveAttribute("aria-pressed", "false");
});

test("Compact Header More toggles Vision and remembers the setting after reload", async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 750 });
  await openScript(page);
  const more = page.getByRole("button", { name: "More actions", exact: true });
  const item = page.getByRole("menuitem", { name: "Vision Mode", exact: true });
  await expect(vision(page)).toBeHidden();
  await more.press("Enter");
  await item.press("Enter");
  await expect(pulse(page)).toBeVisible();
  await expect(more).toBeFocused();
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "script");
  await expect(pulse(page)).toBeVisible();
  await more.press("Enter");
  await item.press("Enter");
  await expect(pulse(page)).toBeHidden();
});

test("The player Practice view omits Vision Pulse even with a stored Vision preference", async ({ page }) => {
  await openScript(page, "player");
  await page.evaluate(() => storageManager.set(STORAGE_KEYS.VISION_MODE, "on", { skipCloudAutoPush: true }));
  await page.reload();
  await expect(page.locator("#startupLoader")).toBeHidden();
  await goToTab(page, "script");
  await expect(page.locator("html")).toHaveAttribute("data-vision", "on");
  await expect(page.locator("#script.panel.active")).toBeVisible();
  await expect(vision(page)).toBeHidden();
  await expect(pulse(page)).toBeHidden({ timeout: 1500 });
});
