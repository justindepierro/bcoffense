const { test, expect } = require("@playwright/test");
const { login, dismissFirstUse, goToTab, assertNoHorizontalOverflow } = require("./helpers");

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(process.env.BCOFFENSE_E2E_LOCAL !== "1", "Uses a local coach session.");
  test.skip(!["iphone", "phone-narrow", "webkit-iphone"].includes(testInfo.project.name), "Phone only.");
  await login(page, { role: "coach", username: "coach" });
  await dismissFirstUse(page);
  await goToTab(page, "script");
});

test("coach lock settles and protects dynamically inserted controls", async ({ page }) => {
  const icon = page.locator("#coachDockLockIcon use");
  await page.evaluate(() => {
    setMobileCoachLock(true, { silent: true });
    for (const id of ["editProbe", "disabledProbe", "roleProbe"]) {
      const button = document.createElement("button");
      button.id = id;
      button.disabled = id === "disabledProbe";
      button.textContent = "Edit";
      document.querySelector("#script").append(button);
    }
  });
  await expect(icon).toHaveAttribute("href", /#lock$/);
  await expect(page.locator("#editProbe")).toBeDisabled();
  await page.evaluate(() => {
    const overlay = document.createElement("div");
    overlay.className = "custom-modal-overlay";
    overlay.hidden = true;
    const input = document.createElement("input");
    input.id = "modalEditProbe";
    overlay.append(input);
    document.body.append(overlay);
  });
  await expect(page.locator("#modalEditProbe")).toBeDisabled();
  await expect(page.locator("#disabledProbe")).toHaveAttribute("data-mobile-lock-disabled", "true");
  await expect(page.locator("#roleProbe")).toBeDisabled();
  await page.locator("#roleProbe").evaluate(button => {
    button.dataset.authDisabled = "true";
  });
  const changes = await page.evaluate(async () => {
    let count = 0;
    const observer = new MutationObserver(records => { count += records.length; });
    observer.observe(document.querySelector("#coachDockLockIcon"), {
      childList: true, subtree: true, attributes: true,
    });
    for (let frame = 0; frame < 6; frame++) {
      applyMobileCoachLockUi();
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    observer.disconnect();
    return count;
  });
  expect(changes).toBe(0);
  await goToTab(page, "playbook");
  await page.evaluate(() => setMobileCoachLock(false, { silent: true }));
  await expect(icon).toHaveAttribute("href", /#lock-open$/);
  await expect(page.locator("#editProbe")).toBeEnabled();
  await expect(page.locator("#modalEditProbe")).toBeEnabled();
  await expect(page.locator("#disabledProbe")).toBeDisabled();
  await expect(page.locator("#roleProbe")).toBeDisabled();
});

test("empty practice keeps time and opens the play library", async ({ page }) => {
  await expect(page.locator("#statTime")).toBeVisible();
  await expect(page.locator("#statRun")).toBeHidden();
  const start = page.locator("#script .script-library-start");
  await expect(start).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await start.tap();
  await expect(page.locator("#scriptPlayRail")).toBeVisible();
});
